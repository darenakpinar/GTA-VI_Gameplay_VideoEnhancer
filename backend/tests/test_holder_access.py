import uuid
from types import SimpleNamespace

import httpx
import pytest
from eth_account import Account
from eth_account.messages import encode_defunct

from app.db.models import MediaAsset
from app.db.session import session_scope
from app.services import holder_access

from .conftest import create_job, upload


def measured_upload(client, env, clips, seconds):
    asset_id = upload(client, clips["valid"]).json()["id"]
    with session_scope(env.sessions) as db:
        db.get(MediaAsset, uuid.UUID(asset_id)).duration_seconds = seconds
    return asset_id


@pytest.mark.parametrize(("duration", "status"), [(9.99, 201), (10, 201), (10.001, 403)])
def test_unconfigured_duration_boundary(env, client, clips, duration, status):
    response = create_job(client, measured_upload(client, env, clips, duration))
    assert response.status_code == status
    if status == 403:
        assert response.json()["code"] == "HOLDER_ACCESS_PENDING"
        assert client.get("/api/v1/jobs").json() == []


def test_holder_proof_and_balance_at_submission(env, client, clips, monkeypatch):
    account = Account.create()
    env.settings.holder_chain_id = 1
    env.settings.holder_rpc_url = "https://rpc.example"
    env.settings.holder_token_address = "0x" + "12" * 20
    env.settings.holder_min_tokens = 25
    balance = 25 * 10**6

    def rpc(_client, _url, json):
        if json["method"] == "eth_chainId":
            result = "0x1"
        else:
            call, block = json["params"]
            assert call["to"] == env.settings.holder_token_address and block == "finalized"
            if call["data"] == "0x313ce567":
                value = 6
            else:
                assert call["data"] == "0x70a08231" + account.address[2:].lower().zfill(64)
                value = balance
            result = "0x" + format(value, "064x")
        return httpx.Response(200, request=httpx.Request("POST", "https://rpc.example"), json={"result": result})

    # Replace only the RPC client's transport, leaving FastAPI TestClient untouched.
    original_client = httpx.Client

    class RpcClient(original_client):
        post = rpc

    monkeypatch.setattr(holder_access, "httpx", SimpleNamespace(Client=RpcClient, HTTPError=httpx.HTTPError))
    status_path = "/api/v1/wallet/status"
    unverified = {"address": None, "expiresInMs": 0}
    anonymous = client.get(status_path)
    assert anonymous.json() == unverified
    assert anonymous.headers["cache-control"] == "private, no-store"
    assert "set-cookie" not in anonymous.headers
    data = {"address": account.address}
    challenge = client.post("/api/v1/wallet/challenge", json=data, headers={"origin": "http://localhost:3000"})
    assert "set-cookie" in challenge.headers
    message = challenge.json()["message"]
    signed = Account.sign_message(encode_defunct(text=message), account.key)
    proof = {**data, "signature": "0x" + signed.signature.hex()}
    assert env.client().post("/api/v1/wallet/verify", json=proof).status_code == 403
    verification = client.post("/api/v1/wallet/verify", json=proof)
    assert verification.status_code == 200
    assert verification.json()["address"] == account.address
    assert client.post("/api/v1/wallet/verify", json=proof).status_code == 403
    status = client.get(status_path).json()
    assert status["address"] == account.address
    assert 0 < status["expiresInMs"] <= verification.json()["expiresInMs"]
    assert env.client().get(status_path).json() == unverified
    upload_id = measured_upload(client, env, clips, 12)
    balance -= 1
    assert create_job(client, upload_id).json()["code"] == "INSUFFICIENT_FORGE"
    balance += 1
    assert create_job(client, upload_id).status_code == 201
    token = client.cookies.get(env.settings.session_cookie_name)
    env.redis.expire(holder_access.verification_key(token, env.settings), 0)
    assert client.get(status_path).json() == unverified
    fresh_upload = measured_upload(client, env, clips, 12)
    assert create_job(client, fresh_upload).json()["code"] == "WALLET_REQUIRED"


@pytest.fixture
def holder_policy(env):
    env.settings.holder_chain_id = 1
    env.settings.holder_rpc_url = "https://rpc.example"
    env.settings.holder_token_address = "0x" + "12" * 20
    env.settings.holder_min_tokens = 25
    return env.settings


def signed_challenge(client, account, signer=None):
    data = {"address": account.address}
    response = client.post("/api/v1/wallet/challenge", json=data)
    assert response.status_code == 200
    message = response.json()["message"]
    signature = Account.sign_message(encode_defunct(text=message), (signer or account).key).signature
    return {**data, "signature": "0x" + signature.hex()}


@pytest.mark.parametrize("case", ["wrong signer", "expired nonce", "different origin", "different contract", "different chain", "replacement challenge"])
def test_challenge_context(env, client, holder_policy, case):
    account = Account.create()
    proof = signed_challenge(client, account, Account.create() if case == "wrong signer" else account)
    headers = {}
    if case == "expired nonce":
        [key] = env.redis.keys("*:challenge:*")
        assert 0 < env.redis.ttl(key) <= 300
        env.redis.expire(key, 0)
    elif case == "different origin":
        headers["Origin"] = "http://127.0.0.1:3000"
    elif case == "different contract":
        holder_policy.holder_token_address = "0x" + "34" * 20
    elif case == "different chain":
        holder_policy.holder_chain_id = 2
    elif case == "replacement challenge":
        signed_challenge(client, Account.create())
    assert client.post("/api/v1/wallet/verify", json=proof, headers=headers).status_code == 403
    assert client.get("/api/v1/wallet/status").json()["address"] is None


def test_session_upgrade_switch_and_disconnect(env, client, holder_policy, monkeypatch, clips):
    from datetime import timedelta

    import app.api.wallet as wallet
    from app.services import sessions

    monkeypatch.setattr(wallet, "check_balance", lambda *_: None)
    asset = upload(client, clips["valid"]).json()
    cookie = holder_policy.session_cookie_name
    first = Account.create()
    for account in (first, Account.create()):
        previous = client.cookies.get(cookie)
        proof = signed_challenge(client, account)
        assert client.get("/api/v1/wallet/status").json()["address"] is None
        challenged = client.cookies.get(cookie)
        assert client.post("/api/v1/wallet/verify", json=proof).status_code == 200
        assert len({previous, challenged, client.cookies.get(cookie)}) == 3
        for stale in (previous, challenged):
            old = env.client()
            old.cookies.set(cookie, stale)
            assert old.get(asset["contentUrl"]).status_code == 404
            assert old.get("/api/v1/wallet/status").json()["address"] is None
        assert client.get(asset["contentUrl"]).status_code == 200
        assert client.get("/api/v1/wallet/status").json()["address"] == account.address
    separate = env.client()
    assert separate.post("/api/v1/wallet/verify", json=signed_challenge(separate, first)).status_code == 200
    assert separate.get(asset["contentUrl"]).status_code == 404
    assert client.post("/api/v1/wallet/disconnect").status_code == 200
    assert client.get("/api/v1/wallet/status").json()["address"] is None
    assert client.get(asset["contentUrl"]).status_code == 200
    after_expiry = sessions.utcnow() + timedelta(days=holder_policy.session_ttl_days + 1)
    monkeypatch.setattr(sessions, "utcnow", lambda: after_expiry)
    assert separate.get("/api/v1/wallet/status").json()["address"] is None
    assert client.get(asset["contentUrl"]).status_code == 404


@pytest.mark.parametrize("origin", [None, "null", "https://untrusted.example"])
def test_mutations_require_trusted_origin(env, client, origin):
    client.headers.pop("Origin")
    headers = {"Origin": origin} if origin else {}
    for path in ("uploads", "jobs", "wallet/challenge", "wallet/verify", "wallet/disconnect"):
        response = client.post("/api/v1/" + path, headers=headers)
        assert response.json()["code"] == "ORIGIN_INVALID"
        assert "set-cookie" not in response.headers


@pytest.mark.parametrize("reply", [{"result": "0x2"}, {"error": {"code": -32000}}, {"result": "0x"}])
def test_unusable_rpc_denies_verification(client, holder_policy, monkeypatch, reply):
    def rpc(_client, url, json):
        return httpx.Response(200, request=httpx.Request("POST", url), json=reply)
    class RpcClient(httpx.Client):
        post = rpc
    monkeypatch.setattr(holder_access, "httpx", SimpleNamespace(Client=RpcClient, HTTPError=httpx.HTTPError))
    proof = signed_challenge(client, Account.create())
    assert client.post("/api/v1/wallet/verify", json=proof).json()["code"] == "BALANCE_UNAVAILABLE"
    assert client.get("/api/v1/wallet/status").json()["address"] is None


def test_preview_fields_cannot_establish_proof(env, holder_policy):
    from fastapi.testclient import TestClient

    from app.core.config import Settings
    from app.main import create_app

    config = Settings.model_validate({
        **holder_policy.model_dump(), "environment": "production",
        "cors_origins": "https://forge.example", "session_cookie_secure": True,
    })
    app = create_app(config, session_factory=env.sessions, redis=env.redis, storage=env.storage)
    client = TestClient(app, base_url="https://forge.example", headers={"Origin": "https://forge.example"})
    sample = "0x1234567890abcdef1234567890abcdef12347890"
    challenge = client.post("/api/v1/wallet/challenge", json={"address": sample})
    assert challenge.status_code == 200
    for attribute in ("HttpOnly", "Secure", "SameSite=Lax", "Path=/"):
        assert attribute in challenge.headers["set-cookie"]
    assert client.post("/api/v1/wallet/verify", json={
        "address": sample, "preview": True, "verified": True, "balance": "1000000",
    }).status_code == 422
    assert client.get("/api/v1/wallet/status").json()["address"] is None
