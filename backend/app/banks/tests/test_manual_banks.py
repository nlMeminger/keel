"""A manual bank (API_SPEC.md §3) has no PlaidItem — these cover its own creation/listing,
and that every Plaid-specific action rejects it cleanly instead of crashing."""

import uuid
from collections.abc import Callable

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.auth.models import User
from app.banks.models import Bank, PlaidAPICall, PlaidItem
from app.banks.service import unlink_bank


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_create_manual_bank(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("manual-bank@example.com")
    resp = client.post(
        "/api/v1/banks", json={"name": "Local Credit Union"}, headers=_auth_headers(token)
    )
    assert resp.status_code == 201
    data = resp.json()["data"]
    assert data["name"] == "Local Credit Union"
    assert data["is_plaid_linked"] is False
    assert data["institution_id"] is None
    assert data["institution_name"] is None
    assert data["account_count"] == 0


def test_create_manual_bank_requires_auth(client: TestClient) -> None:
    assert client.post("/api/v1/banks", json={"name": "Anything"}).status_code == 401


def test_list_banks_includes_manual_and_plaid_linked(
    client: TestClient,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
    db: OrmSession,
) -> None:
    token, user_id = register_and_login("mixed-banks@example.com")
    client.post("/api/v1/banks", json={"name": "Manual Bank"}, headers=_auth_headers(token))
    item = PlaidItem(
        access_token="irrelevant",
        item_id=f"item-{uuid.uuid4()}",
        institution_id="ins_1",
        institution_name="Sandbox Bank",
    )
    db.add(item)
    db.flush()
    db.add(Bank(owner_id=user_id, plaid_item_id=item.id))
    db.commit()

    resp = client.get("/api/v1/banks", headers=_auth_headers(token))
    names = {row["name"] or row["institution_name"] for row in resp.json()["data"]}
    assert names == {"Manual Bank", "Sandbox Bank"}


def test_sync_manual_bank_rejected(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("sync-manual@example.com")
    bank_id = client.post(
        "/api/v1/banks", json={"name": "Manual Bank"}, headers=_auth_headers(token)
    ).json()["data"]["id"]

    resp = client.post(f"/api/v1/banks/{bank_id}/sync", headers=_auth_headers(token))
    assert resp.status_code == 400
    assert resp.json()["error"]["code"] == "not_plaid_linked"


def test_a_second_users_token_cannot_see_or_create_against_another_users_manual_bank(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    owner_token, _owner_id = register_and_login("manual-owner@example.com")
    bank_id = client.post(
        "/api/v1/banks", json={"name": "Manual Bank"}, headers=_auth_headers(owner_token)
    ).json()["data"]["id"]

    intruder_token, _intruder_id = register_and_login("manual-intruder@example.com")
    intruder_headers = _auth_headers(intruder_token)
    assert client.get(f"/api/v1/banks/{bank_id}", headers=intruder_headers).status_code == 404
    assert client.delete(f"/api/v1/banks/{bank_id}", headers=intruder_headers).status_code == 404


def _make_user(db: OrmSession, email: str) -> User:
    user = User(email=email, password_hash="hashed", name="Tester")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def test_unlinking_a_manual_bank_never_calls_plaid(db: OrmSession) -> None:
    user = _make_user(db, "unlink-manual@example.com")
    bank = Bank(owner_id=user.id, name="Manual Bank")
    db.add(bank)
    db.commit()
    bank_id = bank.id

    unlink_bank(db, user, bank_id)

    assert db.get(Bank, bank_id) is None
    assert db.scalars(select(PlaidAPICall)).all() == []
