import uuid
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy.orm import Session as DbSession

from app.auth.models import User


def _register(client: TestClient, email: str, username: str | None = None) -> Response:
    resp: Response = client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "username": username,
            "password": "correct-password",
            "name": "Tester",
        },
    )
    return resp


def _login(client: TestClient, identifier: str, password: str = "correct-password") -> Response:
    resp: Response = client.post(
        "/api/v1/auth/login", json={"identifier": identifier, "password": password}
    )
    return resp


@pytest.mark.parametrize(
    "identifier", ["sam", "Sam", " SAM ", "sam@example.com", "sam@EXAMPLE.com", " sam@example.com "]
)
def test_login_accepts_username_in_any_case_or_email(client: TestClient, identifier: str) -> None:
    registered = _register(client, "sam@example.com", "Sam")
    assert registered.json()["data"]["username"] == "sam"

    resp = _login(client, identifier)
    assert resp.status_code == 200
    assert resp.json()["data"]["user"]["id"] == registered.json()["data"]["id"]


def test_user_without_username_logs_in_by_email(client: TestClient) -> None:
    registered = _register(client, "plain@example.com")
    assert registered.status_code == 201
    assert registered.json()["data"]["username"] is None
    assert _login(client, "plain@example.com").status_code == 200


def test_login_by_username_through_refresh_and_logout(client: TestClient) -> None:
    _register(client, "flow@example.com", "flow")
    assert _login(client, "flow").status_code == 200
    first_cookie = client.cookies["refresh_token"]

    refreshed = client.post("/api/v1/auth/refresh")
    assert refreshed.status_code == 200
    assert client.cookies["refresh_token"] != first_cookie
    headers = {"Authorization": f"Bearer {refreshed.json()['data']['access_token']}"}
    assert client.get("/api/v1/auth/me", headers=headers).json()["data"]["username"] == "flow"

    last_cookie = client.cookies["refresh_token"]
    assert client.post("/api/v1/auth/logout", headers=headers).status_code == 200
    client.cookies.set("refresh_token", last_cookie)
    assert client.post("/api/v1/auth/refresh").status_code == 401


def test_failed_logins_look_the_same_whatever_was_wrong(client: TestClient) -> None:
    _register(client, "known@example.com", "known")
    failures = [
        _login(client, "known@example.com", "wrong"),
        _login(client, "known", "wrong"),
        _login(client, "unknown@example.com"),
        _login(client, "unknown"),
        # Malformed input is just another unknown user.
        _login(client, "not an email@"),
        _login(client, "no"),
        _login(client, "nul\x00byte"),
        _login(client, ""),
    ]
    assert {resp.status_code for resp in failures} == {401}
    assert {resp.text for resp in failures} == {
        '{"error":{"code":"invalid_credentials",'
        '"message":"Incorrect email, username or password."}}'
    }


@pytest.mark.parametrize("username", ["abc", "a" * 30, "a.b_c-d", "007"])
def test_valid_usernames_are_accepted(client: TestClient, username: str) -> None:
    assert _register(client, "valid@example.com", username).status_code == 201


@pytest.mark.parametrize(
    "username",
    [
        "ab",
        "a" * 31,
        "sam@example.com",
        "has space",
        ".dot",
        "_under",
        "-dash",
        "zoë",
        "sam\n!",
        "",
    ],
)
def test_invalid_usernames_are_refused(client: TestClient, username: str) -> None:
    assert _register(client, "invalid@example.com", username).status_code == 422


def test_register_refuses_a_taken_username_in_any_case(client: TestClient) -> None:
    assert _register(client, "first@example.com", "taken").status_code == 201
    second = _register(client, "second@example.com", "TAKEN")
    assert second.status_code == 409
    assert second.json()["error"]["code"] == "username_taken"
    # The refused registration left nothing behind.
    assert _register(client, "second@example.com", "free").status_code == 201


def test_patch_me_changes_only_the_callers_username(
    client: TestClient,
    register_and_login: Callable[[str], tuple[str, uuid.UUID]],
    db: DbSession,
) -> None:
    _, other_id = register_and_login("other@example.com")
    token, _ = register_and_login("caller@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    # A user_id in the body is ignored: the target is always the token's own user.
    resp = client.patch(
        "/api/v1/auth/me", json={"username": "Caller", "user_id": str(other_id)}, headers=headers
    )
    assert resp.status_code == 200
    assert resp.json()["data"]["username"] == "caller"
    other = db.get(User, other_id)
    assert other is not None
    assert other.username is None

    # Changing it frees the old name, and updating something else leaves it alone.
    client.patch("/api/v1/auth/me", json={"username": "renamed"}, headers=headers)
    client.patch("/api/v1/auth/me", json={"name": "New Name"}, headers=headers)
    assert _login(client, "renamed").status_code == 200
    assert _login(client, "caller").status_code == 401


def test_patch_me_refuses_a_taken_username_but_allows_keeping_your_own(
    client: TestClient, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    _register(client, "holder@example.com", "taken")
    token, _ = register_and_login("wants@example.com")
    headers = {"Authorization": f"Bearer {token}"}

    refused = client.patch("/api/v1/auth/me", json={"username": "Taken"}, headers=headers)
    assert refused.status_code == 409
    assert refused.json()["error"]["code"] == "username_taken"

    for _ in range(2):
        kept = client.patch("/api/v1/auth/me", json={"username": "mine"}, headers=headers)
        assert kept.status_code == 200


def test_patch_me_username_requires_auth(client: TestClient) -> None:
    assert client.patch("/api/v1/auth/me", json={"username": "nobody"}).status_code == 401
