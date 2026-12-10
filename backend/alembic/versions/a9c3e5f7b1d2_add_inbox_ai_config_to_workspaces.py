"""add inbox_ai_config to workspaces

Revision ID: a9c3e5f7b1d2
Revises: f2c4d6e8a0b1
Create Date: 2026-12-09 16:40:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "a9c3e5f7b1d2"
down_revision: Union[str, Sequence[str], None] = "f2c4d6e8a0b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "workspaces",
        sa.Column("inbox_ai_config", sa.JSON(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("workspaces", "inbox_ai_config")
