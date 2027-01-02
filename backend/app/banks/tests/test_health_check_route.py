"""`POST /banks/{bank_id}/health-check`, which the app calls once the user has logged in to their
bank again."""

import uuid
from collections.abc import Callable
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session as OrmSession

from app.auth.models import User
from app.banks import service as banks_service
from app.banks.models import Bank
from app.banks.tests.conftest import link_bank
from app.sync.tests.conftest import plaid_error


@pytest.fixture
def item_error(monkeypatch: pytest.MonkeyPatch) -> dict[str, str | None]:
    """What Plaid says is wrong with the item; a test sets `code`."""
    state: dict[str, str | None] = {"code": None}

    def item_get(_request: object) -> SimpleNamespace:
        if state["code"] == "ITEM_NOT_FOUND":  # not a state of the item: the call itself fails
            raise plaid_error("ITEM_NOT_FOUND")
        error = SimpleNamespace(error_code=state["code"]) if state["code"] else None
        return SimpleNamespace(item=SimpleNamespace(error=error))

    monkeypatch.setattr(
        banks_service, "get_plaid_client", lambda: SimpleNamespace(item_get=item_get)
    )
    return state


def _bank_needing_login(db: OrmSession, user_id: uuid.UUID) -> Bank:
    _user, bank, _item = link_bank(db, user_id)
    bank.health = "needs_reauth"
    db.commit()
    return bank


@pytest.mark.parametrize(
    ("code", "health"),
    [
        (None, "healthy"),
        ("ITEM_LOGIN_REQUIRED", "needs_reauth"),
        ("ITEM_NOT_FOUND", "needs_relink"),
    ],
)
def test_health_follows_what_plaid_says(
    client: TestClient,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
    db: OrmSession,
    item_error: dict[str, str | None],
    code: str | None,
    health: str,
) -> None:
    token, user_id = register_and_login("reconnect@example.com")
    bank = _bank_needing_login(db, user_id)
    item_error["code"] = code

    response = client.post(
        f"/api/v1/banks/{bank.id}/health-check", headers={"Authorization": f"Bearer {token}"}
    )

    assert response.status_code == 200
    assert response.json()["data"]["health"] == health


def test_only_the_owner_with_plaid_access_can_check(
    client: TestClient,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
    db: OrmSession,
    item_error: dict[str, str | None],
) -> None:
    token, user_id = register_and_login("reconnect-owner@example.com")
    intruder_token, _ = register_and_login("reconnect-intruder@example.com")
    bank = _bank_needing_login(db, user_id)
    manual = Bank(owner_id=user_id, name="Credit union")
    user = db.get(User, user_id)
    assert user is not None
    user.plaid_enabled = False
    db.add(manual)
    db.commit()

    def check(bank_id: uuid.UUID, as_token: str) -> int:
        headers = {"Authorization": f"Bearer {as_token}"}
        response = client.post(f"/api/v1/banks/{bank_id}/health-check", headers=headers)
        return int(response.status_code)

    assert check(bank.id, intruder_token) == 404
    assert check(bank.id, token) == 403
    assert check(manual.id, token) == 400
    assert client.post(f"/api/v1/banks/{bank.id}/health-check").status_code == 401
    db.refresh(bank)
    assert bank.health == "needs_reauth"
