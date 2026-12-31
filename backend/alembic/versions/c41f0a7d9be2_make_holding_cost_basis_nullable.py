"""make holding cost_basis nullable

Revision ID: c41f0a7d9be2
Revises: 8ddaf6c5c6fa
Create Date: 2026-12-31 17:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c41f0a7d9be2"
down_revision: str | None = "8ddaf6c5c6fa"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        "holdings", "cost_basis", existing_type=sa.Numeric(precision=14, scale=2), nullable=True
    )
    # Until now an unknown cost was saved as 0, so a Plaid-sourced 0 can't be told apart from
    # a missing one. A manual 0 was typed in by the user and stays.
    op.execute("UPDATE holdings SET cost_basis = NULL WHERE source = 'plaid' AND cost_basis = 0")


def downgrade() -> None:
    op.execute("UPDATE holdings SET cost_basis = 0 WHERE cost_basis IS NULL")
    op.alter_column(
        "holdings", "cost_basis", existing_type=sa.Numeric(precision=14, scale=2), nullable=False
    )
