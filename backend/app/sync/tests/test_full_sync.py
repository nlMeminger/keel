"""One bank's "Sync now": what a partial failure, a deactivated account or an overlapping sync
may and may not change."""

import uuid
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.auth.models import User
from app.banks.models import Bank, PlaidItem
from app.banks.service import HoldingsSyncError, pull_accounts_and_holdings
from app.banks.tests.conftest import link_bank
from app.holdings.models import Holding
from app.metrics.models import Metric
from app.sync import service as sync_service
from app.sync.tests.conftest import plaid_error, plaid_txn, txn_page
from app.sync.tests.test_relink import FakePlaid, login, plaid  # noqa: F401
from app.transactions.models import Transaction

Auth = dict[str, str]
Linked = tuple[User, Bank, PlaidItem]


@pytest.fixture
def linked(db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]) -> Linked:  # noqa: F811
    bank = link_bank(db, login[1])
    sync_service.full_bank_sync(db, *bank)
    return bank


def _count(db: OrmSession, model: type) -> int:
    return db.scalar(select(func.count()).select_from(model)) or 0


@pytest.mark.parametrize(
    ("code", "health"), [("INSTITUTION_DOWN", "error"), ("ITEM_LOGIN_REQUIRED", "needs_reauth")]
)
def test_an_investment_error_still_syncs_the_rest_and_is_reported(
    db: OrmSession,
    plaid: FakePlaid,  # noqa: F811
    linked: Linked,
    code: str,
    health: str,
) -> None:
    plaid.holdings_error = plaid_error(code)
    plaid.set_account("checking1", 750)
    plaid.pages = [txn_page(added=[plaid_txn("checking1", "coffee", 4)])]

    with pytest.raises(HoldingsSyncError, match="Investment holdings could not be updated"):
        sync_service.full_bank_sync(db, *linked)

    assert _count(db, Transaction) == 1
    balance = select(Account.balance).where(Account.plaid_account_id == "checking1")
    assert db.scalar(balance) == 750
    assert _count(db, Holding) == 1
    assert linked[1].health == health


def test_a_deactivated_account_stays_deactivated_after_every_kind_of_sync(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,  # noqa: F811
    login: tuple[Auth, uuid.UUID],  # noqa: F811
    linked: Linked,
) -> None:
    user, bank, _item = linked
    accounts = db.scalars(select(Account)).all()
    for account in accounts:
        assert client.delete(f"/api/v1/accounts/{account.id}", headers=login[0]).status_code == 204
    history = _count(db, Metric)
    plaid.set_account("checking1", 1)
    plaid.holdings = []
    plaid.pages = [txn_page(added=[plaid_txn("checking1", "coffee", 4)])]

    sync_service.full_bank_sync(db, *linked)
    sync_service.sync_balances_for_user(db, user, bank.id)
    sync_service.sync_transactions_for_user(db, user, None)
    sync_service.sync_all_banks_balances(db)
    sync_service.sync_all_banks_transactions(db)

    for account in accounts:
        db.refresh(account)
        assert not account.is_active
        assert account.inactive_since is not None
    # Its balance, balance history and holdings stop too. Transactions are still spending.
    assert {account.balance for account in accounts} == {Decimal(1000), Decimal(500)}
    assert (_count(db, Metric), _count(db, Holding)) == (history, 1)
    assert _count(db, Transaction) == 1


def test_a_reactivated_account_syncs_again_and_counts_in_net_worth(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,  # noqa: F811
    login: tuple[Auth, uuid.UUID],  # noqa: F811
    linked: Linked,
) -> None:
    auth = login[0]
    account = db.scalars(select(Account).where(Account.plaid_account_id == "checking1")).one()
    client.delete(f"/api/v1/accounts/{account.id}", headers=auth)
    plaid.set_account("checking1", 750)
    sync_service.full_bank_sync(db, *linked)

    resp = client.post(f"/api/v1/accounts/{account.id}/reactivate", headers=auth)
    assert resp.status_code == 200
    sync_service.full_bank_sync(db, *linked)

    db.refresh(account)
    assert (account.is_active, account.inactive_since) == (True, None)
    assert account.balance == 750
    summary = client.get("/api/v1/dashboard/summary", headers=auth).json()["data"]
    assert Decimal(summary["net_worth"]) == 1250  # with the 500 investment account


def test_an_account_from_an_unlinked_bank_cannot_be_reactivated(
    client: TestClient,
    db: OrmSession,
    login: tuple[Auth, uuid.UUID],  # noqa: F811
    linked: Linked,
) -> None:
    auth = login[0]
    client.delete(f"/api/v1/banks/{linked[1].id}", headers=auth)

    for account in db.scalars(select(Account)).all():
        resp = client.post(f"/api/v1/accounts/{account.id}/reactivate", headers=auth)
        assert resp.status_code == 409
        assert resp.json()["error"]["code"] == "bank_unlinked"
        db.refresh(account)
        assert not account.is_active
        assert account.inactive_since is not None


def test_deactivating_an_unmatched_account_does_not_leave_its_bank_waiting(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,  # noqa: F811
    login: tuple[Auth, uuid.UUID],  # noqa: F811
    linked: Linked,
) -> None:
    auth, user_id = login
    client.delete(f"/api/v1/banks/{linked[1].id}", headers=auth)
    plaid.relink()
    user, bank, item = link_bank(db, user_id)
    accounts = pull_accounts_and_holdings(db, user, bank, item)
    path = f"/api/v1/banks/{bank.id}"
    assert client.get(path, headers=auth).json()["data"]["needs_account_match"] is True

    for account in accounts:
        client.delete(f"/api/v1/accounts/{account.id}", headers=auth)

    assert client.get(path, headers=auth).json()["data"]["needs_account_match"] is False


def test_two_overlapping_syncs_store_a_transaction_once(
    db: OrmSession,
    plaid: FakePlaid,  # noqa: F811
    linked: Linked,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    user, bank, item = linked
    page = txn_page(added=[plaid_txn("checking1", "coffee", 4, day=date(2026, 3, 4))])
    answer = plaid.transactions_sync

    def _other_sync_finishes_first(request: object) -> SimpleNamespace:
        plaid.pages = [page]
        monkeypatch.setattr(plaid, "transactions_sync", answer)
        sync_service.sync_transactions_for_bank(db, user, bank, item)
        plaid.pages = [page]
        return answer(request)

    monkeypatch.setattr(plaid, "transactions_sync", _other_sync_finishes_first)
    counts = sync_service.sync_transactions_for_bank(db, user, bank, item)

    assert counts["added"] == 0
    assert _count(db, Transaction) == 1
