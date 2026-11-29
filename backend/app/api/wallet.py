"""A single-use, origin-bound sign-in message links a wallet to a guest session."""

import secrets
from datetime import UTC, datetime, timedelta
from urllib.parse import urlsplit

from eth_account import Account
from eth_account.messages import encode_defunct
from eth_keys.exceptions import BadSignature
from eth_utils import to_checksum_address
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import ApiError
from app.db.models import WalletEvent
from app.services.holder_access import (
    VERIFICATION_TTL_SECONDS,
    check_balance,
    configured,
    require_configuration,
    verification_key,
)
from app.services.sessions import rotate_session
from app.services.token_price import holder_minimums
from app.services.wallet_events import record_wallet_event

from .deps import DbDep, OptionalOwner, RedisDep, RequiredOwner, SettingsDep, limit, session_token

router = APIRouter(prefix="/wallet", tags=["holder access"])


class WalletAddress(BaseModel):
    model_config = ConfigDict(extra="forbid")
    address: str = Field(pattern=r"^0x[0-9a-fA-F]{40}$")


class WalletProof(WalletAddress):
    signature: str = Field(pattern=r"^0x[0-9a-fA-F]{130}$")


@router.get("/policy")
def policy(response: Response, redis: RedisDep, settings: SettingsDep) -> dict:
    """Holder requirements. Minimums follow the live EUR price when one is available."""
    response.headers["Cache-Control"] = "no-store"
    enabled = configured(settings)
    minimums = holder_minimums(settings, redis) if enabled else None
    quote = minimums.quote if minimums else None
    return {
        "enabled": enabled,
        "chainId": settings.holder_chain_id,
        "tokenAddress": settings.holder_token_address,
        # Kept for older clients: the local tier.
        "minimum": str(minimums.local) if minimums else (str(settings.holder_min_tokens) if settings.holder_min_tokens else None),
        "minimums": {"local": str(minimums.local), "cloud": str(minimums.cloud)} if minimums else None,
        "valueEur": {"local": settings.holder_min_value_eur_local, "cloud": settings.holder_min_value_eur_cloud},
        "price": {
            "eur": quote.price_eur, "usd": quote.price_usd, "updatedAt": quote.updated_at,
            "source": f"{quote.dex or 'dex'} via DexScreener, EUR/USD from Chainlink",
        } if quote else None,
    }


@router.get("/status")
def status(request: Request, response: Response, owner: OptionalOwner, redis: RedisDep, settings: SettingsDep) -> dict:
    """Read the current guest session's proof without creating a session."""
    response.headers["Cache-Control"] = "private, no-store"
    if owner is not None and configured(settings):
        key = verification_key(session_token(request), settings)
        with redis.pipeline() as pipe:
            address, ttl_ms = pipe.get(key).pttl(key).execute()
        if address and ttl_ms > 0:
            return {"address": address, "expiresInMs": ttl_ms}
    return {"address": None, "expiresInMs": 0}


@router.post("/challenge")
def challenge(
    body: WalletAddress, request: Request, owner: RequiredOwner, db: DbDep, redis: RedisDep, settings: SettingsDep
) -> dict:
    require_configuration(settings)
    limit(request, "wallet", str(owner), settings.job_rate_limit)
    origin = request.headers.get("origin", "")
    address = to_checksum_address(body.address)
    now = datetime.now(UTC)
    expiry = now + timedelta(minutes=5)
    message = (
        f"{urlsplit(origin).netloc} wants you to sign in with your Ethereum account:\n{address}\n\n"
        f"Verify wallet ownership for FORGE clip exports. This signature authorizes no token transfers.\n\n"
        f"URI: {origin}\nVersion: 1\nChain ID: {settings.holder_chain_id}\nNonce: {secrets.token_hex(16)}\n"
        f"Issued At: {now.isoformat()}\nExpiration Time: {expiry.isoformat()}"
    )
    token = rotate_session(db, owner, session_token(request))
    key = verification_key(token, settings)
    redis.set(f"{key}:challenge:{origin}:{address}", message, exat=expiry)
    record_wallet_event(db, chain_id=settings.holder_chain_id, address=address, event=WalletEvent.CONNECTED)
    request.state.new_session_token = token
    return {"message": message}


@router.post("/verify")
def verify(body: WalletProof, request: Request, owner: OptionalOwner, db: DbDep, redis: RedisDep, settings: SettingsDep) -> dict:
    require_configuration(settings)
    if owner is None:
        raise ApiError(403, "CHALLENGE_EXPIRED", "Request a new wallet signature.")
    limit(request, "wallet", str(owner), settings.job_rate_limit)
    address = to_checksum_address(body.address)
    origin = request.headers["origin"]
    key = verification_key(session_token(request), settings)
    message = redis.getdel(f"{key}:challenge:{origin}:{address}")
    if not message:
        raise ApiError(403, "CHALLENGE_EXPIRED", "Request a new wallet signature.")
    try:
        signer = Account.recover_message(encode_defunct(primitive=message), signature=body.signature)
    except (ValueError, TypeError, BadSignature) as exc:
        raise ApiError(403, "INVALID_SIGNATURE", "Wallet ownership could not be verified.") from exc
    if signer != address:
        raise ApiError(403, "INVALID_SIGNATURE", "Wallet ownership could not be verified.")
    # Verification proves the local tier; cloud exports check the cloud tier at submission.
    check_balance(settings, address, holder_minimums(settings, redis).local)
    token = rotate_session(db, owner, session_token(request))
    redis.setex(verification_key(token, settings), VERIFICATION_TTL_SECONDS, address)
    record_wallet_event(db, chain_id=settings.holder_chain_id, address=address, event=WalletEvent.VERIFIED)
    request.state.new_session_token = token
    return {"verified": True, "address": address, "expiresInMs": VERIFICATION_TTL_SECONDS * 1000}


@router.post("/disconnect")
def disconnect(request: Request, owner: OptionalOwner, db: DbDep) -> dict:
    if owner is not None:
        request.state.new_session_token = rotate_session(db, owner, session_token(request))
    return {"address": None, "expiresInMs": 0}
