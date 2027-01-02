"""Runs the real "start the value history" migration against existing rows."""

import uuid
from collections.abc import Callable
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.assets.models import Asset
from app.metrics.models import Metric

BACKEND_DIR = Path(__file__).parents[3]


def test_only_accounts_and_assets_without_history_get_an_entry(
    db: OrmSession, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    _token, user_id = register_and_login("missing-history@example.com")
    created, updated = datetime(2026, 1, 1, tzinfo=UTC), datetime(2026, 5, 6, 23, 30, tzinfo=UTC)
    without, with_history = (
        Account(
            user_id=user_id,
            name=name,
            account_type="checking",
            balance=Decimal("100.00"),
            created_at=created,
            updated_at=updated,
        )
        for name in ("without", "with history")
    )
    car = Asset(
        user_id=user_id,
        name="Car",
        asset_type="vehicle",
        current_value=Decimal("9000.00"),
        created_at=created,
        updated_at=updated,
    )
    db.add_all([without, with_history, car])
    db.flush()
    db.add(
        Metric(
            user_id=user_id,
            type="account_balance",
            value=Decimal("70.00"),
            date=date(2026, 2, 3),
            account_id=with_history.id,
        )
    )
    db.flush()
    revision = ScriptDirectory(str(BACKEND_DIR / "alembic")).get_revision("a3d8f5b27c14")
    assert revision is not None

    with Operations.context(MigrationContext.configure(db.connection())):
        revision.module.upgrade()
        revision.module.upgrade()  # running it again adds nothing

    rows = db.execute(
        select(Metric.type, Metric.account_id, Metric.asset_id, Metric.date, Metric.value)
        .where(Metric.user_id == user_id)
        .order_by(Metric.value)
    ).all()
    expected: list[tuple[object, ...]] = [
        ("account_balance", with_history.id, None, date(2026, 2, 3), Decimal(70)),
        ("account_balance", without.id, None, date(2026, 5, 6), Decimal(100)),
        ("asset_value", None, car.id, date(2026, 5, 6), Decimal(9000)),
    ]
    assert [tuple(row) for row in rows] == expected
