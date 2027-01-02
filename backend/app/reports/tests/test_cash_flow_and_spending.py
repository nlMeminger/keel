import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal

from fastapi.testclient import TestClient


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _create_account(client: TestClient, token: str, name: str = "Checking") -> str:
    resp = client.post(
        "/api/v1/accounts",
        json={"name": name, "account_type": "checking", "balance": "0"},
        headers=_auth_headers(token),
    )
    return str(resp.json()["data"]["id"])


def _create_txn(
    client: TestClient, token: str, account_id: str, amount: str, txn_date: str, **extra: object
) -> dict[str, object]:
    resp = client.post(
        "/api/v1/transactions",
        json={
            "account_id": account_id,
            "amount": amount,
            "description": "x",
            "date": txn_date,
            **extra,
        },
        headers=_auth_headers(token),
    )
    assert resp.status_code == 201
    data = resp.json()["data"]
    assert isinstance(data, dict)
    return data


def test_cash_flow_totals_match_hand_computation_and_exclude_confirmed_transfer(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("cash-flow@example.com")
    headers = _auth_headers(token)
    checking = _create_account(client, token, "Checking")
    savings = _create_account(client, token, "Savings")

    _create_txn(client, token, checking, "1000.00", "2026-03-01")  # paycheck
    _create_txn(client, token, checking, "-200.00", "2026-03-02")  # groceries
    # A same-amount, opposite-sign, adjacent-day pair -> auto-suggested as a transfer.
    out_txn = _create_txn(client, token, checking, "-300.00", "2026-03-04")
    in_txn = _create_txn(client, token, savings, "300.00", "2026-03-05")
    assert in_txn["transfer_status"] == "suggested"

    confirm_resp = client.patch(
        f"/api/v1/transactions/{out_txn['id']}",
        json={"transfer_status": "confirmed"},
        headers=headers,
    )
    assert confirm_resp.json()["data"]["is_transfer"] is True

    resp = client.get(
        "/api/v1/reports/cash-flow",
        params={"granularity": "month", "date_from": "2026-03-01", "date_to": "2026-03-31"},
        headers=headers,
    )
    assert resp.status_code == 200
    points = resp.json()["data"]
    assert len(points) == 1
    # Inflow: 1000 (the 300 transfer-in is excluded). Outflow: 200 (the 300 transfer-out
    # is excluded too), even though both sides still carry the "Transfer" category and
    # remain visible on the plain transaction list.
    assert points[0]["inflow"] == "1000.00"
    assert points[0]["outflow"] == "200.00"

    list_resp = client.get("/api/v1/transactions", headers=headers)
    listed_ids = {row["id"] for row in list_resp.json()["data"]}
    assert out_txn["id"] in listed_ids
    assert in_txn["id"] in listed_ids


def test_spending_by_category_totals_match_hand_computation_and_exclude_confirmed_transfer(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("spending-by-category@example.com")
    headers = _auth_headers(token)
    checking = _create_account(client, token, "Checking")
    savings = _create_account(client, token, "Savings")

    category_id = client.post(
        "/api/v1/categories", json={"primary_category": "Groceries"}, headers=headers
    ).json()["data"]["id"]

    _create_txn(client, token, checking, "-60.00", "2026-04-01", category_id=category_id)
    _create_txn(client, token, checking, "-15.00", "2026-04-02")  # uncategorized
    out_txn = _create_txn(client, token, checking, "-500.00", "2026-04-06")  # Monday
    _create_txn(client, token, savings, "500.00", "2026-04-07")  # Tuesday
    confirm_resp = client.patch(
        f"/api/v1/transactions/{out_txn['id']}",
        json={"transfer_status": "confirmed"},
        headers=headers,
    )
    assert confirm_resp.json()["data"]["is_transfer"] is True

    resp = client.get(
        "/api/v1/reports/spending-by-category",
        params={"date_from": "2026-04-01", "date_to": "2026-04-30"},
        headers=headers,
    )
    assert resp.status_code == 200
    rows = {row["category_id"]: row["total"] for row in resp.json()["data"]}
    assert rows[category_id] == "60.00"
    assert rows[None] == "15.00"
    assert len(rows) == 2


def test_reports_require_auth(client: TestClient) -> None:
    assert client.get("/api/v1/reports/cash-flow").status_code == 401
    assert client.get("/api/v1/reports/spending-by-category").status_code == 401


def test_transfer_category_is_left_out_of_every_total_without_a_confirmed_pair(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    """Whether chosen by hand or by a category rule, in reports and budgets alike. Uncategorized
    transactions and a custom category that happens to be called Transfer still count."""
    token, _user_id = register_and_login("transfer-category@example.com")
    headers = _auth_headers(token)
    account = _create_account(client, token)
    system_categories = client.get(
        "/api/v1/categories", params={"scope": "system", "page_size": 200}, headers=headers
    ).json()["data"]
    transfer_id = next(c["id"] for c in system_categories if c["primary_category"] == "Transfer")
    custom_id = client.post(
        "/api/v1/categories", json={"primary_category": "Transfer"}, headers=headers
    ).json()["data"]["id"]
    budget = {"amount_limit": "1000.00", "start_date": "2026-01-01"}
    client.post("/api/v1/budgets", json=budget, headers=headers)
    client.post("/api/v1/budgets", json={**budget, "category_id": transfer_id}, headers=headers)

    # Budgets only look at the current month, so everything is dated today.
    today = datetime.now(UTC).date().isoformat()
    by_hand = _create_txn(client, token, account, "-500.00", today, category_id=transfer_id)
    _create_txn(client, token, account, "700.00", today, category_id=transfer_id)
    _create_txn(client, token, account, "-80.00", today, description="To brokerage")
    client.post(
        "/api/v1/category-rules",
        json={"merchant_contains": "brokerage", "category_id": transfer_id},
        headers=headers,
    )
    client.post("/api/v1/category-rules/apply", headers=headers)
    _create_txn(client, token, account, "-20.00", today)
    _create_txn(client, token, account, "-5.00", today, category_id=custom_id)

    def totals() -> tuple[object, ...]:
        period = {"date_from": today, "date_to": today}
        flow = client.get("/api/v1/reports/cash-flow", params=period, headers=headers)
        spending = client.get(
            "/api/v1/reports/spending-by-category", params=period, headers=headers
        )
        budgets = client.get("/api/v1/budgets", headers=headers)
        return (
            [(Decimal(p["inflow"]), Decimal(p["outflow"])) for p in flow.json()["data"]],
            {row["category_id"]: row["total"] for row in spending.json()["data"]},
            [Decimal(row["spend_so_far"]) for row in budgets.json()["data"]],
        )

    assert totals() == ([(0, 25)], {None: "20.00", custom_id: "5.00"}, [25, 0])

    # Taking it out of the category puts it back.
    client.patch(
        f"/api/v1/transactions/{by_hand['id']}", json={"category_id": None}, headers=headers
    )
    assert totals() == ([(0, 525)], {None: "520.00", custom_id: "5.00"}, [525, 0])


def test_cash_flow_starts_at_the_first_transaction_however_early_the_range_starts(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("cash-flow-first@example.com")
    headers = _auth_headers(token)
    params = {"granularity": "month", "date_from": "1970-01-01", "date_to": "2026-04-30"}

    def periods() -> list[tuple[str, str, Decimal]]:
        resp = client.get("/api/v1/reports/cash-flow", params=params, headers=headers)
        return [
            (p["period_start"], p["period_end"], Decimal(p["inflow"])) for p in resp.json()["data"]
        ]

    # Another user's older transaction must not decide where this user's report starts.
    other_token, _other_id = register_and_login("cash-flow-other@example.com")
    _create_txn(client, other_token, _create_account(client, other_token), "9.00", "2020-01-01")
    assert periods() == []

    account = _create_account(client, token)
    _create_txn(client, token, account, "100.00", "2026-02-10")
    _create_txn(client, token, account, "50.00", "2026-04-01")
    assert periods() == [
        ("2026-02-10", "2026-02-28", Decimal("100")),
        ("2026-03-01", "2026-03-31", Decimal("0")),
        ("2026-04-01", "2026-04-30", Decimal("50")),
    ]
