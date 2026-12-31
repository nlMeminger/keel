"""Each sync replaces an account's Plaid-sourced holdings with the set Plaid returned
(SPEC.md §5), so sold positions disappear and nothing is duplicated."""

import uuid
from collections.abc import Callable
from decimal import Decimal

import pytest
from plaid.exceptions import ApiException
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.auth.models import User
from app.banks.models import Bank, PlaidItem
from app.banks.service import pull_accounts_and_holdings
from app.banks.tests.conftest import FakePlaid, link_bank
from app.core.errors import AppError
from app.holdings.models import Holding

Linked = tuple[User, Bank, PlaidItem]


@pytest.fixture
def linked(
    db: OrmSession,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
    fake_plaid: FakePlaid,
) -> Linked:
    """A linked bank with two investment accounts, "ira" holding aaa+bbb and "taxable"
    holding aaa, already synced once."""
    _token, user_id = register_and_login("holdings-sync@example.com")
    fake_plaid.set_account("ira", 500.0, type_="investment")
    fake_plaid.set_account("taxable", 100.0, type_="investment")
    fake_plaid.add_holding("ira", "aaa", quantity=1, value=100, cost=90)
    fake_plaid.add_holding("ira", "bbb", quantity=2, value=400, cost=300)
    fake_plaid.add_holding("taxable", "aaa", quantity=1, value=100, cost=80)
    bank = link_bank(db, user_id)
    pull_accounts_and_holdings(db, *bank)
    return bank


def _held(db: OrmSession, plaid_account_id: str) -> list[tuple[str, Decimal]]:
    """(symbol, quantity) of everything stored for one account, manual rows included."""
    rows = db.execute(
        select(Holding.symbol, Holding.quantity)
        .join(Account, Holding.account_id == Account.id)
        .where(Account.plaid_account_id == plaid_account_id)
        .order_by(Holding.symbol)
    )
    return [(symbol, quantity) for symbol, quantity in rows]


def _account(db: OrmSession, plaid_account_id: str) -> Account:
    account = db.scalar(select(Account).where(Account.plaid_account_id == plaid_account_id))
    assert account is not None
    return account


def test_a_sold_holding_is_removed_and_other_accounts_keep_theirs(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid
) -> None:
    assert _held(db, "ira") == [("AAA", Decimal(1)), ("BBB", Decimal(2))]

    fake_plaid.holdings = [
        h for h in fake_plaid.holdings if (h.account_id, h.security_id) != ("ira", "aaa")
    ]
    pull_accounts_and_holdings(db, *linked)

    assert _held(db, "ira") == [("BBB", Decimal(2))]
    assert _held(db, "taxable") == [("AAA", Decimal(1))]


def test_selling_everything_leaves_an_empty_list(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid
) -> None:
    fake_plaid.holdings = []
    pull_accounts_and_holdings(db, *linked)
    assert _held(db, "ira") == []


def test_a_failed_plaid_call_changes_nothing(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid
) -> None:
    fake_plaid.holdings = []
    fake_plaid.holdings_error = ApiException(status=500, reason="Plaid is down")
    with pytest.raises(AppError):
        pull_accounts_and_holdings(db, *linked)
    assert _held(db, "ira") == [("AAA", Decimal(1)), ("BBB", Decimal(2))]


def test_an_account_missing_from_the_response_keeps_its_holdings(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid
) -> None:
    fake_plaid.omitted_from_holdings = {"ira"}
    pull_accounts_and_holdings(db, *linked)
    assert _held(db, "ira") == [("AAA", Decimal(1)), ("BBB", Decimal(2))]


def test_entries_split_for_one_security_are_added_up(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid
) -> None:
    fake_plaid.add_holding("ira", "bbb", quantity=0.5, value=100.25, cost=50.75)
    pull_accounts_and_holdings(db, *linked)

    [holding] = db.scalars(
        select(Holding).where(
            Holding.account_id == _account(db, "ira").id, Holding.security_id == "bbb"
        )
    )
    assert holding.quantity == Decimal("2.5")
    assert holding.current_value == Decimal("500.25")
    assert holding.cost_basis == Decimal("350.75")


def test_an_imported_holding_without_a_security_id_is_replaced(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid
) -> None:
    db.add(
        Holding(
            account_id=_account(db, "ira").id,
            symbol="AAA",
            name="AAA",
            quantity=9,
            cost_basis=1,
            source="plaid",
        )
    )
    db.commit()
    pull_accounts_and_holdings(db, *linked)
    assert _held(db, "ira") == [("AAA", Decimal(1)), ("BBB", Decimal(2))]


def test_manual_and_other_users_holdings_are_untouched(
    db: OrmSession,
    linked: Linked,
    fake_plaid: FakePlaid,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
) -> None:
    _token, other_id = register_and_login("holdings-sync-other@example.com")
    other_account = Account(
        user_id=other_id, name="Other", account_type="investment", balance=0, detail={}
    )
    db.add(other_account)
    db.flush()
    for account_id, source in ((_account(db, "ira").id, "manual"), (other_account.id, "plaid")):
        db.add(
            Holding(
                account_id=account_id,
                symbol="KEPT",
                name="Kept",
                quantity=3,
                cost_basis=1,
                source=source,
            )
        )
    db.commit()

    fake_plaid.holdings = []
    pull_accounts_and_holdings(db, *linked)

    kept = db.scalars(select(Holding.account_id)).all()
    assert sorted(kept) == sorted([_account(db, "ira").id, other_account.id])


def test_syncing_twice_with_the_same_data_gives_the_same_result(
    db: OrmSession, linked: Linked
) -> None:
    before = (_held(db, "ira"), _held(db, "taxable"))
    pull_accounts_and_holdings(db, *linked)
    assert (_held(db, "ira"), _held(db, "taxable")) == before


def _cost_after_sync(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid, *costs: float | None
) -> Decimal | None:
    """Syncs one 100.00 position per given cost, all for the same security, and returns the
    cost stored for the resulting holding."""
    fake_plaid.holdings = []
    for cost in costs:
        fake_plaid.add_holding("ira", "cash", quantity=100, value=100, cost=cost)
    pull_accounts_and_holdings(db, *linked)
    [holding] = db.scalars(select(Holding).where(Holding.security_id == "cash"))
    return holding.cost_basis


@pytest.mark.parametrize("reported", [None, 0.0])
def test_a_missing_or_zero_cost_is_stored_as_unknown_until_plaid_reports_one(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid, reported: float | None
) -> None:
    assert _cost_after_sync(db, linked, fake_plaid, reported) is None
    assert _cost_after_sync(db, linked, fake_plaid, 60.0) == Decimal("60.00")


def test_one_part_with_an_unknown_cost_makes_the_total_unknown(
    db: OrmSession, linked: Linked, fake_plaid: FakePlaid
) -> None:
    assert _cost_after_sync(db, linked, fake_plaid, 60.0, None) is None
    assert _cost_after_sync(db, linked, fake_plaid, None, 60.0) is None
