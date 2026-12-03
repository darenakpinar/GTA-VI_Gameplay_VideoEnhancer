"""Holder access for a token on Robinhood Chain (4663)."""

import time
from types import SimpleNamespace

import fakeredis
import httpx
import pytest

from app.core.config import Settings
from app.core.errors import ApiError
from app.services import holder_access, token_price

TOKEN = "0x" + "ab" * 20
ROBINHOOD_RPC = "https://rpc.robinhood.example"
FEED = "0xb49f677943BC038e9857d61E7d053CaA2C1734C1"


def robinhood(settings):
    settings.holder_chain_id = 4663
    settings.holder_rpc_url = ROBINHOOD_RPC
    settings.holder_token_address = TOKEN
    settings.holder_min_tokens = 100
    settings.holder_live_pricing = True
    settings.holder_min_liquidity_usd = 2_500
    return settings


def pair(chain, price, liquidity):
    return {
        "chainId": chain, "dexId": "uniswap", "pairAddress": f"0x{chain}",
        "baseToken": {"address": TOKEN}, "priceUsd": price, "liquidity": {"usd": liquidity},
    }


def test_a_robinhood_chain_token_is_priced_from_its_pool_with_eur_usd_from_ethereum(env, monkeypatch):
    settings = robinhood(env.settings)
    rpc_urls = []

    class Client:
        def __init__(self, *_, **__): ...
        def __enter__(self): return self
        def __exit__(self, *_): return False

        def get(self, url):
            # A richer pool for the same address on another chain must be ignored.
            pairs = [pair("ethereum", "9.99", 900_000), pair("robinhood", "0.0000044", 4_100)]
            return httpx.Response(200, request=httpx.Request("GET", url), json={"pairs": pairs})

        def post(self, url, json):
            rpc_urls.append(url)
            call, _block = json["params"]
            assert call["to"] == FEED
            result = "0x" + format(8, "064x") if call["data"] == "0x313ce567" else (
                "0x" + "".join(format(v, "064x") for v in (1, 110_000_000, 0, int(time.time()) - 600, 1)))
            return httpx.Response(200, request=httpx.Request("POST", url), json={"result": result})

    monkeypatch.setattr(token_price, "httpx", SimpleNamespace(Client=Client, HTTPError=httpx.HTTPError))
    quote = token_price.current_quote(settings, fakeredis.FakeRedis())
    assert quote is not None
    assert quote.pair == "0xrobinhood" and quote.liquidity_usd == 4_100
    assert quote.price_eur == pytest.approx(0.0000044 / 1.1)
    # Chainlink EUR/USD is read on Ethereum, never through the token chain's RPC.
    assert rpc_urls and set(rpc_urls) == {"https://ethereum-rpc.publicnode.com"}
    minimums = token_price.holder_minimums(settings, fakeredis.FakeRedis())
    assert minimums.local == pytest.approx(4.99 / (0.0000044 / 1.1), rel=1e-6, abs=1)


def balance_rpc(monkeypatch, seen, balance):
    def post(_client, url, json):
        if json["method"] == "eth_chainId":
            result = hex(4663)
        else:
            call, block = json["params"]
            seen.append((url, block))
            value = 18 if call["data"] == "0x313ce567" else balance
            result = "0x" + format(value, "064x")
        return httpx.Response(200, request=httpx.Request("POST", url), json={"result": result})

    original = httpx.Client

    class RpcClient(original):
        pass

    RpcClient.post = post
    monkeypatch.setattr(holder_access, "httpx", SimpleNamespace(Client=RpcClient, HTTPError=httpx.HTTPError))


@pytest.mark.parametrize("block", ["finalized", "safe", "latest"])
def test_the_balance_is_read_at_the_configured_block_on_the_token_chain(env, monkeypatch, block):
    settings = robinhood(env.settings)
    settings.holder_balance_block = block
    seen = []
    balance_rpc(monkeypatch, seen, balance=150 * 10**18)
    holder_access.check_balance(settings, "0x" + "cd" * 20, 100)
    assert seen and all(url == ROBINHOOD_RPC and used == block for url, used in seen)


def test_the_default_block_stays_finalized(env, monkeypatch):
    settings = robinhood(env.settings)
    seen = []
    balance_rpc(monkeypatch, seen, balance=50 * 10**18)
    with pytest.raises(ApiError) as error:
        holder_access.check_balance(settings, "0x" + "cd" * 20, 100)
    assert error.value.code == "INSUFFICIENT_FORGE"
    assert {used for _url, used in seen} == {"finalized"}


def test_production_requires_an_https_eur_usd_rpc():
    common = dict(_env_file=None, environment="production", session_cookie_secure=True,
                  cors_origins="https://forgeenhance.xyz")
    Settings(**common)  # the default Ethereum endpoint is HTTPS
    with pytest.raises(ValueError, match="FORGE_HOLDER_EUR_USD_RPC_URL"):
        Settings(**common, holder_eur_usd_rpc_url="http://insecure.example")


def test_unknown_balance_block_is_rejected():
    with pytest.raises(ValueError):
        Settings(_env_file=None, holder_balance_block="pending")
