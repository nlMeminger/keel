"""Runs the real "track when accounts became inactive" migration against existing rows."""

import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account

BACKEND_DIR = Path(__file__).parents[3]


def test_inactive_accounts_get_the_day_of_their_last_update(
    db: OrmSession, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    _token, user_id = register_and_login("inactive-migration@example.com")
    for name, is_active in (("open", True), ("closed", False)):
        db.add(
            Account(
                user_id=user_id,
                name=name,
                account_type="checking",
                balance=0,
                is_active=is_active,
                updated_at=datetime(2026, 5, 6, 23, 30, tzinfo=UTC),
            )
        )
    db.flush()
    scripts = ScriptDirectory(str(BACKEND_DIR / "alembic"))
    revision = scripts.get_revision("e7a92c4d1b60")
    assert revision is not None

    with Operations.context(MigrationContext.configure(db.connection())):
        revision.module.downgrade()  # back to before this change
        revision.module.upgrade()

    rows = db.execute(text("SELECT name, inactive_since FROM accounts ORDER BY name")).all()
    assert [tuple(row) for row in rows] == [("closed", date(2026, 5, 6)), ("open", None)]
