"""Live EUR price of the holder token, and the token minimums it implies.

The USD price comes from the token's most liquid pool on DexScreener (pools below
``holder_min_liquidity_usd`` are ignored). It is converted to euros with the
Chainlink EUR/USD feed read through ``holder_rpc_url``. Quotes are cached in Redis
for a few minutes, and the last good quote is kept for a day so a short outage of
either source doesn't change the minimums. Without any quote, every tier falls back
to ``holder_min_tokens``.
"""

from __future__ import annotations

import json
import logging
import math
import time
from dataclasses import asdict, dataclass
from datetime import UTC, datetime

import httpx
from redis import Redis
from redis.exceptions import RedisError

from app.core.config import Settings

logger = logging.getLogger(__name__)

CACHE_SECONDS = 300
LAST_GOOD_SECONDS = 24 * 60 * 60
# Chainlink EUR/USD updates at least daily; allow some slack before calling it stale.
FEED_MAX_AGE_SECONDS = 36 * 60 * 60
TIMEOUT_SECONDS = 4
LATEST_ROUND_DATA = "0xfeaf968c"
DECIMALS = "0x313ce567"
# DexScreener chain slugs for the chains holder access supports.
DEXSCREENER_CHAINS = {
    1: "ethereum", 8453: "base", 42161: "arbitrum", 10: "optimism", 137: "polygon", 56: "bsc",
    4663: "robinhood",  # Robinhood Chain mainnet
}


@dataclass(frozen=True)
class PriceQuote:
    price_eur: float
    price_usd: float
    eur_usd: float
    pair: str
    dex: str
    liquidity_usd: float
    fetched_at: float

    @property
    def updated_at(self) -> str:
        return datetime.fromtimestamp(self.fetched_at, UTC).isoformat()


@dataclass(frozen=True)
class Minimums:
    local: int
    cloud: int
    quote: PriceQuote | None

    @property
    def live(self) -> bool:
        return self.quote is not None


class PriceUnavailable(Exception):
    pass


def pick_pool(payload: dict, *, token: str, chain: str, min_liquidity_usd: float) -> dict:
    """The most liquid pool on `chain` that prices `token` as its base token."""
    candidates = []
    for pair in payload.get("pairs") or []:
        try:
            if pair.get("chainId") != chain or pair["baseToken"]["address"].lower() != token.lower():
                continue
            liquidity = float((pair.get("liquidity") or {}).get("usd") or 0)
            price = float(pair["priceUsd"])
        except (KeyError, TypeError, ValueError):
            continue
        if liquidity >= min_liquidity_usd and math.isfinite(price) and price > 0:
            candidates.append((liquidity, price, pair))
    if not candidates:
        raise PriceUnavailable("No pool with enough liquidity")
    liquidity, price, pair = max(candidates, key=lambda candidate: candidate[0])
    return {"liquidity_usd": liquidity, "price_usd": price, "pair": pair.get("pairAddress", ""), "dex": pair.get("dexId", "")}


def parse_round(result: str, decimals: int, *, now: float) -> float:
    """EUR/USD from a latestRoundData() return value (answer is word 1, updatedAt word 3)."""
    words = [result[2 + i : 2 + i + 64] for i in range(0, len(result) - 2, 64)]
    if len(words) < 5:
        raise PriceUnavailable("Short latestRoundData result")
    answer, updated_at = int(words[1], 16), int(words[3], 16)
    if answer >= 2**255 or answer == 0:
        raise PriceUnavailable("Non-positive EUR/USD answer")
    if now - updated_at > FEED_MAX_AGE_SECONDS:
        raise PriceUnavailable("Stale EUR/USD feed")
    return answer / 10**decimals


def _eth_call(client: httpx.Client, settings: Settings, data: str) -> str:
    response = client.post(
        # The feed is on Ethereum mainnet, whatever chain the token is on.
        settings.holder_eur_usd_rpc_url,
        json={"jsonrpc": "2.0", "id": 1, "method": "eth_call", "params": [{"to": settings.holder_eur_usd_feed, "data": data}, "latest"]},
    )
    response.raise_for_status()
    result = response.json().get("result")
    if not isinstance(result, str) or not result.startswith("0x"):
        raise PriceUnavailable("Invalid EUR/USD response")
    return result


def fetch_quote(settings: Settings, *, now: float | None = None) -> PriceQuote:
    now = time.time() if now is None else now
    chain = DEXSCREENER_CHAINS.get(settings.holder_chain_id or 0)
    if not chain or not settings.holder_token_address or not settings.holder_eur_usd_rpc_url:
        raise PriceUnavailable("Live pricing isn't configured for this chain")
    token = settings.holder_token_address
    with httpx.Client(timeout=TIMEOUT_SECONDS) as client:
        response = client.get(settings.holder_price_url + token)
        response.raise_for_status()
        pool = pick_pool(response.json(), token=token, chain=chain, min_liquidity_usd=settings.holder_min_liquidity_usd)
        decimals = int(_eth_call(client, settings, DECIMALS), 16)
        if decimals > 36:
            raise PriceUnavailable("Invalid feed decimals")
        eur_usd = parse_round(_eth_call(client, settings, LATEST_ROUND_DATA), decimals, now=now)
    return PriceQuote(
        price_eur=pool["price_usd"] / eur_usd,
        price_usd=pool["price_usd"],
        eur_usd=eur_usd,
        pair=pool["pair"],
        dex=pool["dex"],
        liquidity_usd=pool["liquidity_usd"],
        fetched_at=now,
    )


def _keys(settings: Settings) -> tuple[str, str]:
    base = f"forge:price:{settings.holder_chain_id}:{(settings.holder_token_address or '').lower()}"
    return base, base + ":last-good"


def _load(redis: Redis, key: str) -> PriceQuote | None:
    raw = redis.get(key)
    if not raw:
        return None
    try:
        return PriceQuote(**json.loads(raw))
    except (TypeError, ValueError):
        return None


def current_quote(settings: Settings, redis: Redis | None) -> PriceQuote | None:
    """A cached quote, a fresh one, or the last good one from the past day; None without any."""
    if not settings.holder_live_pricing:
        return None
    fresh_key, last_good_key = _keys(settings)
    if redis is not None:
        try:
            cached = _load(redis, fresh_key)
            if cached is not None:
                return cached
        except RedisError:
            redis = None
    try:
        quote = fetch_quote(settings)
    except (PriceUnavailable, httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        logger.warning("token price unavailable", extra={"reason": str(exc)})
        if redis is None:
            return None
        try:
            return _load(redis, last_good_key)
        except RedisError:
            return None
    if redis is not None:
        try:
            payload = json.dumps(asdict(quote))
            redis.set(fresh_key, payload, ex=CACHE_SECONDS)
            redis.set(last_good_key, payload, ex=LAST_GOOD_SECONDS)
        except RedisError:
            pass
    return quote


def tokens_for(value_eur: float, quote: PriceQuote) -> int:
    """Whole tokens worth at least `value_eur`, never fewer than one."""
    # Round away float noise before rounding up, so 4.99 / 0.0499 is exactly 100.
    return max(1, math.ceil(round(value_eur / quote.price_eur, 9)))


def holder_minimums(settings: Settings, redis: Redis | None) -> Minimums:
    quote = current_quote(settings, redis)
    if quote is None:
        fallback = settings.holder_min_tokens or 0
        return Minimums(local=fallback, cloud=fallback, quote=None)
    return Minimums(
        local=tokens_for(settings.holder_min_value_eur_local, quote),
        cloud=tokens_for(settings.holder_min_value_eur_cloud, quote),
        quote=quote,
    )
