from fastapi.testclient import TestClient

from app.core import rate_limit


def test_sixth_login_attempt_in_window_is_rate_limited(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "ratelimited@example.com", "password": "correct-password", "name": "RL"},
    )
    payload = {"identifier": "ratelimited@example.com", "password": "wrong-password"}

    for _ in range(5):
        resp = client.post("/api/v1/auth/login", json=payload)
        assert resp.status_code == 401

    sixth = client.post("/api/v1/auth/login", json=payload)
    assert sixth.status_code == 429


def test_login_attempts_by_email_and_username_share_one_limit(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={
            "email": "shared@example.com",
            "username": "shared",
            "password": "correct-password",
            "name": "S",
        },
    )

    for identifier in ["shared@example.com", "shared", "SHARED", " shared ", "shared@EXAMPLE.com"]:
        resp = client.post(
            "/api/v1/auth/login", json={"identifier": identifier, "password": "wrong"}
        )
        assert resp.status_code == 401

    # Even the right password is refused once the shared allowance is used up.
    for identifier in ["shared@example.com", "shared"]:
        resp = client.post(
            "/api/v1/auth/login", json={"identifier": identifier, "password": "correct-password"}
        )
        assert resp.status_code == 429


def test_unknown_identifier_is_rate_limited_in_any_letter_case(client: TestClient) -> None:
    for identifier in ["nobody", "Nobody", "NOBODY", "nobody", "nobody"]:
        resp = client.post(
            "/api/v1/auth/login", json={"identifier": identifier, "password": "wrong"}
        )
        assert resp.status_code == 401
    sixth = client.post("/api/v1/auth/login", json={"identifier": "nObody", "password": "wrong"})
    assert sixth.status_code == 429


def test_login_rate_limit_resets_after_window(client: TestClient) -> None:
    registered = client.post(
        "/api/v1/auth/register",
        json={"email": "resets@example.com", "password": "correct-password", "name": "R"},
    )
    key = f"ratelimit:login:testclient:{registered.json()['data']['id']}"

    for _ in range(5):
        client.post(
            "/api/v1/auth/login", json={"identifier": "resets@example.com", "password": "wrong"}
        )
    blocked = client.post(
        "/api/v1/auth/login", json={"identifier": "resets@example.com", "password": "wrong"}
    )
    assert blocked.status_code == 429

    # Simulate the window elapsing by clearing the counter directly.
    rate_limit.get_redis().delete(key)

    after_reset = client.post(
        "/api/v1/auth/login",
        json={"identifier": "resets@example.com", "password": "correct-password"},
    )
    assert after_reset.status_code == 200


def test_register_rate_limited_per_ip(client: TestClient) -> None:
    for i in range(10):
        resp = client.post(
            "/api/v1/auth/register",
            json={"email": f"many{i}@example.com", "password": "correct-password", "name": "M"},
        )
        assert resp.status_code == 201

    eleventh = client.post(
        "/api/v1/auth/register",
        json={"email": "many-overflow@example.com", "password": "correct-password", "name": "M"},
    )
    assert eleventh.status_code == 429


def test_refresh_rate_limited_per_user(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "refresher@example.com", "password": "correct-password", "name": "RF"},
    )
    client.post(
        "/api/v1/auth/login",
        json={"identifier": "refresher@example.com", "password": "correct-password"},
    )

    for _ in range(30):
        resp = client.post("/api/v1/auth/refresh")
        assert resp.status_code == 200

    blocked = client.post("/api/v1/auth/refresh")
    assert blocked.status_code == 429
