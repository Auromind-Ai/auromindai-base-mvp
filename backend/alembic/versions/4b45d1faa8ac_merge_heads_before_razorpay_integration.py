"""merge heads before razorpay integration

Revision ID: 4b45d1faa8ac
Revises: 7dbfd3ee262d, f2c4d6e8a0b1
Create Date: 2026-12-09 14:47:34.795019

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '4b45d1faa8ac'
down_revision: Union[str, Sequence[str], None] = ('7dbfd3ee262d', 'f2c4d6e8a0b1')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
