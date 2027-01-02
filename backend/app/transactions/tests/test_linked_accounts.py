"""A Plaid-linked account's transactions come only from the bank: none can be added or deleted by
hand, while everything the user decides about them stays editable."""

import uuid
from collections.abc import Callable
from datetime import date
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.transactions.models import Transaction

Auth = dict[str, str]


@pytest.fixture
def owner(register_and_login: Callable[[str], tuple[str, uuid.UUID]]) -> tuple[Auth, uuid.UUID]:
    token, user_id = register_and_login("linked-owner@example.com")
    return {"Authorization": f"Bearer {token}"}, user_id


def _linked_transaction(
    db: OrmSession, user_id: uuid.UUID, amount: str = "-20.00", *, unlinked: bool = False
) -> Transaction:
    """A synced transaction on a new linked account, or on one whose bank was unlinked since."""
    account = Account(
        user_id=user_id,
        name="Linked",
        account_type="checking",
        balance=0,
        detail={},
        is_plaid_linked=True,
        is_active=not unlinked,
    )
    db.add(account)
    db.flush()
    txn = Transaction(
        user_id=user_id,
        account_id=account.id,
        amount=Decimal(amount),
        description="From the bank",
        date=date(2026, 3, 4),
        plaid_transaction_id=f"plaid-{uuid.uuid4()}",
    )
    db.add(txn)
    db.commit()
    return txn


def _add(client: TestClient, auth: Auth, account_id: uuid.UUID) -> tuple[int, str]:
    resp = client.post(
        "/api/v1/transactions",
        json={
            "account_id": str(account_id),
            "amount": "-1.00",
            "description": "By hand",
            "date": "2026-03-04",
        },
        headers=auth,
    )
    return resp.status_code, resp.json()["error"]["code"]


def _delete(client: TestClient, auth: Auth, txn_id: uuid.UUID) -> tuple[int, str]:
    resp = client.delete(f"/api/v1/transactions/{txn_id}", headers=auth)
    return resp.status_code, resp.json()["error"]["code"]


@pytest.mark.parametrize("unlinked", [False, True])
def test_adding_and_deleting_by_hand_is_refused_and_changes_nothing(
    client: TestClient, db: OrmSession, owner: tuple[Auth, uuid.UUID], unlinked: bool
) -> None:
    auth, user_id = owner
    txn = _linked_transaction(db, user_id, unlinked=unlinked)

    assert _add(client, auth, txn.account_id) == (403, "plaid_linked_account")
    assert _delete(client, auth, txn.id) == (403, "plaid_linked_account")

    assert list(db.scalars(select(Transaction.id))) == [txn.id]


def test_a_refused_delete_leaves_a_transfer_paired(
    client: TestClient, db: OrmSession, owner: tuple[Auth, uuid.UUID]
) -> None:
    auth, user_id = owner
    txn = _linked_transaction(db, user_id)
    other = _linked_transaction(db, user_id, "20.00")
    txn.paired_transaction_id, other.paired_transaction_id = other.id, txn.id
    txn.transfer_status = other.transfer_status = "suggested"
    db.commit()

    assert _delete(client, auth, txn.id) == (403, "plaid_linked_account")

    for side in (txn, other):
        db.refresh(side)
        assert side.transfer_status == "suggested"


def test_another_user_gets_404_rather_than_learning_the_account_is_linked(
    client: TestClient,
    db: OrmSession,
    owner: tuple[Auth, uuid.UUID],
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
) -> None:
    txn = _linked_transaction(db, owner[1])
    token, _user_id = register_and_login("linked-intruder@example.com")
    intruder = {"Authorization": f"Bearer {token}"}

    assert _add(client, intruder, txn.account_id) == (404, "not_found")
    assert _delete(client, intruder, txn.id) == (404, "not_found")


def test_category_notes_and_transfer_status_stay_editable(
    client: TestClient, db: OrmSession, owner: tuple[Auth, uuid.UUID]
) -> None:
    auth, user_id = owner
    txn = _linked_transaction(db, user_id)
    other = _linked_transaction(db, user_id, "20.00")
    txn.paired_transaction_id, other.paired_transaction_id = other.id, txn.id
    txn.transfer_status = other.transfer_status = "suggested"
    db.commit()
    category = client.get("/api/v1/categories", headers=auth).json()["data"][0]["id"]

    url = f"/api/v1/transactions/{txn.id}"
    for change in (
        {"category_id": category, "notes": "Shared"},
        {"transfer_status": "confirmed"},
        {"transfer_status": "rejected"},
    ):
        resp = client.patch(url, json=change, headers=auth)
        assert resp.status_code == 200
        for field, value in change.items():
            assert resp.json()["data"][field] == value
