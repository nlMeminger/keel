"""Runs the real "make holding cost_basis nullable" migration against existing rows."""

import uuid
from collections.abc import Callable
from pathlib import Path

from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import select
from sqlalchemy.orm import Session as OrmSession

from app.accounts.models import Account
from app.holdings.models import Holding

BACKEND_DIR = Path(__file__).parents[3]


def test_migration_clears_plaid_zeros_and_leaves_everything_else(
    db: OrmSession, register_and_login: Callable[[str], tuple[str, uuid.UUID]]
) -> None:
    _token, user_id = register_and_login("cost-migration@example.com")
    scripts = ScriptDirectory(str(BACKEND_DIR / "alembic"))
    revision = scripts.get_revision("c41f0a7d9be2")
    assert revision is not None

    with Operations.context(MigrationContext.configure(db.connection())):
        revision.module.downgrade()  # back to NOT NULL, as before this change

        account = Account(
            user_id=user_id, name="IRA", account_type="investment", balance=0, detail={}
        )
        db.add(account)
        db.flush()
        for symbol, source, cost in (
            ("plaid-zero", "plaid", 0),
            ("plaid-known", "plaid", 50),
            ("manual-zero", "manual", 0),
        ):
            db.add(
                Holding(
                    account_id=account.id,
                    symbol=symbol,
                    name=symbol,
                    quantity=1,
                    cost_basis=cost,
                    source=source,
                )
            )
        db.flush()

        revision.module.upgrade()

    costs = {
        symbol: cost for symbol, cost in db.execute(select(Holding.symbol, Holding.cost_basis))
    }
    assert costs == {"plaid-zero": None, "plaid-known": 50, "manual-zero": 0}
