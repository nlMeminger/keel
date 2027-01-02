"""Plaid posts a pending transaction by adding a new one that points back at it and removing the
pending one. What the user did to the pending one has to survive that, and no transfer may be
left without its other side."""

import uuid
from collections.abc import Callable
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.categories.models import Category
from app.merchants.models import Merchant
from app.sync.service import sync_all_banks_transactions
from app.sync.tests.conftest import FakePlaid, link_bank, plaid_txn, txn_page
from app.transactions.models import Transaction

Auth = dict[str, str]


@pytest.fixture
def auth(
    db: OrmSession,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
    fake_plaid: FakePlaid,
) -> Auth:
    """A user with two linked banks, "checking" and "card", where a pending $500 card payment
    has just synced on both sides."""
    token, user_id = register_and_login("posting@example.com")
    link_bank(db, user_id, "checking")
    link_bank(db, user_id, "card")
    fake_plaid.pages = {
        "checking": [txn_page(added=[plaid_txn("checking", "out", 500, pending=True)])],
        "card": [txn_page(added=[plaid_txn("card", "in", -500, pending=True)])],
    }
    sync_all_banks_transactions(db)
    return {"Authorization": f"Bearer {token}"}


def _txn(db: OrmSession, plaid_id: str) -> Transaction:
    txn = db.scalar(
        select(Transaction)
        .where(Transaction.plaid_transaction_id == plaid_id)
        .execution_options(populate_existing=True)
    )
    assert txn is not None
    return txn


def _confirm(client: TestClient, auth: Auth, txn: Transaction) -> None:
    response = client.patch(
        f"/api/v1/transactions/{txn.id}", headers=auth, json={"transfer_status": "confirmed"}
    )
    assert response.status_code == 200


def _spending(client: TestClient, auth: Auth) -> Decimal:
    response = client.get(
        "/api/v1/reports/spending-by-category",
        headers=auth,
        params={"date_from": "2026-03-01", "date_to": "2026-03-31"},
    )
    assert response.status_code == 200
    return sum((Decimal(row["total"]) for row in response.json()["data"]), Decimal(0))


def _posted(amount: float = 500) -> list[SimpleNamespace]:
    """Pages in which the pending "out" posts as "out-posted", a day later."""
    return [
        txn_page(
            added=[
                plaid_txn(
                    "checking",
                    "out-posted",
                    amount,
                    pending_transaction_id="out",
                    day=date(2026, 3, 5),
                )
            ],
            removed=["out"],
        )
    ]


def test_user_changes_survive_posting(db: OrmSession, auth: Auth, fake_plaid: FakePlaid) -> None:
    pending = _txn(db, "out")
    pending_id = pending.id
    category = db.scalars(select(Category)).first()
    merchant = Merchant(user_id=pending.user_id, name="Card company")
    db.add(merchant)
    db.flush()
    assert category is not None
    pending.category_id, pending.merchant_id = category.id, merchant.id
    pending.notes = "March bill"
    db.commit()
    fake_plaid.pages["checking"] = _posted()

    result = sync_all_banks_transactions(db)

    posted = _txn(db, "out-posted")
    assert posted.id == pending_id
    assert (posted.pending, posted.date) == (False, date(2026, 3, 5))
    assert (posted.category_id, posted.merchant_id, posted.notes) == (
        category.id,
        merchant.id,
        "March bill",
    )
    assert posted.transfer_status == "suggested"
    assert posted.paired_transaction_id == _txn(db, "in").id
    assert (result["added"], result["modified"], result["removed"]) == (0, 1, 0)


def test_a_confirmed_card_payment_stays_out_of_spending(
    client: TestClient, db: OrmSession, auth: Auth, fake_plaid: FakePlaid
) -> None:
    _confirm(client, auth, _txn(db, "out"))
    assert _spending(client, auth) == 0
    fake_plaid.pages["checking"] = _posted()

    sync_all_banks_transactions(db)

    assert _txn(db, "out-posted").transfer_status == "confirmed"
    assert _spending(client, auth) == 0


def test_posting_survives_the_removal_arriving_on_an_earlier_page(
    client: TestClient, db: OrmSession, auth: Auth, fake_plaid: FakePlaid
) -> None:
    _confirm(client, auth, _txn(db, "out"))
    [posted] = _posted()
    posted.removed = []
    fake_plaid.pages["checking"] = [txn_page(removed=["out"]), posted]

    sync_all_banks_transactions(db)

    assert _txn(db, "out-posted").transfer_status == "confirmed"


def test_a_removed_transaction_frees_the_other_side(
    client: TestClient, db: OrmSession, auth: Auth, fake_plaid: FakePlaid
) -> None:
    _confirm(client, auth, _txn(db, "out"))
    fake_plaid.pages["checking"] = [txn_page(removed=["out"])]

    sync_all_banks_transactions(db)

    other = _txn(db, "in")
    assert (other.transfer_status, other.paired_transaction_id) == ("none", None)
    assert (other.is_transfer, other.category_id) == (False, None)


def test_a_replacement_plaid_did_not_link_is_suggested_again(
    db: OrmSession, auth: Auth, fake_plaid: FakePlaid
) -> None:
    fake_plaid.pages["checking"] = [
        txn_page(added=[plaid_txn("checking", "unlinked", 500)], removed=["out"])
    ]

    sync_all_banks_transactions(db)

    assert _txn(db, "unlinked").transfer_status == "suggested"
    assert _txn(db, "in").paired_transaction_id == _txn(db, "unlinked").id


@pytest.mark.parametrize("posts", [True, False])
def test_a_new_amount_undoes_a_pairing_that_no_longer_matches(
    client: TestClient, db: OrmSession, auth: Auth, fake_plaid: FakePlaid, posts: bool
) -> None:
    _confirm(client, auth, _txn(db, "out"))
    fake_plaid.pages["checking"] = (
        _posted(amount=520)
        if posts
        else [txn_page(modified=[plaid_txn("checking", "out", 520, pending=True)])]
    )

    sync_all_banks_transactions(db)

    for txn in (_txn(db, "out-posted" if posts else "out"), _txn(db, "in")):
        assert (txn.transfer_status, txn.paired_transaction_id) == ("none", None)
        assert txn.is_transfer is False
    assert _spending(client, auth) == 520


@pytest.mark.parametrize("confirmed", [True, False])
def test_pairs_already_broken_by_posting_are_repaired_on_the_next_sync(
    client: TestClient, db: OrmSession, auth: Auth, confirmed: bool
) -> None:
    """Rebuilds what the old sync left behind: the pending side deleted, its posted version
    added as an unrelated transaction, and the other side still marked as a transfer."""
    out = _txn(db, "out")
    if confirmed:
        _confirm(client, auth, out)
    user_id, account_id = out.user_id, out.account_id
    db.delete(out)
    db.commit()
    db.add(
        Transaction(
            user_id=user_id,
            account_id=account_id,
            amount=Decimal(-500),
            description="posted",
            date=date(2026, 3, 5),
            plaid_transaction_id="out-posted",
        )
    )
    db.commit()

    sync_all_banks_transactions(db)

    posted, other = _txn(db, "out-posted"), _txn(db, "in")
    assert (posted.transfer_status, other.transfer_status) == ("suggested", "suggested")
    assert posted.paired_transaction_id == other.id
    _confirm(client, auth, other)
    assert _spending(client, auth) == 0


@pytest.mark.parametrize(("confirmed", "status"), [(True, "confirmed"), (False, "none")])
def test_a_broken_pair_without_a_new_match(
    client: TestClient, db: OrmSession, auth: Auth, confirmed: bool, status: str
) -> None:
    """A suggestion is withdrawn; a transfer the user confirmed stays one."""
    out = _txn(db, "out")
    if confirmed:
        _confirm(client, auth, out)
    db.delete(out)
    db.commit()

    sync_all_banks_transactions(db)

    other = _txn(db, "in")
    assert (other.transfer_status, other.is_transfer) == (status, confirmed)


def test_an_undone_transfer_stays_undone_through_posting(
    client: TestClient, db: OrmSession, auth: Auth, fake_plaid: FakePlaid
) -> None:
    _confirm(client, auth, _txn(db, "out"))
    assert _spending(client, auth) == 0
    response = client.patch(
        f"/api/v1/transactions/{_txn(db, 'in').id}",
        headers=auth,
        json={"transfer_status": "rejected"},
    )
    assert response.status_code == 200
    fake_plaid.pages["checking"] = _posted()

    sync_all_banks_transactions(db)

    for side in (_txn(db, "out-posted"), _txn(db, "in")):
        assert (side.transfer_status, side.is_transfer) == ("rejected", False)
        assert side.paired_transaction_id is None
    assert _spending(client, auth) == 500
