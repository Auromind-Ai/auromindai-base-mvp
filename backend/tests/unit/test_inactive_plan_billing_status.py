import asyncio
import uuid
from datetime import datetime, timezone

import pytest

from app.core.enums import SubscriptionStatus
from app.database import Base, SessionLocal, engine
from app.models.plan import Plan
from app.models.plan_entitlement import PlanEntitlement
from app.models.subscription import Subscription
from app.models.workspace import Workspace
from app.routers.public import get_pricing
from app.services.billing.billing_service import BillingService


@pytest.fixture
def db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    session = SessionLocal()
    yield session
    session.close()


def test_inactive_subscribed_plan_returns_db_price_not_fallback(db):
    pro_plan = Plan(
        id=uuid.uuid4(),
        name="pro",
        display_name="Pro",
        price=199,
        monthly_price=199,
        yearly_price=999,
        billing_cycle="monthly",
        token_limit=1000000,
        currency="INR",
        is_active=False,
        display_order=10,
    )
    creator_plan = Plan(
        id=uuid.uuid4(),
        name="creator",
        display_name="Creator",
        price=999,
        monthly_price=999,
        yearly_price=11388,
        billing_cycle="monthly",
        token_limit=2000000,
        currency="INR",
        is_active=True,
        display_order=2,
    )
    db.add_all([pro_plan, creator_plan])
    db.flush()

    db.add_all([
        PlanEntitlement(
            id=uuid.uuid4(),
            plan_id=pro_plan.id,
            included_ai_credits=1000,
            included_wcc_wallet=850,
            flow=5,
            knowledge_base_limit=100,
        ),
        PlanEntitlement(
            id=uuid.uuid4(),
            plan_id=creator_plan.id,
            included_ai_credits=2000,
        ),
    ])

    ws = Workspace(id=uuid.uuid4(), name="veera's Workspace", plan_type="pro")
    db.add(ws)
    db.flush()

    sub = Subscription(
        id=uuid.uuid4(),
        workspace_id=ws.id,
        plan_id=pro_plan.id,
        status=SubscriptionStatus.active,
        billing_cycle="monthly",
        current_period_start=datetime.now(timezone.utc),
        provider="razorpay",
    )
    db.add(sub)
    db.commit()

    status = BillingService().get_status(db=db, workspace_id=ws.id)
    assert status["current_plan"] == "pro"
    assert status["current_plan_details"]["key"] == "pro"
    assert status["current_plan_details"]["monthly_price"] == 199.0
    assert status["current_plan_details"]["yearly_price"] == 999.0
    assert status["current_plan_details"]["amount"] == 199.0
    assert [p["key"] for p in status["plans"]] == ["creator"]

    pricing = asyncio.run(get_pricing(db=db))
    assert [p["key"] for p in pricing["plans"]] == ["creator"]
    assert pricing["pro_plan_price"] == 199.0
    assert pricing["pro_yearly_plan_price"] == 999.0
