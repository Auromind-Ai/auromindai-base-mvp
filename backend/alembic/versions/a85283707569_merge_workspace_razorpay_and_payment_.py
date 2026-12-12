"""merge workspace razorpay and payment links heads

Revision ID: a85283707569
Revises: f8bf7f84bfbc, g9a1b2c3d4e5
Create Date: 2026-12-10 08:41:41.883228

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'a85283707569'
down_revision: Union[str, Sequence[str], None] = ('f8bf7f84bfbc', 'g9a1b2c3d4e5')
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    pass


def downgrade() -> None:
    """Downgrade schema."""
    pass
