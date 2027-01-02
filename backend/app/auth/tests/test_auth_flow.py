from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session as DbSession

from app.auth.models import Session as SessionModel
from app.auth.service import REFRESH_REUSE_GRACE


def _end_reuse_grace(db: DbSession) -> None:
    """Backdates every replaced token so that it is past the window in which reuse is allowed."""
    db.execute(
        update(SessionModel)
        .where(SessionModel.revoked_at.is_not(None))
        .values(revoked_at=SessionModel.revoked_at - REFRESH_REUSE_GRACE - timedelta(seconds=1))
    )
    db.commit()


def _login(client: TestClient, email: str) -> str:
    """Registers and logs in a user, returning the refresh token."""
    client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "correct-password", "name": "Tabs"},
    )
    client.post("/api/v1/auth/login", json={"identifier": email, "password": "correct-password"})
    token: str = client.cookies["refresh_token"]
    return token


def _refresh_with(client: TestClient, token: str) -> tuple[int, str | None]:
    """Renews with a specific token, as a tab that still holds it would. Returns the status and
    the refresh token handed back."""
    client.cookies.clear()
    resp = client.post("/api/v1/auth/refresh", headers={"Cookie": f"refresh_token={token}"})
    return resp.status_code, resp.cookies.get("refresh_token")


def test_full_auth_flow_register_login_me_refresh_rotation_logout(
    client: TestClient, db: DbSession
) -> None:
    # Register.
    register_resp = client.post(
        "/api/v1/auth/register",
        json={"email": "walker@example.com", "password": "correct-password", "name": "Walker"},
    )
    assert register_resp.status_code == 201
    assert register_resp.json()["data"]["email"] == "walker@example.com"

    # Login creates a session and sets the refresh cookie.
    login_resp = client.post(
        "/api/v1/auth/login",
        json={"identifier": "walker@example.com", "password": "correct-password"},
    )
    assert login_resp.status_code == 200
    access_token = login_resp.json()["data"]["access_token"]
    assert "refresh_token" in client.cookies

    # GET /auth/me with the access token.
    me_resp = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_token}"})
    assert me_resp.status_code == 200
    assert me_resp.json()["data"]["email"] == "walker@example.com"

    # Refresh rotates the token: old refresh token stops working afterward.
    old_refresh_cookie = client.cookies["refresh_token"]
    refresh_resp = client.post("/api/v1/auth/refresh")
    assert refresh_resp.status_code == 200
    new_access_token = refresh_resp.json()["data"]["access_token"]
    new_refresh_cookie = client.cookies["refresh_token"]
    assert new_refresh_cookie != old_refresh_cookie

    # Replaying the old (now-revoked) refresh token later is rejected (theft detection).
    _end_reuse_grace(db)
    client.cookies.set("refresh_token", old_refresh_cookie)
    replay_resp = client.post("/api/v1/auth/refresh")
    assert replay_resp.status_code == 401
    client.cookies.set("refresh_token", new_refresh_cookie)

    # Logout revokes the current session.
    logout_resp = client.post(
        "/api/v1/auth/logout", headers={"Authorization": f"Bearer {new_access_token}"}
    )
    assert logout_resp.status_code == 200

    # Further refresh with the now-logged-out token is rejected.
    further_refresh = client.post("/api/v1/auth/refresh")
    assert further_refresh.status_code == 401


def test_replayed_revoked_token_revokes_whole_family(client: TestClient, db: DbSession) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "family@example.com", "password": "correct-password", "name": "Fam"},
    )
    client.post(
        "/api/v1/auth/login",
        json={"identifier": "family@example.com", "password": "correct-password"},
    )
    original_cookie = client.cookies["refresh_token"]

    # Rotate once: the original token is now revoked, a new one takes its place.
    client.post("/api/v1/auth/refresh")
    _end_reuse_grace(db)

    # Replay the original (revoked) token — should revoke the entire family.
    client.cookies.set("refresh_token", original_cookie)
    resp = client.post("/api/v1/auth/refresh")
    assert resp.status_code == 401

    sessions = db.scalars(select(SessionModel)).all()
    assert len(sessions) >= 2
    assert all(s.revoked_at is not None for s in sessions)


def test_simultaneous_refreshes_all_get_the_same_replacement(
    client: TestClient, db: DbSession
) -> None:
    token = _login(client, "tabs@example.com")
    client.cookies.clear()

    def renew(_tab: int) -> tuple[int, str | None]:
        resp = client.post("/api/v1/auth/refresh", headers={"Cookie": f"refresh_token={token}"})
        return resp.status_code, resp.cookies.get("refresh_token")

    with ThreadPoolExecutor(max_workers=5) as pool:
        results = list(pool.map(renew, range(5)))

    assert [status for status, _ in results] == [200] * 5
    assert len({replacement for _, replacement in results}) == 1
    # One renewal happened: the login's session plus a single live replacement.
    sessions = db.scalars(select(SessionModel)).all()
    assert len(sessions) == 2
    assert sum(s.revoked_at is None for s in sessions) == 1


def test_late_tab_gets_the_newest_token_after_several_renewals(client: TestClient) -> None:
    first = _login(client, "late@example.com")
    _, second = _refresh_with(client, first)
    assert second is not None
    _, third = _refresh_with(client, second)

    assert _refresh_with(client, first) == (200, third)


def test_reuse_within_grace_does_not_hide_later_theft(client: TestClient, db: DbSession) -> None:
    stolen = _login(client, "thief@example.com")
    _, owners = _refresh_with(client, stolen)
    status, thiefs = _refresh_with(client, stolen)
    assert status == 200
    assert owners is not None and thiefs == owners

    # Both now hold one token, so the second of them to renew it later ends the session.
    _, renewed = _refresh_with(client, owners)
    assert renewed is not None
    _end_reuse_grace(db)
    assert _refresh_with(client, thiefs)[0] == 401
    assert _refresh_with(client, renewed)[0] == 401


def test_reuse_within_grace_does_not_revive_a_logged_out_session(client: TestClient) -> None:
    first = _login(client, "out@example.com")
    refreshed = client.post("/api/v1/auth/refresh")
    second = client.cookies["refresh_token"]
    headers = {"Authorization": f"Bearer {refreshed.json()['data']['access_token']}"}
    assert client.post("/api/v1/auth/logout", headers=headers).status_code == 200

    assert _refresh_with(client, first)[0] == 401
    assert _refresh_with(client, second)[0] == 401


def test_register_duplicate_email_rejected(client: TestClient) -> None:
    payload = {"email": "dupe@example.com", "password": "correct-password", "name": "Dupe"}
    first = client.post("/api/v1/auth/register", json=payload)
    assert first.status_code == 201
    second = client.post("/api/v1/auth/register", json=payload)
    assert second.status_code == 409


def test_login_wrong_password_rejected(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "wrongpw@example.com", "password": "correct-password", "name": "WP"},
    )
    resp = client.post(
        "/api/v1/auth/login", json={"identifier": "wrongpw@example.com", "password": "nope-nope"}
    )
    assert resp.status_code == 401


def test_me_requires_auth(client: TestClient) -> None:
    resp = client.get("/api/v1/auth/me")
    assert resp.status_code == 401


def test_a_second_users_token_cannot_see_the_first_users_me(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "user-a@example.com", "password": "correct-password", "name": "A"},
    )
    login_a = client.post(
        "/api/v1/auth/login",
        json={"identifier": "user-a@example.com", "password": "correct-password"},
    )
    token_a = login_a.json()["data"]["access_token"]

    client.post(
        "/api/v1/auth/register",
        json={"email": "user-b@example.com", "password": "correct-password", "name": "B"},
    )
    login_b = client.post(
        "/api/v1/auth/login",
        json={"identifier": "user-b@example.com", "password": "correct-password"},
    )
    token_b = login_b.json()["data"]["access_token"]

    resp_a = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token_a}"})
    resp_b = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token_b}"})

    assert resp_a.json()["data"]["email"] == "user-a@example.com"
    assert resp_b.json()["data"]["email"] == "user-b@example.com"
    assert resp_a.json()["data"]["id"] != resp_b.json()["data"]["id"]


def test_sessions_list_revoke_and_revoke_others(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "sessions@example.com", "password": "correct-password", "name": "S"},
    )
    login_resp = client.post(
        "/api/v1/auth/login",
        json={"identifier": "sessions@example.com", "password": "correct-password"},
    )
    token = login_resp.json()["data"]["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    sessions_resp = client.get("/api/v1/auth/sessions", headers=headers)
    assert sessions_resp.status_code == 200
    sessions = sessions_resp.json()["data"]
    assert len(sessions) == 1
    assert sessions[0]["is_current"] is True

    # Revoke-others with only one active session is a no-op.
    revoke_others_resp = client.delete("/api/v1/auth/sessions", headers=headers)
    assert revoke_others_resp.status_code == 200
    sessions_after = client.get("/api/v1/auth/sessions", headers=headers).json()["data"]
    assert len(sessions_after) == 1

    session_id = sessions_after[0]["id"]
    delete_resp = client.delete(f"/api/v1/auth/sessions/{session_id}", headers=headers)
    assert delete_resp.status_code == 204


def test_cannot_revoke_another_users_session(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "owner@example.com", "password": "correct-password", "name": "Owner"},
    )
    owner_login = client.post(
        "/api/v1/auth/login",
        json={"identifier": "owner@example.com", "password": "correct-password"},
    )
    owner_token = owner_login.json()["data"]["access_token"]
    owner_sessions = client.get(
        "/api/v1/auth/sessions", headers={"Authorization": f"Bearer {owner_token}"}
    ).json()["data"]
    owner_session_id = owner_sessions[0]["id"]

    client.cookies.clear()
    client.post(
        "/api/v1/auth/register",
        json={"email": "intruder@example.com", "password": "correct-password", "name": "Intruder"},
    )
    intruder_login = client.post(
        "/api/v1/auth/login",
        json={"identifier": "intruder@example.com", "password": "correct-password"},
    )
    intruder_token = intruder_login.json()["data"]["access_token"]

    resp = client.delete(
        f"/api/v1/auth/sessions/{owner_session_id}",
        headers={"Authorization": f"Bearer {intruder_token}"},
    )
    assert resp.status_code == 404


def test_patch_me_updates_name_and_timezone(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "patch@example.com", "password": "correct-password", "name": "Original"},
    )
    login_resp = client.post(
        "/api/v1/auth/login",
        json={"identifier": "patch@example.com", "password": "correct-password"},
    )
    token = login_resp.json()["data"]["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    patch_resp = client.patch(
        "/api/v1/auth/me", json={"name": "Updated", "timezone": "America/New_York"}, headers=headers
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["data"]["name"] == "Updated"
    assert patch_resp.json()["data"]["timezone"] == "America/New_York"


def _register_and_login(client: TestClient, email: str) -> dict[str, str]:
    client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "correct-password", "name": "Tester"},
    )
    login_resp = client.post(
        "/api/v1/auth/login", json={"identifier": email, "password": "correct-password"}
    )
    token = login_resp.json()["data"]["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_get_me_has_no_dashboard_layout_for_a_new_user(client: TestClient) -> None:
    headers = _register_and_login(client, "dashboard-new@example.com")
    resp = client.get("/api/v1/auth/me", headers=headers)
    assert resp.json()["data"]["dashboard_layout"] is None


def test_patch_me_round_trips_a_dashboard_layout(client: TestClient) -> None:
    headers = _register_and_login(client, "dashboard-roundtrip@example.com")
    layout = [
        {"id": "budgets", "visible": True, "size": "wide"},
        {"id": "net_worth", "visible": False, "size": "normal"},
    ]

    patch_resp = client.patch("/api/v1/auth/me", json={"dashboard_layout": layout}, headers=headers)
    assert patch_resp.status_code == 200
    assert patch_resp.json()["data"]["dashboard_layout"] == layout

    get_resp = client.get("/api/v1/auth/me", headers=headers)
    assert get_resp.json()["data"]["dashboard_layout"] == layout


def test_patch_me_omitting_dashboard_layout_leaves_it_unchanged(client: TestClient) -> None:
    headers = _register_and_login(client, "dashboard-unchanged@example.com")
    layout = [{"id": "budgets", "visible": True, "size": "wide"}]
    client.patch("/api/v1/auth/me", json={"dashboard_layout": layout}, headers=headers)

    patch_resp = client.patch("/api/v1/auth/me", json={"name": "New Name"}, headers=headers)
    assert patch_resp.json()["data"]["dashboard_layout"] == layout


def test_patch_me_rejects_an_unknown_tile_id(client: TestClient) -> None:
    headers = _register_and_login(client, "dashboard-unknown@example.com")
    resp = client.patch(
        "/api/v1/auth/me",
        json={"dashboard_layout": [{"id": "not_a_real_tile"}]},
        headers=headers,
    )
    assert resp.status_code == 422


def test_patch_me_rejects_duplicate_tile_ids(client: TestClient) -> None:
    headers = _register_and_login(client, "dashboard-dup@example.com")
    resp = client.patch(
        "/api/v1/auth/me",
        json={"dashboard_layout": [{"id": "budgets"}, {"id": "budgets"}]},
        headers=headers,
    )
    assert resp.status_code == 422


def test_change_password_succeeds_and_old_password_stops_working(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={"email": "changepw@example.com", "password": "original-password", "name": "C"},
    )
    login_resp = client.post(
        "/api/v1/auth/login",
        json={"identifier": "changepw@example.com", "password": "original-password"},
    )
    headers = {"Authorization": f"Bearer {login_resp.json()['data']['access_token']}"}

    change_resp = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "original-password", "new_password": "brand-new-password"},
        headers=headers,
    )
    assert change_resp.status_code == 200

    old_password_login = client.post(
        "/api/v1/auth/login",
        json={"identifier": "changepw@example.com", "password": "original-password"},
    )
    assert old_password_login.status_code == 401

    new_password_login = client.post(
        "/api/v1/auth/login",
        json={"identifier": "changepw@example.com", "password": "brand-new-password"},
    )
    assert new_password_login.status_code == 200
    assert new_password_login.json()["data"]["user"]["must_change_password"] is False


def test_change_password_rejects_wrong_current_password(client: TestClient) -> None:
    headers = _register_and_login(client, "changepw-wrong@example.com")
    resp = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "not-the-real-password", "new_password": "brand-new-password"},
        headers=headers,
    )
    assert resp.status_code == 401


def test_change_password_rejects_short_new_password(client: TestClient) -> None:
    headers = _register_and_login(client, "changepw-short@example.com")
    resp = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "correct-password", "new_password": "short"},
        headers=headers,
    )
    assert resp.status_code == 422


def test_change_password_requires_auth(client: TestClient) -> None:
    resp = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "a", "new_password": "brand-new-password"},
    )
    assert resp.status_code == 401


def test_change_password_revokes_other_sessions_but_keeps_current(client: TestClient) -> None:
    client.post(
        "/api/v1/auth/register",
        json={
            "email": "changepw-sessions@example.com",
            "password": "correct-password",
            "name": "S",
        },
    )
    client.post(
        "/api/v1/auth/login",
        json={"identifier": "changepw-sessions@example.com", "password": "correct-password"},
    )
    other_session_refresh_cookie = client.cookies["refresh_token"]

    # A second login starts a second session, overwriting the cookie jar with its own cookie.
    second_login = client.post(
        "/api/v1/auth/login",
        json={"identifier": "changepw-sessions@example.com", "password": "correct-password"},
    )
    current_headers = {"Authorization": f"Bearer {second_login.json()['data']['access_token']}"}

    client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "correct-password", "new_password": "brand-new-password"},
        headers=current_headers,
    )

    # The other (first) session's refresh token is now revoked.
    client.cookies.set("refresh_token", other_session_refresh_cookie)
    other_refresh_resp = client.post("/api/v1/auth/refresh")
    assert other_refresh_resp.status_code == 401

    # The current (second) session's own refresh token still works.
    client.cookies.set("refresh_token", second_login.cookies["refresh_token"])
    current_refresh_resp = client.post("/api/v1/auth/refresh")
    assert current_refresh_resp.status_code == 200
