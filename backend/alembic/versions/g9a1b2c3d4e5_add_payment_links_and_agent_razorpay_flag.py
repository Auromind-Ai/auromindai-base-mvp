"""add payment_links table and ai_agents.enable_razorpay_links column

Revision ID: g9a1b2c3d4e5
Revises: f2c4d6e8a0b1
Create Date: 2026-12-09 15:20:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = "g9a1b2c3d4e5"
down_revision: Union[str, Sequence[str], None] = "f2c4d6e8a0b1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    tables = inspector.get_table_names()

    if "payment_links" not in tables:
        op.create_table(
            "payment_links",
            sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
            sa.Column(
                "workspace_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column(
                "lead_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("leads.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column(
                "conversation_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("conversations.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("razorpay_link_id", sa.String(length=100), nullable=False),
            sa.Column("short_url", sa.String(length=500), nullable=False),
            sa.Column("amount", sa.Numeric(12, 2), nullable=False),
            sa.Column("currency", sa.String(length=10), nullable=False, server_default="INR"),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("customer_name", sa.String(length=255), nullable=True),
            sa.Column("customer_phone", sa.String(length=50), nullable=True),
            sa.Column("customer_email", sa.String(length=255), nullable=True),
            sa.Column("status", sa.String(length=30), nullable=False, server_default="pending"),
            sa.Column("razorpay_payment_id", sa.String(length=100), nullable=True),
            sa.Column("paid_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_index("ix_payment_links_workspace_id", "payment_links", ["workspace_id"])
        op.create_index("ix_payment_links_lead_id", "payment_links", ["lead_id"])
        op.create_index("ix_payment_links_conversation_id", "payment_links", ["conversation_id"])
        op.create_index("ix_payment_links_razorpay_link_id", "payment_links", ["razorpay_link_id"], unique=True)
        op.create_index("ix_payment_links_status", "payment_links", ["status"])

    if "ai_agents" in tables:
        agent_cols = {c["name"] for c in inspector.get_columns("ai_agents")}
        if "enable_razorpay_links" not in agent_cols:
            op.add_column(
                "ai_agents",
                sa.Column(
                    "enable_razorpay_links",
                    sa.Boolean(),
                    nullable=False,
                    server_default=sa.text("false"),
                ),
            )


def downgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    tables = inspector.get_table_names()

    if "ai_agents" in tables:
        agent_cols = {c["name"] for c in inspector.get_columns("ai_agents")}
        if "enable_razorpay_links" in agent_cols:
            op.drop_column("ai_agents", "enable_razorpay_links")

    if "payment_links" in tables:
        op.drop_index("ix_payment_links_status", table_name="payment_links")
        op.drop_index("ix_payment_links_razorpay_link_id", table_name="payment_links")
        op.drop_index("ix_payment_links_conversation_id", table_name="payment_links")
        op.drop_index("ix_payment_links_lead_id", table_name="payment_links")
        op.drop_index("ix_payment_links_workspace_id", table_name="payment_links")
        op.drop_table("payment_links")
