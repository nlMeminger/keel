"""Unlinking a bank and linking it again. Plaid then reports the same accounts and transactions
under new ids, and nothing may end up counted twice (SPEC.md §5)."""

import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.banks import service as banks_service
from app.banks.models import Bank, PlaidItem
from app.banks.tests.conftest import FakePlaid as FakeAccounts
from app.banks.tests.conftest import link_bank
from app.categories.models import Category
from app.category_rules.models import CategoryRule
from app.holdings.models import Holding
from app.metrics.models import Metric
from app.sync import service as sync_service
from app.sync.tests.conftest import plaid_error, plaid_txn, txn_page
from app.transactions.models import Transaction

Auth = dict[str, str]


class FakePlaid(FakeAccounts):
    """One bank with a checking account and an IRA. `relink` gives everything new ids, which is
    what Plaid does; the ids end in the number of the link."""

    def __init__(self) -> None:
        super().__init__()
        self.pages: list[SimpleNamespace] = []
        self.link = 0
        # Set to make removing the bank's connection fail.
        self.remove_error: Exception | None = None
        self.relink()

    def relink(self) -> None:
        self.link += 1
        self._accounts = {}
        self.holdings = []
        self.set_account(f"checking{self.link}", 1000)
        self.set_account(f"ira{self.link}", 500, type_="investment")
        self.add_holding(f"ira{self.link}", "aaa", quantity=1, value=500, cost=400)

    def item_remove(self, _request: object) -> None:
        if self.remove_error is not None:
            raise self.remove_error

    def transactions_sync(self, _request: object) -> SimpleNamespace:
        page = self.pages.pop(0) if self.pages else txn_page()
        return SimpleNamespace(**vars(page), has_more=False, next_cursor=f"cursor-{uuid.uuid4()}")

    def report(self, *txns: tuple[str, float, date], pending: bool = False) -> None:
        """Queues the next sync's transactions, (description, amount, day) each."""
        added = []
        for index, (name, amount, day) in enumerate(txns):
            txn = plaid_txn(
                f"checking{self.link}",
                f"{name}-{index}-{self.link}-{uuid.uuid4()}",
                amount,
                day=day,
            )
            txn.name, txn.pending = name, pending
            added.append(txn)
        self.pages.append(txn_page(added=added))


@pytest.fixture
def plaid(monkeypatch: pytest.MonkeyPatch) -> FakePlaid:
    fake = FakePlaid()
    monkeypatch.setattr(banks_service, "get_plaid_client", lambda: fake)
    monkeypatch.setattr(sync_service, "get_plaid_client", lambda: fake)
    return fake


@pytest.fixture
def login(register_and_login: Callable[[str], tuple[str, uuid.UUID]]) -> tuple[Auth, uuid.UUID]:
    token, user_id = register_and_login("relink@example.com")
    return {"Authorization": f"Bearer {token}"}, user_id


GROCERIES = ("Groceries", 40.0, date(2026, 3, 4))


def _link(client: TestClient, db: OrmSession, login: tuple[Auth, uuid.UUID]) -> Bank:
    """Links the bank and runs its first sync, as the app does."""
    user, bank, item = link_bank(db, login[1])
    banks_service.pull_accounts_and_holdings(db, user, bank, item)
    _sync(client, login[0], bank)
    return bank


def _sync(client: TestClient, auth: Auth, bank: Bank) -> None:
    assert client.post(f"/api/v1/banks/{bank.id}/sync", headers=auth).status_code == 202


def _unlink(client: TestClient, auth: Auth, bank: Bank) -> None:
    assert client.delete(f"/api/v1/banks/{bank.id}", headers=auth).status_code == 204


def _options(client: TestClient, auth: Auth, bank: Bank) -> dict[str, list[dict[str, str]]]:
    response = client.get(f"/api/v1/banks/{bank.id}/account-matches", headers=auth)
    assert response.status_code == 200
    data: dict[str, list[dict[str, str]]] = response.json()["data"]
    return data


def _answer(client: TestClient, auth: Auth, bank: Bank, *, same: bool = True) -> dict[str, object]:
    """Matches every account to the previous one of its type, or says none was there before."""
    options = _options(client, auth, bank)
    previous = {account["account_type"]: account["id"] for account in options["previous_accounts"]}
    response = client.post(
        f"/api/v1/banks/{bank.id}/account-matches",
        headers=auth,
        json={
            "matches": [
                {
                    "account_id": account["id"],
                    "previous_account_id": previous[account["account_type"]] if same else None,
                }
                for account in options["accounts"]
            ]
        },
    )
    assert response.status_code == 200
    data: dict[str, object] = response.json()["data"]
    return data


def _spending(client: TestClient, auth: Auth) -> Decimal:
    rows = client.get(
        "/api/v1/reports/spending-by-category",
        headers=auth,
        params={"date_from": "2026-01-01", "date_to": "2026-12-31"},
    ).json()["data"]
    return sum((Decimal(row["total"]) for row in rows), Decimal(0))


def _count(db: OrmSession, model: type[Account | Transaction | Holding]) -> int:
    return db.scalar(select(func.count()).select_from(model)) or 0


def test_a_matched_bank_keeps_its_history_and_counts_everything_once(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, user_id = login
    plaid.report(GROCERIES)
    bank = _link(client, db, login)
    checking = db.scalar(select(Account).where(Account.plaid_account_id == "checking1"))
    txn = db.scalar(select(Transaction))
    category = db.scalar(select(Category).where(Category.primary_category != "Transfer"))
    assert checking is not None and txn is not None and category is not None
    txn.category_id, txn.notes = category.id, "for the party"
    rule = CategoryRule(
        user_id=user_id, category_id=category.id, account_id=checking.id, priority=1
    )
    db.add(rule)
    db.commit()
    _unlink(client, auth, bank)

    plaid.relink()
    plaid.report(GROCERIES, ("Coffee", 5.0, date(2026, 3, 6)))
    bank = _link(client, db, login)
    shown = client.get(f"/api/v1/banks/{bank.id}", headers=auth).json()["data"]
    assert shown["needs_account_match"] is True
    assert _spending(client, auth) == 40  # nothing was imported while the question is open
    assert len(plaid.pages) == 1  # and Plaid wasn't asked, so the history isn't used up

    assert _answer(client, auth, bank)["needs_account_match"] is False
    _sync(client, auth, bank)

    db.expire_all()
    assert _spending(client, auth) == 45
    assert (_count(db, Account), _count(db, Transaction), _count(db, Holding)) == (2, 2, 1)
    assert checking.plaid_account_id == "checking2"
    assert (checking.is_active, checking.inactive_since, checking.bank_id) == (True, None, bank.id)
    assert (txn.category_id, txn.notes, txn.carried_over) == (category.id, "for the party", False)
    assert rule.account_id == checking.id
    today = datetime.now(UTC).date().isoformat()
    [point] = client.get(
        "/api/v1/reports/net-worth-history",
        headers=auth,
        params={"date_from": today, "date_to": today},
    ).json()["data"]
    assert Decimal(point["net_worth"]) == 1500


def test_a_bank_plaid_has_forgotten_can_be_unlinked_and_its_deactivated_accounts_matched(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, _ = login
    plaid.report(GROCERIES)
    bank = _link(client, db, login)
    for account in db.scalars(select(Account)).all():
        response = client.delete(f"/api/v1/accounts/{account.id}", headers=auth)
        assert response.status_code == 204
    plaid.remove_error = plaid_error("ITEM_NOT_FOUND")
    _unlink(client, auth, bank)
    db.expire_all()
    [item] = db.scalars(select(PlaidItem))
    assert item.removed_at is not None

    plaid.relink()
    plaid.report(GROCERIES)
    bank = _link(client, db, login)
    _answer(client, auth, bank)
    _sync(client, auth, bank)

    db.expire_all()
    assert (_count(db, Account), _count(db, Transaction), _count(db, Holding)) == (2, 1, 1)
    accounts = db.scalars(select(Account)).all()
    assert all(account.is_active and account.bank_id == bank.id for account in accounts)


def test_a_bank_stays_linked_when_plaid_could_not_remove_it(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    """Otherwise the connection would live on at Plaid with nothing here pointing at it."""
    auth, _ = login
    bank = _link(client, db, login)
    plaid.remove_error = plaid_error("INTERNAL_SERVER_ERROR")

    assert client.delete(f"/api/v1/banks/{bank.id}", headers=auth).status_code == 502

    db.expire_all()
    [item] = db.scalars(select(PlaidItem))
    assert item.removed_at is None
    assert all(account.is_active for account in db.scalars(select(Account)))


def test_saying_the_accounts_are_new_imports_them_separately(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, _ = login
    _unlink(client, auth, _link(client, db, login))
    plaid.relink()
    plaid.report(GROCERIES)
    bank = _link(client, db, login)

    _answer(client, auth, bank, same=False)
    _sync(client, auth, bank)

    assert _count(db, Account) == 4
    assert _spending(client, auth) == 40


def test_a_first_link_and_a_manual_account_ask_nothing(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, user_id = login
    db.add(Account(user_id=user_id, name="Old", account_type="savings", balance=1, is_active=False))
    db.commit()
    plaid.report(GROCERIES)
    bank = _link(client, db, login)

    assert _options(client, auth, bank)["previous_accounts"] == []
    assert _spending(client, auth) == 40


def test_history_that_arrives_over_several_syncs_is_still_recognised(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, _ = login
    older = ("Rent", 900.0, date(2026, 1, 2))
    plaid.report(GROCERIES, older)
    _unlink(client, auth, _link(client, db, login))
    plaid.relink()
    bank = _link(client, db, login)
    _answer(client, auth, bank)
    plaid.report(GROCERIES)
    _sync(client, auth, bank)
    plaid.report(older)
    _sync(client, auth, bank)

    assert _spending(client, auth) == 940
    assert _count(db, Transaction) == 2


def test_only_real_copies_are_merged(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    """Two equal purchases on one day stay two, and so does the same purchase on the next day,
    even where Plaid's new history no longer reaches the first one."""
    auth, _ = login
    day, next_day = date(2026, 3, 4), date(2026, 3, 5)
    plaid.report(("Bus", 3.0, date(2026, 3, 3)), ("Bus", 3.0, day), ("Bus", 3.0, day))
    _unlink(client, auth, _link(client, db, login))
    plaid.relink()
    plaid.report(("Bus", 3.0, day), ("Bus", 3.0, day), ("Bus", 3.0, next_day))
    bank = _link(client, db, login)
    _answer(client, auth, bank)
    _sync(client, auth, bank)

    assert _spending(client, auth) == 12


def test_transactions_pending_at_the_unlink_do_not_stay_behind(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, _ = login
    day, posted = date(2026, 3, 4), date(2026, 3, 6)
    plaid.report(("Shoes", 60.0, day), ("Restaurant", 20.0, day), pending=True)
    _unlink(client, auth, _link(client, db, login))
    shoes_id = db.scalar(select(Transaction.id).where(Transaction.description == "Shoes"))
    plaid.relink()
    # The restaurant posted with a tip, so its amount is different too.
    plaid.report(
        ("Shoes", 60.0, posted), ("Restaurant", 24.0, posted), ("Earlier", 1.0, date(2026, 3, 1))
    )
    bank = _link(client, db, login)
    _answer(client, auth, bank)
    _sync(client, auth, bank)

    db.expire_all()
    assert _spending(client, auth) == 85
    shoes = db.get(Transaction, shoes_id)
    assert shoes is not None
    assert (shoes.date, shoes.pending) == (posted, False)


def test_a_bank_already_relinked_and_double_counted_can_be_matched_later(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    """What relinking left behind before this existed: a second copy of everything, here with a
    transfer confirmed on the new copy and a category set on the old one."""
    auth, user_id = login
    payment = ("Card payment", 200.0, date(2026, 3, 10))
    plaid.report(GROCERIES, payment)
    _unlink(client, auth, _link(client, db, login))
    category = db.scalar(select(Category).where(Category.primary_category != "Transfer"))
    old = db.scalar(select(Transaction).where(Transaction.amount == -40))
    assert category is not None and old is not None
    old.category_id = category.id
    db.commit()
    plaid.relink()
    plaid.report(GROCERIES, payment, ("Coffee", 5.0, date(2026, 3, 11)))
    bank = _link(client, db, login)
    _answer(client, auth, bank, same=False)
    _sync(client, auth, bank)
    assert _spending(client, auth) == 485
    card = Account(user_id=user_id, name="Card", account_type="credit_card", balance=0)
    db.add(card)
    db.commit()
    received = client.post(
        "/api/v1/transactions",
        headers=auth,
        json={
            "account_id": str(card.id),
            "amount": "200",
            "description": "Payment received",
            "date": "2026-03-10",
        },
    ).json()["data"]
    # Make sure the pairing is with the new copy, whichever one detection picked.
    new_payment = db.scalar(
        select(Transaction)
        .join(Account)
        .where(Account.plaid_account_id == "checking2", Transaction.amount == -200)
    )
    other = db.get(Transaction, uuid.UUID(received["id"]))
    assert new_payment is not None and other is not None
    for txn in db.scalars(select(Transaction).where(Transaction.amount == -200)):
        txn.transfer_status, txn.paired_transaction_id = "none", None
    new_payment.transfer_status, new_payment.paired_transaction_id = "suggested", other.id
    other.paired_transaction_id = new_payment.id
    db.commit()
    client.patch(
        f"/api/v1/transactions/{other.id}", headers=auth, json={"transfer_status": "confirmed"}
    )

    _answer(client, auth, bank)
    _sync(client, auth, bank)

    db.expire_all()
    assert _spending(client, auth) == 45
    assert old.category_id == category.id
    kept = db.scalar(select(Transaction).where(Transaction.amount == -200))
    assert kept is not None
    assert (kept.transfer_status, kept.paired_transaction_id) == ("confirmed", other.id)
    assert other.paired_transaction_id == kept.id
    assert _count(db, Account) == 3
    assert _count(db, Holding) == 1


def test_unlinking_before_answering_leaves_nothing_waiting(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, _ = login
    _unlink(client, auth, _link(client, db, login))
    plaid.relink()
    _unlink(client, auth, _link(client, db, login))
    assert db.scalars(select(Account.id).where(Account.awaiting_match.is_(True))).all() == []


@pytest.mark.parametrize("problem", ["type", "twice", "active"])
def test_impossible_matches_are_refused_and_change_nothing(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,
    login: tuple[Auth, uuid.UUID],
    problem: str,
) -> None:
    auth, _ = login
    _unlink(client, auth, _link(client, db, login))
    plaid.relink()
    bank = _link(client, db, login)
    options = _options(client, auth, bank)
    new = {account["account_type"]: account["id"] for account in options["accounts"]}
    old = {account["account_type"]: account["id"] for account in options["previous_accounts"]}
    cases: dict[str, list[tuple[str, str | None]]] = {
        # The first pair is fine, and must not be saved when the second isn't.
        "type": [(new["savings"], None), (new["investment"], old["savings"])],
        "twice": [(new["savings"], old["savings"]), (new["investment"], old["savings"])],
        "active": [(new["savings"], new["savings"])],
    }

    response = client.post(
        f"/api/v1/banks/{bank.id}/account-matches",
        headers=auth,
        json={"matches": [{"account_id": a, "previous_account_id": p} for a, p in cases[problem]]},
    )

    assert response.status_code == (404 if problem == "active" else 422)
    assert _count(db, Account) == 4
    shown = client.get(f"/api/v1/banks/{bank.id}", headers=auth).json()["data"]
    assert shown["needs_account_match"] is True


def test_another_user_can_neither_match_nor_be_matched(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,
    login: tuple[Auth, uuid.UUID],
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
) -> None:
    auth, _ = login
    _unlink(client, auth, _link(client, db, login))
    previous_id = str(db.scalar(select(Account.id).where(Account.account_type == "savings")))
    plaid.relink()
    token, other_id = register_and_login("relink-intruder@example.com")
    other_auth = {"Authorization": f"Bearer {token}"}
    other_bank = _link(client, db, (other_auth, other_id))
    [other_account] = [
        account["id"]
        for account in _options(client, other_auth, other_bank)["accounts"]
        if account["account_type"] == "savings"
    ]
    url = f"/api/v1/banks/{other_bank.id}/account-matches"
    steal = {"matches": [{"account_id": other_account, "previous_account_id": previous_id}]}

    assert client.get(url, headers=auth).status_code == 404
    assert client.post(url, headers=auth, json=steal).status_code == 404
    assert client.post(url, headers=other_auth, json=steal).status_code == 404
    assert client.get(url).status_code == 401
    assert client.post(url, json=steal).status_code == 401
    assert _options(client, other_auth, other_bank)["previous_accounts"] == []


@pytest.mark.parametrize("how", ["unlink", "deactivate"])
def test_an_inactive_account_leaves_net_worth_from_that_day_and_reports_drop_its_holdings(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,
    login: tuple[Auth, uuid.UUID],
    how: str,
) -> None:
    auth, user_id = login
    bank = _link(client, db, login)
    today = datetime.now(UTC).date()
    last_month_end = today.replace(day=1).toordinal() - 1
    # As if the accounts had been there, with these balances, since last month.
    for metric in db.scalars(select(Metric).where(Metric.user_id == user_id)):
        metric.date = date.fromordinal(last_month_end)
    db.commit()
    url = "/api/v1/reports/net-worth-history"
    window = {"date_from": date.fromordinal(last_month_end).isoformat(), "date_to": str(today)}
    before = client.get(url, headers=auth, params=window).json()["data"]
    assert {Decimal(point["net_worth"]) for point in before} == {Decimal(1500)}

    if how == "unlink":
        _unlink(client, auth, bank)
    else:
        for account_id in db.scalars(select(Account.id)):
            client.delete(f"/api/v1/accounts/{account_id}", headers=auth)

    after = client.get(url, headers=auth, params=window).json()["data"]
    assert after[:-1] == before[:-1]
    assert Decimal(after[-1]["net_worth"]) == 0
    assert client.get("/api/v1/reports/investments", headers=auth).json()["data"] == []
    summary = client.get("/api/v1/dashboard/summary", headers=auth).json()["data"]
    assert Decimal(summary["net_worth"]) == 0
    assert Decimal(summary["net_worth_delta"]) == 0


def test_deactivating_again_keeps_the_first_date(
    client: TestClient, db: OrmSession, login: tuple[Auth, uuid.UUID]
) -> None:
    auth, user_id = login
    account = Account(
        user_id=user_id,
        name="Old",
        account_type="savings",
        balance=1,
        is_active=False,
        inactive_since=date(2026, 1, 1),
    )
    db.add(account)
    db.commit()
    assert client.delete(f"/api/v1/accounts/{account.id}", headers=auth).status_code == 204
    db.refresh(account)
    assert account.inactive_since == date(2026, 1, 1)
