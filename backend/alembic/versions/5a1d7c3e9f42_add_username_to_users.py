"""add username to users

Revision ID: 5a1d7c3e9f42
Revises: c41f0a7d9be2
Create Date: 2026-12-31 17:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "5a1d7c3e9f42"
down_revision: str | None = "c41f0a7d9be2"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    # Nullable: existing users start without a username and keep logging in by email.
    # Postgres allows any number of NULLs in a unique index.
    op.add_column("users", sa.Column("username", sa.String(), nullable=True))
    op.create_index(op.f("ix_users_username"), "users", ["username"], unique=True)


def downgrade() -> None:
    op.drop_index(op.f("ix_users_username"), table_name="users")
    op.drop_column("users", "username")
