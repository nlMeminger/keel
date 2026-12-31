"""Syncing a linked account records its balance history (API_SPEC.md §14), which is what
net-worth-history and the account's own balance chart are built from."""

import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.banks.service import pull_accounts_and_holdings
from app.banks.tests.conftest import FakePlaid, link_bank
from app.metrics.models import Metric
from app.sync.service import sync_all_banks_balances

Register = Callable[[str], tuple[str, uuid.UUID]]


def _history(db: OrmSession, plaid_account_id: str) -> list[Decimal]:
    """Every recorded balance for one linked account, oldest first."""
    return list(
        db.scalars(
            select(Metric.value)
            .join(Account, Metric.account_id == Account.id)
            .where(Account.plaid_account_id == plaid_account_id, Metric.type == "account_balance")
            .order_by(Metric.created_at)
        )
    )


def test_linking_records_a_starting_balance_for_each_account(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    _token, user_id = register_and_login("history-link@example.com")
    fake_plaid.set_account("checking", 100.0)
    fake_plaid.set_account("savings", 250.5)

    pull_accounts_and_holdings(db, *link_bank(db, user_id))

    assert _history(db, "checking") == [Decimal("100.00")]
    assert _history(db, "savings") == [Decimal("250.50")]
    dates = set(db.scalars(select(Metric.date)))
    assert dates == {datetime.now(UTC).date()}


def test_only_a_changed_balance_adds_an_entry(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    _token, user_id = register_and_login("history-change@example.com")
    linked = link_bank(db, user_id)
    fake_plaid.set_account("checking", 100.0)
    pull_accounts_and_holdings(db, *linked)
    pull_accounts_and_holdings(db, *linked)
    assert _history(db, "checking") == [Decimal("100.00")]

    fake_plaid.set_account("checking", 80.0)
    pull_accounts_and_holdings(db, *linked)
    assert _history(db, "checking") == [Decimal("100.00"), Decimal("80.00")]


def test_a_balance_with_fractions_of_a_cent_is_not_seen_as_changed_every_sync(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    _token, user_id = register_and_login("history-rounding@example.com")
    linked = link_bank(db, user_id)
    fake_plaid.set_account("checking", 100.125)
    pull_accounts_and_holdings(db, *linked)
    pull_accounts_and_holdings(db, *linked)
    assert _history(db, "checking") == [Decimal("100.13")]


def test_an_existing_account_with_no_history_gets_a_starting_entry(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    _token, user_id = register_and_login("history-backfill@example.com")
    linked = link_bank(db, user_id)
    fake_plaid.set_account("checking", 100.0)
    pull_accounts_and_holdings(db, *linked)
    # Put the account back in the state of one linked before sync recorded any history.
    db.execute(delete(Metric))
    db.commit()

    pull_accounts_and_holdings(db, *linked)
    assert _history(db, "checking") == [Decimal("100.00")]


def test_scheduled_sync_records_each_entry_under_the_accounts_owner(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    _token, owner_id = register_and_login("history-owner@example.com")
    register_and_login("history-bystander@example.com")
    link_bank(db, owner_id)
    fake_plaid.set_account("checking", 100.0)

    sync_all_banks_balances(db)

    assert list(db.scalars(select(Metric.user_id))) == [owner_id]


def test_linked_accounts_count_in_net_worth_history_using_the_days_last_balance(
    client: TestClient, db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    token, user_id = register_and_login("history-net-worth@example.com")
    linked = link_bank(db, user_id)
    fake_plaid.set_account("checking", 1000.0)
    fake_plaid.set_account("card", 200.0, type_="credit")
    fake_plaid.set_account("loan", 300.0, type_="loan")
    pull_accounts_and_holdings(db, *linked)
    # A second change on the same day: the later balance is the one that counts.
    fake_plaid.set_account("checking", 900.0)
    pull_accounts_and_holdings(db, *linked)

    headers = {"Authorization": f"Bearer {token}"}
    points = client.get("/api/v1/reports/net-worth-history", headers=headers).json()["data"]
    assert points[-1]["net_worth"] == "400.00"  # 900 - 200 owed - 300 owed

    checking = db.scalar(select(Account).where(Account.plaid_account_id == "checking"))
    assert checking is not None
    entries = client.get(f"/api/v1/accounts/{checking.id}/balance-history", headers=headers).json()
    assert [e["value"] for e in entries["data"]] == ["900.00", "1000.00"]
