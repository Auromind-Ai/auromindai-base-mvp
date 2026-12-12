
"""add Instagram username and profile picture

Revision ID: 7dbfd3ee262d
Revises: e7f8a9b0c1d2
"""

from alembic import op
import sqlalchemy as sa

revision = '7dbfd3ee262d'
down_revision = 'e7f8a9b0c1d2'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'workspaces',
        sa.Column('meta_ig_username', sa.String(255), nullable=True)
    )
    op.add_column(
        'workspaces',
        sa.Column('meta_ig_profile_picture', sa.Text(), nullable=True)
    )


def downgrade() -> None:
    op.drop_column('workspaces', 'meta_ig_profile_picture')
    op.drop_column('workspaces', 'meta_ig_username')
