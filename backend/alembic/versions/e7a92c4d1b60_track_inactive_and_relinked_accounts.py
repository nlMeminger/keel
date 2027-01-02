"""track when accounts became inactive, and relinked accounts

Revision ID: e7a92c4d1b60
Revises: 5a1d7c3e9f42
Create Date: 2027-01-02 00:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e7a92c4d1b60"
down_revision: str | None = "5a1d7c3e9f42"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("accounts", sa.Column("inactive_since", sa.Date(), nullable=True))
    op.add_column(
        "accounts",
        sa.Column("awaiting_match", sa.Boolean(), server_default="false", nullable=False),
    )
    op.add_column(
        "transactions",
        sa.Column("carried_over", sa.Boolean(), server_default="false", nullable=False),
    )
    # Nothing recorded the day until now. Deactivating was normally the last change made to an
    # inactive account, so its last update is the best estimate.
    op.execute(
        "UPDATE accounts SET inactive_since = (updated_at AT TIME ZONE 'UTC')::date"
        " WHERE NOT is_active"
    )


def downgrade() -> None:
    op.drop_column("transactions", "carried_over")
    op.drop_column("accounts", "awaiting_match")
    op.drop_column("accounts", "inactive_since")
