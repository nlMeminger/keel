import uuid
from collections.abc import Callable
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session as DbSession

from app.accounts.models import Account


def _auth_headers(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_create_and_get_checking_account(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("checker@example.com")
    create_resp = client.post(
        "/api/v1/accounts",
        json={
            "name": "Everyday checking",
            "account_type": "checking",
            "balance": "1500.00",
            "detail": {"overdraft_limit": 100},
        },
        headers=_auth_headers(token),
    )
    assert create_resp.status_code == 201
    account = create_resp.json()["data"]
    assert account["account_type"] == "checking"
    assert account["detail"] == {"overdraft_limit": 100.0}
    assert account["is_active"] is True
    assert account["is_plaid_linked"] is False

    get_resp = client.get(f"/api/v1/accounts/{account['id']}", headers=_auth_headers(token))
    assert get_resp.status_code == 200
    assert get_resp.json()["data"]["name"] == "Everyday checking"


def test_create_mortgage_account_with_type_specific_detail(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("mortgagor@example.com")
    resp = client.post(
        "/api/v1/accounts",
        json={
            "name": "Home loan",
            "account_type": "mortgage",
            "balance": "250000.00",
            "detail": {"principal": 260000, "interest_rate": 5.5, "term_months": 360},
        },
        headers=_auth_headers(token),
    )
    assert resp.status_code == 201
    detail = resp.json()["data"]["detail"]
    assert detail["principal"] == 260000.0
    assert detail["term_months"] == 360


def test_detail_mismatched_with_account_type_rejected_before_db(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("badtype@example.com")
    # credit_limit is required for credit_card; omitting it must 422, not 500/201.
    resp = client.post(
        "/api/v1/accounts",
        json={
            "name": "Broken card",
            "account_type": "credit_card",
            "balance": "0",
            "detail": {"apr": 19.99},
        },
        headers=_auth_headers(token),
    )
    assert resp.status_code == 422

    list_resp = client.get("/api/v1/accounts", headers=_auth_headers(token))
    assert list_resp.json()["data"] == []


def test_update_account_name_and_balance(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("updater@example.com")
    create_resp = client.post(
        "/api/v1/accounts",
        json={"name": "Savings", "account_type": "savings", "balance": "100.00"},
        headers=_auth_headers(token),
    )
    account_id = create_resp.json()["data"]["id"]

    patch_resp = client.patch(
        f"/api/v1/accounts/{account_id}",
        json={"name": "Rainy day fund", "balance": "500.00"},
        headers=_auth_headers(token),
    )
    assert patch_resp.status_code == 200
    data = patch_resp.json()["data"]
    assert data["name"] == "Rainy day fund"
    assert data["balance"] == "500.00"


def test_update_account_type_without_matching_detail_rejected(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("switcher@example.com")
    create_resp = client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "0"},
        headers=_auth_headers(token),
    )
    account_id = create_resp.json()["data"]["id"]

    # Switching to credit_card without supplying the now-required credit_limit must fail.
    patch_resp = client.patch(
        f"/api/v1/accounts/{account_id}",
        json={"account_type": "credit_card"},
        headers=_auth_headers(token),
    )
    assert patch_resp.status_code == 422


def test_delete_account_deactivates_rather_than_hard_deletes(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("deactivator@example.com")
    create_resp = client.post(
        "/api/v1/accounts",
        json={"name": "Old account", "account_type": "checking", "balance": "0"},
        headers=_auth_headers(token),
    )
    account_id = create_resp.json()["data"]["id"]

    delete_resp = client.delete(f"/api/v1/accounts/{account_id}", headers=_auth_headers(token))
    assert delete_resp.status_code == 204

    # Still fetchable by id (soft-deactivated, not hard-deleted) ...
    get_resp = client.get(f"/api/v1/accounts/{account_id}", headers=_auth_headers(token))
    assert get_resp.status_code == 200
    assert get_resp.json()["data"]["is_active"] is False

    # ... but excluded from the default (active-only) list.
    list_resp = client.get("/api/v1/accounts", headers=_auth_headers(token))
    assert list_resp.json()["data"] == []

    inactive_list_resp = client.get(
        "/api/v1/accounts", params={"active": "false"}, headers=_auth_headers(token)
    )
    assert len(inactive_list_resp.json()["data"]) == 1


def test_list_filters_by_type(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("filterer@example.com")
    client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "0"},
        headers=_auth_headers(token),
    )
    client.post(
        "/api/v1/accounts",
        json={"name": "Savings", "account_type": "savings", "balance": "0"},
        headers=_auth_headers(token),
    )

    resp = client.get("/api/v1/accounts", params={"type": "savings"}, headers=_auth_headers(token))
    data = resp.json()["data"]
    assert len(data) == 1
    assert data[0]["account_type"] == "savings"


def test_accounts_require_auth(client: TestClient) -> None:
    assert client.get("/api/v1/accounts").status_code == 401
    assert client.post("/api/v1/accounts", json={}).status_code == 401


def test_nonexistent_account_returns_404(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("nobody2@example.com")
    resp = client.get(f"/api/v1/accounts/{uuid.uuid4()}", headers=_auth_headers(token))
    assert resp.status_code == 404


def test_a_second_users_token_cannot_see_or_modify_the_first_users_account(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    owner_token, _owner_id = register_and_login("account-owner@example.com")
    create_resp = client.post(
        "/api/v1/accounts",
        json={"name": "Private", "account_type": "checking", "balance": "0"},
        headers=_auth_headers(owner_token),
    )
    account_id = create_resp.json()["data"]["id"]

    intruder_token, _intruder_id = register_and_login("account-intruder@example.com")
    intruder_headers = _auth_headers(intruder_token)

    assert client.get(f"/api/v1/accounts/{account_id}", headers=intruder_headers).status_code == 404
    assert (
        client.patch(
            f"/api/v1/accounts/{account_id}", json={"name": "Stolen"}, headers=intruder_headers
        ).status_code
        == 404
    )
    assert (
        client.delete(f"/api/v1/accounts/{account_id}", headers=intruder_headers).status_code == 404
    )


def test_reactivating_puts_a_deactivated_account_back(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]], db: DbSession
) -> None:
    token, _user_id = register_and_login("reactivator@example.com")
    headers = _auth_headers(token)
    account_id = client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "100"},
        headers=headers,
    ).json()["data"]["id"]
    client.delete(f"/api/v1/accounts/{account_id}", headers=headers)

    # The second call finds it active already, and changes nothing.
    for _ in range(2):
        resp = client.post(f"/api/v1/accounts/{account_id}/reactivate", headers=headers)
        assert resp.status_code == 200
        assert resp.json()["data"]["is_active"] is True

    account = db.get(Account, uuid.UUID(account_id))
    assert account is not None
    assert account.inactive_since is None
    listed = client.get("/api/v1/accounts", headers=headers).json()["data"]
    assert [row["id"] for row in listed] == [account_id]


def test_only_the_owner_can_reactivate_an_account(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    owner_token, _owner_id = register_and_login("reactivate-owner@example.com")
    owner_headers = _auth_headers(owner_token)
    account_id = client.post(
        "/api/v1/accounts",
        json={"name": "Private", "account_type": "checking", "balance": "0"},
        headers=owner_headers,
    ).json()["data"]["id"]
    client.delete(f"/api/v1/accounts/{account_id}", headers=owner_headers)
    url = f"/api/v1/accounts/{account_id}/reactivate"

    intruder_token, _intruder_id = register_and_login("reactivate-intruder@example.com")
    assert client.post(url, headers=_auth_headers(intruder_token)).status_code == 404
    assert client.post(url).status_code == 401

    account = client.get(f"/api/v1/accounts/{account_id}", headers=owner_headers).json()["data"]
    assert account["is_active"] is False


def test_balance_history_reflects_every_balance_change(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("balance-history@example.com")
    account_id = client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "100.00"},
        headers=_auth_headers(token),
    ).json()["data"]["id"]

    client.patch(
        f"/api/v1/accounts/{account_id}", json={"balance": "150.00"}, headers=_auth_headers(token)
    )
    client.patch(
        f"/api/v1/accounts/{account_id}", json={"balance": "200.00"}, headers=_auth_headers(token)
    )

    resp = client.get(
        f"/api/v1/accounts/{account_id}/balance-history", headers=_auth_headers(token)
    )
    assert resp.status_code == 200
    rows = resp.json()["data"]
    # Two PATCHes wrote two entries; the initial balance at account-creation time never writes
    # one (4.9 only fires on a *change*) — order between same-day entries isn't guaranteed.
    assert {row["value"] for row in rows} == {"150.00", "200.00"}
    assert all(row["account_id"] == account_id for row in rows)


def test_balance_history_for_another_users_account_returns_404(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    owner_token, _owner_id = register_and_login("balance-history-owner@example.com")
    account_id = client.post(
        "/api/v1/accounts",
        json={"name": "Private", "account_type": "checking", "balance": "0"},
        headers=_auth_headers(owner_token),
    ).json()["data"]["id"]

    intruder_token, _intruder_id = register_and_login("balance-history-intruder@example.com")
    resp = client.get(
        f"/api/v1/accounts/{account_id}/balance-history", headers=_auth_headers(intruder_token)
    )
    assert resp.status_code == 404


def test_linked_accounts_balance_cannot_be_edited_but_its_name_can(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]], db: DbSession
) -> None:
    token, _user_id = register_and_login("linked-balance@example.com")
    headers = _auth_headers(token)
    account_id = client.post(
        "/api/v1/accounts",
        json={"name": "Checking", "account_type": "checking", "balance": "100.00"},
        headers=headers,
    ).json()["data"]["id"]
    db.execute(
        update(Account).where(Account.id == uuid.UUID(account_id)).values(is_plaid_linked=True)
    )
    db.commit()
    url = f"/api/v1/accounts/{account_id}"

    refused = client.patch(url, json={"name": "Renamed", "balance": "90.00"}, headers=headers)
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "plaid_linked_account"
    account = client.get(url, headers=headers).json()["data"]
    assert (account["name"], account["balance"]) == ("Checking", "100.00")

    renamed = client.patch(url, json={"name": "Renamed"}, headers=headers)
    assert renamed.status_code == 200
    assert renamed.json()["data"]["balance"] == "100.00"
    history = client.get(f"{url}/balance-history", headers=headers).json()["data"]
    assert history == []


def test_renaming_leaves_incomplete_or_extra_details_alone(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]], db: DbSession
) -> None:
    """A linked card whose bank reports no limit, and an imported account with fields the app
    has no schema for. Neither can be made through the API, so they are added directly."""
    token, user_id = register_and_login("rename-details@example.com")
    headers = _auth_headers(token)
    card, loan, imported = (
        Account(
            user_id=user_id,
            name="Old name",
            account_type=account_type,
            balance=Decimal("50.00"),
            detail=detail,
            is_plaid_linked=True,
        )
        for account_type, detail in (
            ("credit_card", {}),
            ("loan", {}),
            ("savings", {"mask": "0000", "interest_rate": 1.5}),
        )
    )
    db.add_all([card, loan, imported])
    db.commit()

    for account in (card, loan, imported):
        resp = client.patch(
            f"/api/v1/accounts/{account.id}",
            # Sending the type it already has isn't a change of type.
            json={"name": "New name", "account_type": account.account_type},
            headers=headers,
        )
        assert resp.status_code == 200
        assert resp.json()["data"]["name"] == "New name"
        assert resp.json()["data"]["detail"] == account.detail


def test_invalid_details_are_refused_with_a_readable_message(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    token, _user_id = register_and_login("bad-details@example.com")
    headers = _auth_headers(token)
    account_id = client.post(
        "/api/v1/accounts",
        json={
            "name": "Card",
            "account_type": "credit_card",
            "balance": "0",
            "detail": {"credit_limit": 1000},
        },
        headers=headers,
    ).json()["data"]["id"]
    url = f"/api/v1/accounts/{account_id}"

    resp = client.patch(url, json={"detail": {"apr": 20}}, headers=headers)
    assert resp.status_code == 422
    assert resp.json()["error"] == {
        "code": "invalid_account_detail",
        "message": "Credit limit: field required",
    }
    detail = client.get(url, headers=headers).json()["data"]["detail"]
    assert detail == {"credit_limit": 1000, "apr": None}
