import json
import time
from types import SimpleNamespace

import fakeredis
import httpx
import pytest
from eth_account import Account

import app.api.wallet as wallet
from app.services import holder_access, token_price
from app.services.token_price import PriceQuote, PriceUnavailable, holder_minimums, parse_round, pick_pool, tokens_for

from .test_holder_access import holder_policy, signed_challenge  # noqa: F401  (fixture)

TOKEN = "0x" + "12" * 20
NOW = 1_800_000_000


def pair(chain="ethereum", base=TOKEN, price="0.05", liquidity=50_000, address="0xpool", dex="uniswap"):
    return {"chainId": chain, "dexId": dex, "pairAddress": address, "baseToken": {"address": base},
            "quoteToken": {"symbol": "WETH"}, "priceUsd": price, "liquidity": {"usd": liquidity}}


def round_data(answer: int, updated_at: int) -> str:
    words = [1, answer, updated_at, updated_at, 1]
    return "0x" + "".join(format(word, "064x") for word in words)


def quote(price_eur=0.05, fetched_at=NOW):
    return PriceQuote(price_eur=price_eur, price_usd=price_eur * 1.1, eur_usd=1.1, pair="0xpool", dex="uniswap",
                      liquidity_usd=50_000, fetched_at=fetched_at)


# --- Pool choice -----------------------------------------------------------------


def test_pick_pool_takes_the_most_liquid_pool_that_prices_the_token():
    payload = {"pairs": [
        pair(price="0.04", liquidity=20_000, address="0xsmall"),
        pair(price="0.05", liquidity=90_000, address="0xbig"),
        pair(chain="base", price="9", liquidity=10**9),          # another chain
        pair(base="0x" + "34" * 20, price="7", liquidity=10**9),  # token is the quote side
    ]}
    chosen = pick_pool(payload, token=TOKEN.upper().replace("0X", "0x"), chain="ethereum", min_liquidity_usd=10_000)
    assert chosen == {"liquidity_usd": 90_000, "price_usd": 0.05, "pair": "0xbig", "dex": "uniswap"}


@pytest.mark.parametrize("payload", [
    {"pairs": [pair(liquidity=9_999)]},                 # too thin
    {"pairs": [pair(price="0")]},                       # no price
    {"pairs": [pair(price="not a number")]},
    {"pairs": []},
    {"pairs": None},
])
def test_pick_pool_refuses_thin_or_broken_pools(payload):
    with pytest.raises(PriceUnavailable):
        pick_pool(payload, token=TOKEN, chain="ethereum", min_liquidity_usd=10_000)


# --- EUR/USD feed ----------------------------------------------------------------


def test_parse_round_reads_the_answer():
    assert parse_round(round_data(109_369_500, NOW - 3600), 8, now=NOW) == pytest.approx(1.093695)


def test_parse_round_refuses_a_stale_or_negative_feed():
    with pytest.raises(PriceUnavailable, match="Stale"):
        parse_round(round_data(109_369_500, NOW - 37 * 3600), 8, now=NOW)
    with pytest.raises(PriceUnavailable):
        parse_round(round_data(2**256 - 5, NOW), 8, now=NOW)  # negative int256
    with pytest.raises(PriceUnavailable):
        parse_round("0x1234", 8, now=NOW)


# --- Fetching and caching --------------------------------------------------------


def configure(settings, *, live=True):
    settings.holder_chain_id = 1
    settings.holder_rpc_url = "https://rpc.example"
    settings.holder_token_address = TOKEN
    settings.holder_min_tokens = 100
    settings.holder_live_pricing = live
    return settings


def stub_sources(monkeypatch, *, pairs=None, answer=110_000_000, updated_at=None, fail=False):
    """Replace token_price's HTTP client with canned DexScreener and Chainlink replies."""
    calls = {"dexscreener": 0, "rpc": 0}
    updated_at = int(time.time()) - 600 if updated_at is None else updated_at

    class Client:
        def __init__(self, *_, **__):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def get(self, url):
            calls["dexscreener"] += 1
            if fail:
                raise httpx.ConnectError("down")
            assert url.endswith(TOKEN)
            return httpx.Response(200, request=httpx.Request("GET", url), json={"pairs": pairs if pairs is not None else [pair()]})

        def post(self, url, json):
            calls["rpc"] += 1
            call, block = json["params"]
            assert call["to"] == "0xb49f677943BC038e9857d61E7d053CaA2C1734C1" and block == "latest"
            result = "0x" + format(8, "064x") if call["data"] == "0x313ce567" else round_data(answer, updated_at)
            return httpx.Response(200, request=httpx.Request("POST", url), json={"result": result})

    monkeypatch.setattr(token_price, "httpx", SimpleNamespace(Client=Client, HTTPError=httpx.HTTPError))
    return calls


def test_quote_converts_the_pool_price_to_euros_and_is_cached(env, monkeypatch):
    settings = configure(env.settings)
    calls = stub_sources(monkeypatch, pairs=[pair(price="0.055")], answer=110_000_000)
    redis = fakeredis.FakeRedis()
    first = token_price.current_quote(settings, redis)
    assert first.price_eur == pytest.approx(0.05)  # 0.055 USD / 1.10 USD per EUR
    assert first.price_usd == pytest.approx(0.055) and first.eur_usd == pytest.approx(1.1)
    assert token_price.current_quote(settings, redis) == first
    assert calls["dexscreener"] == 1  # second call came from the cache


def test_an_outage_falls_back_to_the_last_good_quote(env, monkeypatch):
    settings = configure(env.settings)
    redis = fakeredis.FakeRedis()
    stub_sources(monkeypatch)
    good = token_price.current_quote(settings, redis)
    redis.delete(token_price._keys(settings)[0])  # the short cache expired
    stub_sources(monkeypatch, fail=True)
    assert token_price.current_quote(settings, redis) == good


def test_no_quote_without_a_price_or_with_live_pricing_off(env, monkeypatch):
    settings = configure(env.settings)
    stub_sources(monkeypatch, fail=True)
    assert token_price.current_quote(settings, fakeredis.FakeRedis()) is None
    assert token_price.current_quote(settings, None) is None
    stub_sources(monkeypatch, updated_at=int(time.time()) - 40 * 3600)  # stale EUR/USD
    assert token_price.current_quote(settings, fakeredis.FakeRedis()) is None
    calls = stub_sources(monkeypatch)
    assert token_price.current_quote(configure(env.settings, live=False), fakeredis.FakeRedis()) is None
    assert calls["dexscreener"] == 0


def test_a_corrupt_cache_entry_is_ignored(env, monkeypatch):
    settings = configure(env.settings)
    stub_sources(monkeypatch)
    redis = fakeredis.FakeRedis()
    redis.set(token_price._keys(settings)[0], "not json")
    assert token_price.current_quote(settings, redis).price_eur > 0


# --- Minimums --------------------------------------------------------------------


def test_minimums_are_the_euro_values_divided_by_the_price(env, monkeypatch):
    settings = configure(env.settings)
    monkeypatch.setattr(token_price, "current_quote", lambda *_: quote(price_eur=0.0499))
    minimums = holder_minimums(settings, None)
    assert (minimums.local, minimums.cloud) == (100, 161)  # 4.99 / 0.0499, ceil(7.99 / 0.0499 = 160.1)
    assert minimums.live


def test_minimums_fall_back_to_the_fixed_floor_without_a_price(env, monkeypatch):
    settings = configure(env.settings)
    monkeypatch.setattr(token_price, "current_quote", lambda *_: None)
    minimums = holder_minimums(settings, None)
    assert (minimums.local, minimums.cloud, minimums.live) == (100, 100, False)


def test_tokens_for_rounds_up_and_never_returns_zero():
    assert tokens_for(4.99, quote(price_eur=2.0)) == 3
    assert tokens_for(4.99, quote(price_eur=1_000.0)) == 1
    assert tokens_for(4.99, quote(price_eur=0.0499)) == 100


# --- API -------------------------------------------------------------------------


def test_policy_reports_live_minimums_and_the_price(env, client, monkeypatch):
    configure(env.settings)
    monkeypatch.setattr(token_price, "current_quote", lambda *_: quote(price_eur=0.0499))
    body = client.get("/api/v1/wallet/policy").json()
    assert body["enabled"] is True and body["tokenAddress"] == TOKEN
    assert body["minimum"] == "100"
    assert body["minimums"] == {"local": "100", "cloud": "161"}
    assert body["valueEur"] == {"local": 4.99, "cloud": 7.99}
    assert body["price"]["eur"] == pytest.approx(0.0499) and body["price"]["updatedAt"].startswith("2027-01-15")


def test_policy_before_a_price_uses_the_floor(env, client, monkeypatch):
    configure(env.settings)
    monkeypatch.setattr(token_price, "current_quote", lambda *_: None)
    body = client.get("/api/v1/wallet/policy").json()
    assert body["minimums"] == {"local": "100", "cloud": "100"} and body["price"] is None


def test_policy_when_holder_access_is_off(client):
    body = client.get("/api/v1/wallet/policy").json()
    assert body["enabled"] is False and body["minimums"] is None and body["price"] is None
    assert body["valueEur"] == {"local": 4.99, "cloud": 7.99}


def test_verification_checks_the_local_tier(env, client, holder_policy, monkeypatch):  # noqa: F811
    monkeypatch.setattr(token_price, "current_quote", lambda *_: quote(price_eur=0.0499))
    seen = []
    monkeypatch.setattr(wallet, "check_balance", lambda _settings, _address, minimum: seen.append(minimum))
    proof = signed_challenge(client, Account.create())
    assert client.post("/api/v1/wallet/verify", json=proof).status_code == 200
    assert seen == [100]


def test_cloud_admission_checks_the_cloud_tier(env, monkeypatch):
    settings = configure(env.settings)
    monkeypatch.setattr(token_price, "current_quote", lambda *_: quote(price_eur=0.0499))
    seen = []
    monkeypatch.setattr(holder_access, "check_balance", lambda _settings, address, minimum: seen.append((address, minimum)))
    redis = fakeredis.FakeRedis()
    redis.set(holder_access.verification_key("session-token", settings), TOKEN)
    holder_access.require_holder(redis, settings, "session-token")
    assert seen == [(TOKEN, 161)]


def test_balance_error_names_the_live_minimum(env, monkeypatch):
    settings = configure(env.settings)

    def rpc(_client, _url, json):
        call = json["params"][0] if json["method"] == "eth_call" else None
        value = 1 if json["method"] == "eth_chainId" else (6 if call["data"] == "0x313ce567" else 50 * 10**6)
        return httpx.Response(200, request=httpx.Request("POST", "https://rpc.example"), json={"result": "0x" + format(value, "064x")})

    class RpcClient(httpx.Client):
        post = rpc

    monkeypatch.setattr(holder_access, "httpx", SimpleNamespace(Client=RpcClient, HTTPError=httpx.HTTPError))
    with pytest.raises(Exception) as caught:
        holder_access.check_balance(settings, "0x" + "ab" * 20, 161)
    assert "161 FORGE" in str(caught.value.message)
    holder_access.check_balance(settings, "0x" + "ab" * 20, 50)  # exactly enough


def test_quote_round_trips_through_json():
    assert PriceQuote(**json.loads(json.dumps(quote().__dict__))) == quote()
