"""add workspace razorpay integrations

Revision ID: f8bf7f84bfbc
Revises: 4b45d1faa8ac
Create Date: 2026-12-09 15:34:30.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = 'f8bf7f84bfbc'
down_revision: Union[str, Sequence[str], None] = '4b45d1faa8ac'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Create workspace_razorpay_integrations table."""
    op.create_table(
        'workspace_razorpay_integrations',
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('workspace_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('environment', sa.String(length=10), nullable=False),
        sa.Column('key_id', sa.String(length=255), nullable=False),
        sa.Column('encrypted_key_secret', sa.Text(), nullable=False),
        sa.Column('encrypted_webhook_secret', sa.Text(), nullable=True),
        sa.Column('is_active', sa.Boolean(), nullable=False, server_default=sa.text('true')),
        sa.Column('connected_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=True),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(['workspace_id'], ['workspaces.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('workspace_id', name='uq_workspace_razorpay_workspace_id'),
    )
    op.create_index(
        op.f('ix_workspace_razorpay_integrations_workspace_id'),
        'workspace_razorpay_integrations',
        ['workspace_id'],
        unique=False,
    )


def downgrade() -> None:
    """Drop workspace_razorpay_integrations table."""
    op.drop_index(
        op.f('ix_workspace_razorpay_integrations_workspace_id'),
        table_name='workspace_razorpay_integrations',
    )
    op.drop_table('workspace_razorpay_integrations')
