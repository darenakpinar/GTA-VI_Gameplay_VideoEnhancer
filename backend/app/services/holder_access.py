"""Check token ownership against the configured EVM chain at job admission."""

import re

import httpx
from redis import Redis

from app.core.config import Settings
from app.core.errors import ApiError
from app.core.security import hash_session_token
from app.services.token_price import holder_minimums

FREE_CLIP_SECONDS = 10
VERIFICATION_TTL_SECONDS = 15 * 60


def verification_key(token: str, settings: Settings) -> str:
    return f"forge:holder:{hash_session_token(token)}:{settings.holder_chain_id}:{settings.holder_token_address}:{settings.holder_min_tokens}"


def configured(settings: Settings) -> bool:
    return bool(
        settings.holder_chain_id
        and settings.holder_token_address
        and settings.holder_min_tokens
        and settings.holder_rpc_url
    )


def require_configuration(settings: Settings) -> None:
    if not configured(settings):
        raise ApiError(
            403,
            "HOLDER_ACCESS_PENDING",
            f"Holder access is pending. Trim the clip to {FREE_CLIP_SECONDS} seconds for a free export.",
        )


def check_balance(settings: Settings, address: str, minimum_tokens: int | None = None) -> None:
    """Require at least `minimum_tokens` whole tokens (default: the fixed fallback minimum)."""
    require_configuration(settings)
    minimum = minimum_tokens if minimum_tokens is not None else settings.holder_min_tokens
    contract = settings.holder_token_address

    def rpc(client: httpx.Client, method: str, params: list) -> str:
        response = client.post(
            settings.holder_rpc_url, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        )
        response.raise_for_status()
        result = response.json().get("result")
        if not isinstance(result, str) or not re.fullmatch(r"0x[0-9a-fA-F]+", result):
            raise ValueError("Invalid chain response")
        return result

    def read(client: httpx.Client, data: str) -> int:
        result = rpc(client, "eth_call", [{"to": contract, "data": data}, settings.holder_balance_block])
        if len(result) != 66:
            raise ValueError("Invalid ERC-20 return value")
        return int(result, 16)

    try:
        with httpx.Client(timeout=4) as client:
            if int(rpc(client, "eth_chainId", []), 16) != settings.holder_chain_id:
                raise ValueError("Unexpected chain")
            decimals = read(client, "0x313ce567")
            if decimals > 255:
                raise ValueError("Invalid token decimals")
            balance = read(client, "0x70a08231" + address[2:].lower().zfill(64))
    except (ValueError, AttributeError, httpx.HTTPError) as exc:
        raise ApiError(
            503, "BALANCE_UNAVAILABLE", "The token balance could not be verified. Try again shortly.", retryable=True
        ) from exc
    if balance < minimum * 10**decimals:
        raise ApiError(
            403,
            "INSUFFICIENT_FORGE",
            f"This wallet needs at least {minimum:,} FORGE for longer clips.",
        )


def require_holder(redis: Redis, settings: Settings, token: str) -> None:
    require_configuration(settings)
    address = redis.get(verification_key(token, settings))
    if not address:
        raise ApiError(
            403, "WALLET_REQUIRED", f"Connect and verify your wallet to export a clip over {FREE_CLIP_SECONDS} seconds."
        )
    # Cloud exports use the cloud tier, priced live in euros when a price is available.
    minimum = holder_minimums(settings, redis).cloud
    check_balance(settings, address.decode() if isinstance(address, bytes) else address, minimum)
