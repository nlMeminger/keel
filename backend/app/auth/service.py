import uuid
from datetime import UTC, datetime, timedelta

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DbSession

from app.auth.models import Session, User
from app.auth.schemas import Username
from app.config import settings
from app.core.errors import AppError
from app.core.rate_limit import REFRESH_LIMIT, enforce_rate_limit
from app.core.security import (
    derive_next_refresh_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    verify_password,
)

REFRESH_COOKIE_NAME = "refresh_token"
REFRESH_COOKIE_PATH = "/api/v1/auth"

# How long a just-replaced refresh token still works. Covers tabs renewing at the same moment
# and a reload that interrupts a renewal; any later reuse is treated as theft.
REFRESH_REUSE_GRACE = timedelta(seconds=10)

_email_adapter: TypeAdapter[str] = TypeAdapter(EmailStr)
_username_adapter: TypeAdapter[str] = TypeAdapter(Username)


def commit_user(db: DbSession) -> None:
    """Commits a created or edited user, turning a duplicate username into a 409.

    Relies on the unique index rather than looking the name up first, so two requests racing
    for the same username get the same answer as two requests in sequence.
    """
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        diag = getattr(exc.orig, "diag", None)
        if diag is not None and diag.constraint_name == "ix_users_username":
            raise AppError(409, "username_taken", "This username is already taken.") from exc
        raise


def register_user(
    db: DbSession, email: str, password: str, name: str, username: str | None
) -> User:
    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        raise AppError(409, "email_taken", "An account with this email already exists.")
    user = User(email=email, username=username, password_hash=hash_password(password), name=name)
    db.add(user)
    commit_user(db)
    db.refresh(user)
    return user


def find_user_by_identifier(db: DbSession, identifier: str) -> User | None:
    """Looks up a login identifier: an email if it contains "@", otherwise a username.

    Runs it through the same validation as registration, so it is normalized the way the
    stored value was. Anything malformed can't belong to a user, so it is simply not found.
    """
    try:
        if "@" in identifier:
            email = _email_adapter.validate_python(identifier)
            return db.scalar(select(User).where(User.email == email))
        username = _username_adapter.validate_python(identifier)
        return db.scalar(select(User).where(User.username == username))
    except ValidationError:
        return None


def authenticate_user(user: User | None, password: str) -> User:
    """Checks the password for the user a login identifier resolved to (`None` if no match)."""
    if user is None or not verify_password(password, user.password_hash):
        raise AppError(401, "invalid_credentials", "Incorrect email, username or password.")
    if user.status != "active":
        raise AppError(403, "account_suspended", "This account is suspended.")
    return user


def _family_absolute_expiry(db: DbSession, family_id: uuid.UUID) -> datetime:
    family_created_at = db.scalar(
        select(func.min(Session.issued_at)).where(Session.family_id == family_id)
    )
    assert family_created_at is not None, "family_id always has at least one session row"
    return family_created_at + timedelta(days=settings.refresh_token_absolute_expire_days)


def _new_session_expiry(absolute_cap: datetime) -> datetime:
    sliding = datetime.now(UTC) + timedelta(days=settings.refresh_token_expire_days)
    return min(sliding, absolute_cap)


def create_session(
    db: DbSession, user: User, user_agent: str | None, ip_address: str | None
) -> tuple[Session, str]:
    """Starts a brand-new refresh-token family (login only — rotation stays within a family)."""
    family_id = uuid.uuid4()
    absolute_cap = datetime.now(UTC) + timedelta(days=settings.refresh_token_absolute_expire_days)
    raw_token = generate_opaque_token()
    session = Session(
        user_id=user.id,
        family_id=family_id,
        token_hash=hash_token(raw_token),
        expires_at=_new_session_expiry(absolute_cap),
        user_agent=user_agent,
        ip_address=ip_address,
    )
    db.add(session)
    user.last_login_at = datetime.now(UTC)
    db.commit()
    db.refresh(session)
    return session, raw_token


def _revoke_family(db: DbSession, family_id: uuid.UUID) -> None:
    now = datetime.now(UTC)
    db.execute(
        update(Session)
        .where(Session.family_id == family_id, Session.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    db.commit()


def _find_live_replacement(
    db: DbSession, session: Session, raw_token: str
) -> tuple[Session, str] | None:
    """Finds the live session that took over from a just-renewed one, with its raw token.

    Follows the replacements forward, because other tabs may have renewed again in the meantime.
    Returns `None` if any step was replaced too long ago, or if the newest one was ended by a
    logout, a revocation or theft detection, which leave no replacement behind.
    """
    while session.revoked_at is not None:
        if datetime.now(UTC) - session.revoked_at > REFRESH_REUSE_GRACE:
            return None
        raw_token = derive_next_refresh_token(raw_token)
        replacement = db.scalar(select(Session).where(Session.token_hash == hash_token(raw_token)))
        if replacement is None:
            return None
        session = replacement
    return session, raw_token


def rotate_refresh_token(
    db: DbSession, raw_token: str, user_agent: str | None, ip_address: str | None
) -> tuple[User, Session, str]:
    """Validates + rotates a refresh token.

    A replayed, already-revoked token revokes the whole family (theft detection), unless it was
    replaced within `REFRESH_REUSE_GRACE`: then the caller gets the same replacement token the
    first renewal got, so every tab ends up holding one shared token.
    """
    token_hash = hash_token(raw_token)
    # Locks the row, so a simultaneous renewal waits here and then sees this one's result.
    session = db.scalar(select(Session).where(Session.token_hash == token_hash).with_for_update())
    if session is None:
        raise AppError(401, "invalid_token", "Invalid refresh token.")

    if session.revoked_at is not None:
        live = _find_live_replacement(db, session, raw_token)
        if live is not None:
            live_session, live_token = live
            user = db.get(User, live_session.user_id)
            assert user is not None
            return user, live_session, live_token
        # Theft detection always fires, even over the rate limit below — never silently
        # swallow a replayed/stolen token just because the attacker hit the request cap.
        _revoke_family(db, session.family_id)
        raise AppError(401, "session_revoked", "Session revoked. Please log in again.")

    enforce_rate_limit(f"ratelimit:refresh:{session.user_id}", *REFRESH_LIMIT)

    now = datetime.now(UTC)
    if session.expires_at < now:
        raise AppError(401, "expired_token", "Refresh token expired. Please log in again.")

    absolute_cap = _family_absolute_expiry(db, session.family_id)
    if now >= absolute_cap:
        _revoke_family(db, session.family_id)
        raise AppError(401, "session_expired", "Session expired. Please log in again.")

    session.revoked_at = now
    session.last_used_at = now

    raw_new_token = derive_next_refresh_token(raw_token)
    new_session = Session(
        user_id=session.user_id,
        family_id=session.family_id,
        token_hash=hash_token(raw_new_token),
        expires_at=_new_session_expiry(absolute_cap),
        user_agent=user_agent,
        ip_address=ip_address,
    )
    db.add(new_session)
    db.commit()
    db.refresh(new_session)

    user = db.get(User, session.user_id)
    assert user is not None
    return user, new_session, raw_new_token


def revoke_session_by_token(db: DbSession, raw_token: str) -> None:
    token_hash = hash_token(raw_token)
    session = db.scalar(select(Session).where(Session.token_hash == token_hash))
    if session is not None and session.revoked_at is None:
        session.revoked_at = datetime.now(UTC)
        db.commit()


def list_active_sessions(db: DbSession, user: User) -> list[Session]:
    now = datetime.now(UTC)
    return list(
        db.scalars(
            select(Session)
            .where(
                Session.user_id == user.id,
                Session.revoked_at.is_(None),
                Session.expires_at > now,
            )
            .order_by(Session.issued_at.desc())
        )
    )


def revoke_own_session(db: DbSession, user: User, session_id: uuid.UUID) -> None:
    session = db.scalar(select(Session).where(Session.id == session_id, Session.user_id == user.id))
    if session is None:
        raise AppError(404, "not_found", "Session not found.")
    if session.revoked_at is None:
        session.revoked_at = datetime.now(UTC)
        db.commit()


def revoke_other_sessions(db: DbSession, user: User, keep_token_hash: str | None) -> None:
    now = datetime.now(UTC)
    stmt = update(Session).where(Session.user_id == user.id, Session.revoked_at.is_(None))
    if keep_token_hash is not None:
        stmt = stmt.where(Session.token_hash != keep_token_hash)
    db.execute(stmt.values(revoked_at=now))
    db.commit()


def change_password(db: DbSession, user: User, current_password: str, new_password: str) -> None:
    """Self-service password change (API_SPEC.md §1) — the only other way to set a
    password is an admin's forced reset (app/admin/service.py::reset_password), which this
    also clears must_change_password for."""
    if not verify_password(current_password, user.password_hash):
        raise AppError(401, "invalid_credentials", "Current password is incorrect.")
    user.password_hash = hash_password(new_password)
    user.must_change_password = False
    db.commit()


def update_profile(
    db: DbSession,
    user: User,
    name: str | None,
    timezone: str | None,
    dashboard_layout: list[dict[str, object]] | None = None,
    username: str | None = None,
) -> User:
    if name is not None:
        user.name = name
    if username is not None:
        user.username = username
    if timezone is not None:
        user.timezone = timezone
    if dashboard_layout is not None:
        user.dashboard_layout = dashboard_layout
    commit_user(db)
    db.refresh(user)
    return user
