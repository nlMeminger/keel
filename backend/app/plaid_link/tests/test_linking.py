"""What happens after Plaid hands over a new bank: once it is saved linking succeeds, and its
transactions are imported without another click."""

import time
import uuid
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.auth.models import User
from app.banks import service as banks_service
from app.banks.models import Bank
from app.holdings.models import Holding
from app.jobs.models import Job
from app.plaid_link import service as link_service
from app.sync import service as sync_service
from app.sync.tasks import full_bank_sync_task
from app.sync.tests.conftest import plaid_error, plaid_txn, txn_page
from app.sync.tests.test_relink import FakePlaid as FakeBank
from app.transactions.models import Transaction

Auth = dict[str, str]


class FakePlaid(FakeBank):
    """The same bank, with the calls that link it."""

    def __init__(self) -> None:
        super().__init__()
        self.accounts_error: Exception | None = None

    def accounts_get(self, request: object) -> SimpleNamespace:
        if self.accounts_error is not None:
            raise self.accounts_error
        return super().accounts_get(request)

    def item_public_token_exchange(self, _request: object) -> SimpleNamespace:
        return SimpleNamespace(access_token="access", item_id=f"item-{uuid.uuid4()}")

    def item_get(self, _request: object) -> SimpleNamespace:
        return SimpleNamespace(item=SimpleNamespace(institution_id="ins_1"))

    def institutions_get_by_id(self, _request: object) -> SimpleNamespace:
        return SimpleNamespace(institution=SimpleNamespace(name="Chase"))


@pytest.fixture
def plaid(monkeypatch: pytest.MonkeyPatch) -> FakePlaid:
    fake = FakePlaid()
    for service in (banks_service, link_service, sync_service):
        monkeypatch.setattr(service, "get_plaid_client", lambda: fake)
    return fake


@pytest.fixture
def waits(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """The waits the import asked for, without waiting."""
    asked: list[float] = []
    monkeypatch.setattr(time, "sleep", asked.append)
    return asked


@pytest.fixture
def login(register_and_login: Callable[[str], tuple[str, uuid.UUID]]) -> tuple[Auth, uuid.UUID]:
    token, user_id = register_and_login("linking@example.com")
    return {"Authorization": f"Bearer {token}"}, user_id


def _exchange(client: TestClient, auth: Auth) -> dict[str, Any]:
    response = client.post(
        "/api/v1/plaid/exchange-token", headers=auth, json={"public_token": "public"}
    )
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()["data"]
    return data


def _job(client: TestClient, auth: Auth, job_id: str | None) -> dict[str, str]:
    data: dict[str, str] = client.get(f"/api/v1/sync/jobs/{job_id}", headers=auth).json()["data"]
    return data


def _count(db: OrmSession, model: type) -> int:
    return db.scalar(select(func.count()).select_from(model)) or 0


def test_linking_imports_transactions(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,
    waits: list[float],
    login: tuple[Auth, uuid.UUID],
) -> None:
    plaid.pages = [txn_page(added=[plaid_txn("checking1", "coffee", 4)])]
    linked = _exchange(client, login[0])
    assert _job(client, login[0], linked["sync_job_id"])["status"] == "succeeded"
    assert _count(db, Transaction) == 1
    assert waits == []


def test_the_import_waits_for_plaid_to_collect_the_history(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,
    waits: list[float],
    login: tuple[Auth, uuid.UUID],
) -> None:
    plaid.pages = [
        txn_page(status="NOT_READY"),
        txn_page(added=[plaid_txn("checking1", "new", 4)], status="INITIAL_UPDATE_COMPLETE"),
        txn_page(added=[plaid_txn("checking1", "old", 5)]),
    ]
    linked = _exchange(client, login[0])
    job = db.get(Job, uuid.UUID(linked["sync_job_id"]))
    assert job is not None and job.result is not None
    assert job.result["added"] == 2
    assert _count(db, Transaction) == 2
    assert waits == [5, 10]


def test_the_import_stops_waiting_eventually(
    client: TestClient, plaid: FakePlaid, waits: list[float], login: tuple[Auth, uuid.UUID]
) -> None:
    plaid.pages = [txn_page(status="NOT_READY") for _ in range(20)]
    linked = _exchange(client, login[0])
    assert _job(client, login[0], linked["sync_job_id"])["status"] == "succeeded"
    assert waits == list(sync_service.HISTORY_WAITS)


def test_an_investment_error_neither_fails_linking_nor_stops_transactions(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    plaid.holdings_error = plaid_error("PRODUCTS_NOT_SUPPORTED")
    plaid.pages = [txn_page(added=[plaid_txn("checking1", "coffee", 4)])]
    linked = _exchange(client, login[0])
    assert linked["institution_name"] == "Chase"
    assert _count(db, Transaction) == 1
    [job] = db.scalars(select(Job))
    assert job.status == "failed"
    assert job.error is not None and "holdings could not be updated" in job.error


def test_linking_succeeds_when_the_accounts_fail_and_the_job_fills_them_in(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,
    login: tuple[Auth, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    plaid.accounts_error = ConnectionError("no route")
    start = link_service.start_first_sync

    def _plaid_is_back(db: OrmSession, user: User, bank: Bank) -> uuid.UUID | None:
        plaid.accounts_error = None
        return start(db, user, bank)

    monkeypatch.setattr(link_service, "start_first_sync", _plaid_is_back)
    linked = _exchange(client, login[0])
    assert linked["account_count"] == 0
    assert _job(client, login[0], linked["sync_job_id"])["status"] == "succeeded"
    assert (_count(db, Bank), _count(db, Account), _count(db, Holding)) == (1, 2, 1)


def test_linking_succeeds_when_the_job_cannot_start(
    client: TestClient,
    db: OrmSession,
    plaid: FakePlaid,
    login: tuple[Auth, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def _no_broker(*_args: object) -> None:
        raise ConnectionError("no broker")

    monkeypatch.setattr(full_bank_sync_task, "delay", _no_broker)
    assert _exchange(client, login[0])["sync_job_id"] is None
    assert _count(db, Bank) == 1


def test_a_relinked_bank_waits_for_the_users_answer(
    client: TestClient, db: OrmSession, plaid: FakePlaid, login: tuple[Auth, uuid.UUID]
) -> None:
    auth = login[0]
    first = _exchange(client, auth)
    client.delete(f"/api/v1/banks/{first['id']}", headers=auth)
    plaid.relink()
    jobs = _count(db, Job)
    again = _exchange(client, auth)
    assert (again["needs_account_match"], again["sync_job_id"]) == (True, None)
    assert _count(db, Job) == jobs
