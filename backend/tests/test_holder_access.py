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
            assert call["to"] == env.settings.holder_token_address and block == "latest"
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
    with session_scope(env.sessions) as db:
        owner = db.get(MediaAsset, uuid.UUID(upload_id)).owner_id
    env.redis.expire(holder_access.verification_key(owner), 0)
    assert client.get(status_path).json() == unverified
    fresh_upload = measured_upload(client, env, clips, 12)
    assert create_job(client, fresh_upload).json()["code"] == "WALLET_REQUIRED"
