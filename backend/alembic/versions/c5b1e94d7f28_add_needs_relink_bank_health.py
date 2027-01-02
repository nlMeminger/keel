"""allow the needs_relink bank health

Revision ID: c5b1e94d7f28
Revises: a3d8f5b27c14
Create Date: 2027-01-02 05:40:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c5b1e94d7f28"
down_revision: str | None = "a3d8f5b27c14"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint("ck_banks_health", "banks", type_="check")
    op.create_check_constraint(
        "ck_banks_health", "banks", "health IN ('healthy','needs_reauth','needs_relink','error')"
    )


def downgrade() -> None:
    # The older version only knows such a bank as one that fails to sync.
    op.execute("UPDATE banks SET health = 'error' WHERE health = 'needs_relink'")
    op.drop_constraint("ck_banks_health", "banks", type_="check")
    op.create_check_constraint(
        "ck_banks_health", "banks", "health IN ('healthy','needs_reauth','error')"
    )
