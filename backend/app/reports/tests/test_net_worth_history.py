import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session as OrmSession

from app.metrics.models import Metric


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_month_granularity_matches_hand_computed_net_worth_across_two_months(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("net-worth-history@example.com")
    headers = _auth_headers(token)
    checking_id = client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "0"},
        headers=headers,
    ).json()["data"]["id"]
    credit_card_id = client.post(
        "/api/v1/accounts",
        json={
            "name": "Card",
            "account_type": "credit_card",
            "balance": "0",
            "detail": {"credit_limit": 1000},
        },
        headers=headers,
    ).json()["data"]["id"]
    car_id = client.post(
        "/api/v1/assets",
        json={"name": "Car", "asset_type": "vehicle", "current_value": "0"},
        headers=headers,
    ).json()["data"]["id"]

    def _backfill(metric_type: str, value: str, metric_date: str, **ref: str) -> None:
        resp = client.post(
            "/api/v1/metrics",
            json={"type": metric_type, "value": value, "date": metric_date, **ref},
            headers=headers,
        )
        assert resp.status_code == 201

    # January: checking 1000, card 200 owed, car worth 5000 -> net worth 1000 - 200 + 5000 = 5800
    _backfill("asset_value", "5000.00", "2026-01-10", asset_id=car_id)
    _backfill("account_balance", "1000.00", "2026-01-15", account_id=checking_id)
    _backfill("account_balance", "200.00", "2026-01-20", account_id=credit_card_id)
    # February: only checking moves to 1500 -> net worth 1500 - 200 + 5000 = 6300
    _backfill("account_balance", "1500.00", "2026-02-10", account_id=checking_id)

    resp = client.get(
        "/api/v1/reports/net-worth-history",
        params={"granularity": "month", "date_from": "2026-01-01", "date_to": "2026-02-28"},
        headers=headers,
    )
    assert resp.status_code == 200
    points = resp.json()["data"]
    assert [(p["date"], p["net_worth"]) for p in points] == [
        ("2026-01-31", "5800.00"),
        ("2026-02-28", "6300.00"),
    ]


def test_new_accounts_and_assets_count_from_the_day_they_are_added(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    """Without any later change to their values, and matching the Dashboard's net worth."""
    token, _user_id = register_and_login("net-worth-new@example.com")
    headers = _auth_headers(token)
    for path, body in (
        ("accounts", {"name": "Checking", "account_type": "checking", "balance": "500.00"}),
        (
            "accounts",
            {
                "name": "Card",
                "account_type": "credit_card",
                "balance": "200.00",
                "detail": {"credit_limit": 1000},
            },
        ),
        ("assets", {"name": "Car", "asset_type": "vehicle", "current_value": "9000.00"}),
    ):
        assert client.post(f"/api/v1/{path}", json=body, headers=headers).status_code == 201

    points = client.get("/api/v1/reports/net-worth-history", headers=headers).json()["data"]
    today = datetime.now(UTC).date().isoformat()
    assert points == [{"date": today, "net_worth": "9300.00"}]
    summary = client.get("/api/v1/dashboard/summary", headers=headers).json()["data"]
    assert summary["net_worth"] == "9300.00"


def test_history_starts_at_the_first_entry_however_early_the_range_starts(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("net-worth-first-entry@example.com")
    headers = _auth_headers(token)
    account_id = client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "0"},
        headers=headers,
    ).json()["data"]["id"]
    client.post(
        "/api/v1/metrics",
        json={
            "type": "account_balance",
            "value": "1000.00",
            "date": "2026-02-10",
            "account_id": account_id,
        },
        headers=headers,
    )

    def points(date_from: str, date_to: str) -> list[dict[str, str]]:
        resp = client.get(
            "/api/v1/reports/net-worth-history",
            params={"granularity": "month", "date_from": date_from, "date_to": date_to},
            headers=headers,
        )
        data = resp.json()["data"]
        assert isinstance(data, list)
        return data

    assert points("1970-01-01", "2026-03-31") == [
        {"date": "2026-02-28", "net_worth": "1000.00"},
        {"date": "2026-03-31", "net_worth": "1000.00"},
    ]
    # A range that ends before the first entry has no history at all.
    assert points("2026-01-01", "2026-01-31") == []


def test_net_worth_history_requires_auth(client: TestClient) -> None:
    assert client.get("/api/v1/reports/net-worth-history").status_code == 401


def test_the_later_created_of_two_same_day_entries_is_used(
    db: OrmSession,
    client: TestClient,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
) -> None:
    token, user_id = register_and_login("net-worth-same-day@example.com")
    account_id = client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "0"},
        headers=_auth_headers(token),
    ).json()["data"]["id"]
    # Inserted newest-first, so relying on insertion order would pick the wrong one.
    for hour, value in ((15, "900.00"), (9, "1000.00")):
        db.add(
            Metric(
                user_id=user_id,
                type="account_balance",
                value=Decimal(value),
                date=date(2026, 1, 10),
                account_id=uuid.UUID(account_id),
                created_at=datetime(2026, 1, 10, hour, tzinfo=UTC),
            )
        )
        db.commit()

    resp = client.get(
        "/api/v1/reports/net-worth-history",
        params={"date_from": "2026-01-10", "date_to": "2026-01-10"},
        headers=_auth_headers(token),
    )
    assert resp.json()["data"] == [{"date": "2026-01-10", "net_worth": "900.00"}]
