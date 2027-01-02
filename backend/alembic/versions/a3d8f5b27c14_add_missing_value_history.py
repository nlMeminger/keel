"""start the value history of accounts and assets that have none

Revision ID: a3d8f5b27c14
Revises: e7a92c4d1b60
Create Date: 2027-01-02 05:10:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3d8f5b27c14"
down_revision: str | None = "e7a92c4d1b60"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    # Adding an account or asset wrote no entry until now, so one whose value never changed
    # since is missing from net worth history. Its entry is dated to its last update, because
    # any change of value is an update too: the value is known to be right from that day on,
    # while for an imported account it may not be right as far back as its creation.
    for table, value_column, id_column, metric_type in (
        ("accounts", "balance", "account_id", "account_balance"),
        ("assets", "current_value", "asset_id", "asset_value"),
    ):
        op.execute(
            f"INSERT INTO metrics (id, user_id, type, value, date, {id_column})"
            f" SELECT gen_random_uuid(), t.user_id, '{metric_type}', t.{value_column},"
            f" (t.updated_at AT TIME ZONE 'UTC')::date, t.id"
            f" FROM {table} t"
            f" WHERE NOT EXISTS (SELECT 1 FROM metrics m"
            f" WHERE m.{id_column} = t.id AND m.type = '{metric_type}')"
        )


def downgrade() -> None:
    # The entries are correct history and look like any other, so they stay.
    pass
