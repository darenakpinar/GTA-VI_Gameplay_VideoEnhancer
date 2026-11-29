from datetime import timedelta

from eth_account import Account
from sqlalchemy import select

import app.api.wallet as wallet
from app.db.base import utcnow
from app.db.models import WalletConnection, WalletEvent
from app.db.session import session_scope
from app.services.retention import run_cleanup
from app.services.usage import weekly_usage

from .test_holder_access import holder_policy, signed_challenge  # noqa: F401  (fixture)


def events(env):
    with session_scope(env.sessions) as db:
        return [(row.event, row.address, row.chain_id) for row in db.scalars(select(WalletConnection).order_by(WalletConnection.id))]


def test_connection_and_verification_are_recorded(env, client, holder_policy, monkeypatch):  # noqa: F811
    monkeypatch.setattr(wallet, "check_balance", lambda *_: None)
    account = Account.create()
    proof = signed_challenge(client, account)
    assert events(env) == [("connected", account.address, 1)]

    # A failed verification (another browser's session) rolls back and records nothing.
    assert env.client().post("/api/v1/wallet/verify", json=proof).status_code == 403
    assert [event for event, *_ in events(env)] == ["connected"]

    assert client.post("/api/v1/wallet/verify", json=proof).status_code == 200
    assert events(env) == [("connected", account.address, 1), ("verified", account.address, 1)]


def test_insufficient_balance_records_only_the_connection(env, client, holder_policy, monkeypatch):  # noqa: F811
    from app.core.errors import ApiError

    def short(*_):
        raise ApiError(403, "INSUFFICIENT_FORGE", "Not enough FORGE.")

    monkeypatch.setattr(wallet, "check_balance", short)
    proof = signed_challenge(client, Account.create())
    assert client.post("/api/v1/wallet/verify", json=proof).json()["code"] == "INSUFFICIENT_FORGE"
    assert [event for event, *_ in events(env)] == ["connected"]


def test_weekly_usage_counts_events_and_unique_addresses(env):
    a, b = Account.create().address, Account.create().address
    with session_scope(env.sessions) as db:
        for address, event in [(a, "connected"), (a, "connected"), (a, "verified"), (b, "connected")]:
            db.add(WalletConnection(chain_id=1, address=address, event=event))
        db.add(WalletConnection(chain_id=1, address=b, event="verified", created_at=utcnow() - timedelta(days=8)))
    with session_scope(env.sessions) as db:
        report = weekly_usage(db)
    assert report["wallet.connected"] == 3
    assert report["wallet.connected.unique_addresses"] == 2
    assert report["wallet.verified"] == 1
    assert report["wallet.verified.unique_addresses"] == 1


def test_cleanup_deletes_wallet_events_past_retention(env):
    now = utcnow()
    with session_scope(env.sessions) as db:
        for age in (400, 10):
            db.add(WalletConnection(chain_id=1, address=Account.create().address, event=WalletEvent.CONNECTED.value,
                                    created_at=now - timedelta(days=age)))
    report = run_cleanup(env.sessions, env.storage, work_dir=env.settings.work_dir,
                         metadata_retention=timedelta(days=30), wallet_retention=timedelta(days=365), now=now)
    assert report.wallet_events_deleted == 1
    assert len(events(env)) == 1
