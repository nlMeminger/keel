"""One bank failing must not stop the others, and must show on the bank itself (SPEC.md §5)."""

import uuid
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.auth.models import User
from app.banks.models import Bank
from app.banks.service import get_bank_with_item, set_bank_health
from app.core.errors import AppError
from app.jobs.models import Job
from app.notifications.models import Notification
from app.sync.service import (
    full_bank_sync,
    sync_all_banks_balances,
    sync_all_banks_transactions,
    sync_transactions_for_user,
)
from app.sync.tests.conftest import FakePlaid, link_bank, plaid_error

Register = Callable[[str], tuple[str, uuid.UUID]]
SCHEDULED_SYNCS = [sync_all_banks_transactions, sync_all_banks_balances]


def _user(db: OrmSession, user_id: uuid.UUID) -> User:
    user = db.get(User, user_id)
    assert user is not None
    return user


@pytest.mark.parametrize("sync_all", SCHEDULED_SYNCS)
@pytest.mark.parametrize(
    ("error", "code", "health"),
    [
        (plaid_error("ITEM_LOGIN_REQUIRED"), "item_login_required", "needs_reauth"),
        (plaid_error("ITEM_NOT_FOUND"), "item_not_found", "needs_relink"),
        (plaid_error("INSTITUTION_DOWN"), "plaid_error", "error"),
        # Not a Plaid answer, e.g. the network is down: says nothing about the bank itself.
        (ConnectionError("no route"), "internal_error", "healthy"),
    ],
)
def test_scheduled_sync_carries_on_after_a_failing_bank(
    db: OrmSession,
    register_and_login: Register,
    fake_plaid: FakePlaid,
    sync_all: Callable[[OrmSession], dict[str, object]],
    error: Exception,
    code: str,
    health: str,
) -> None:
    _token, user_id = register_and_login("failing-bank@example.com")
    banks = [link_bank(db, user_id, name) for name in ("first", "broken", "last")]
    fake_plaid.errors["broken"] = error

    result = sync_all(db)

    assert result["failed_banks"] == [{"bank_id": str(banks[1].id), "code": code}]
    assert [bank.last_synced_at is not None for bank in banks] == [True, False, True]
    assert [bank.health for bank in banks] == ["healthy", health, "healthy"]


def test_a_bank_needing_reauth_notifies_its_owner_once(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    _token, user_id = register_and_login("reauth-once@example.com")
    bank = link_bank(db, user_id, "broken")
    fake_plaid.errors["broken"] = plaid_error("ITEM_LOGIN_REQUIRED")
    sync_all_banks_balances(db)
    sync_all_banks_transactions(db)
    # Neither a different error nor a call that happens to work counts as logging in again.
    fake_plaid.errors["broken"] = plaid_error("INSTITUTION_DOWN")
    sync_all_banks_balances(db)
    del fake_plaid.errors["broken"]
    sync_all_banks_balances(db)
    fake_plaid.errors["broken"] = plaid_error("ITEM_LOGIN_REQUIRED")
    sync_all_banks_balances(db)

    [notification] = db.scalars(select(Notification))
    assert notification.user_id == user_id
    assert notification.type == "bank_needs_reauth"
    assert notification.related_id == bank.id
    assert "broken" in notification.title
    assert bank.health == "needs_reauth"

    # Once repaired, a later login failure is news again.
    set_bank_health(db, bank.id, "healthy")
    sync_all_banks_balances(db)
    assert len(db.scalars(select(Notification)).all()) == 2


def test_a_bank_whose_connection_is_gone_notifies_its_owner_once(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    _token, user_id = register_and_login("relink-once@example.com")
    bank = link_bank(db, user_id, "gone")
    for code in ("ITEM_NOT_FOUND", "ITEM_NOT_FOUND", "INSTITUTION_DOWN", "ITEM_NOT_FOUND"):
        fake_plaid.errors["gone"] = plaid_error(code)
        sync_all_banks_balances(db)
        assert bank.health == "needs_relink"

    [notification] = db.scalars(select(Notification))
    assert notification.type == "bank_needs_relink"
    assert notification.title == "gone needs to be linked again"


@pytest.mark.parametrize("code", ["INSTITUTION_DOWN", "ITEM_NOT_FOUND"])
def test_a_successful_sync_clears_an_error(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid, code: str
) -> None:
    _token, user_id = register_and_login("error-clears@example.com")
    bank = link_bank(db, user_id, "flaky")
    fake_plaid.errors["flaky"] = plaid_error(code)
    sync_all_banks_balances(db)
    assert bank.health != "healthy"

    del fake_plaid.errors["flaky"]
    sync_all_banks_balances(db)
    assert bank.health == "healthy"


@pytest.mark.parametrize("sync_all", SCHEDULED_SYNCS)
def test_one_users_call_limit_does_not_affect_other_users(
    db: OrmSession,
    register_and_login: Register,
    fake_plaid: FakePlaid,
    sync_all: Callable[[OrmSession], dict[str, object]],
) -> None:
    _token, limited_id = register_and_login("limited@example.com")
    _token, other_id = register_and_login("unlimited@example.com")
    limited_bank = link_bank(db, limited_id, "limited")
    other_bank = link_bank(db, other_id, "other")
    _user(db, limited_id).plaid_monthly_call_limit = 0
    db.commit()

    result = sync_all(db)

    assert result["failed_banks"] == [
        {"bank_id": str(limited_bank.id), "code": "plaid_call_limit_reached"}
    ]
    assert limited_bank.last_synced_at is None
    assert limited_bank.health == "healthy"
    assert other_bank.last_synced_at is not None


@pytest.mark.parametrize("path", ["/api/v1/sync/transactions", "/api/v1/sync/balances"])
def test_sync_all_works_for_a_user_with_a_manual_bank(
    client: TestClient,
    db: OrmSession,
    register_and_login: Register,
    fake_plaid: FakePlaid,
    path: str,
) -> None:
    token, user_id = register_and_login("mixed-banks@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    manual = Bank(owner_id=user_id, name="Manual Bank")
    db.add(manual)
    linked = link_bank(db, user_id, "linked")

    job_id = client.post(path, headers=headers).json()["data"]["job_id"]

    job = db.get(Job, uuid.UUID(job_id))
    assert job is not None
    assert job.status == "succeeded"
    db.refresh(linked)
    assert linked.last_synced_at is not None

    # Asking for the manual bank itself is refused up front.
    response = client.post(path, headers=headers, json={"bank_id": str(manual.id)})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "not_plaid_linked"


def test_syncing_one_bank_still_reports_its_failure(
    db: OrmSession, register_and_login: Register, fake_plaid: FakePlaid
) -> None:
    """The job behind "Sync now" has to fail, or the page would say all is well."""
    _token, user_id = register_and_login("one-bank-fails@example.com")
    user = _user(db, user_id)
    bank = link_bank(db, user_id, "broken")
    fake_plaid.errors["broken"] = plaid_error("ITEM_LOGIN_REQUIRED")

    with pytest.raises(AppError):
        sync_transactions_for_user(db, user, bank.id)
    assert bank.health == "needs_reauth"

    with pytest.raises(AppError):
        full_bank_sync(db, user, *get_bank_with_item(db, user, bank.id))
