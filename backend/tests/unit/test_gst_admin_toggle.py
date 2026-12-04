import asyncio
import uuid
from decimal import Decimal
from unittest.mock import MagicMock, patch

import pytest

from app.core.enums import PaymentStatus
from app.database import Base, SessionLocal, engine
from app.models.billing import Payment
from app.models.invoice import Invoice
from app.models.plan import Plan
from app.models.platform_setting import PlatformSetting
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember
from app.routers.public import get_pricing
from app.services.billing.billing_service import BillingService
from app.services.billing.entitlement_service import EntitlementService
from app.services.billing.gateway.base import GatewayPayment
from app.services.platform_settings_service import clear_settings_cache, update_settings
from app.services.wcc_service import WCCService


@pytest.fixture
def db():
    clear_settings_cache()
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    session = SessionLocal()
    EntitlementService.seed_default_entitlements(session)
    yield session
    session.close()
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    clear_settings_cache()


def _create_owner_workspace(db):
    user = User(id=uuid.uuid4(), email=f"owner-{uuid.uuid4().hex[:6]}@example.com", full_name="Owner")
    ws = Workspace(
        id=uuid.uuid4(),
        name="GST Test Workspace",
        plan_type="free",
        billing_state="Tamil Nadu",
        billing_country="IN",
    )
    db.add_all([user, ws])
    db.flush()
    db.add(WorkspaceMember(workspace_id=ws.id, user_id=user.id, role="owner"))
    db.commit()
    return user, ws


def test_gst_inclusive_mode_does_not_add_extra_gst_on_billing(db):
    user, ws = _create_owner_workspace(db)
    update_settings(db, {"gst_enabled": True, "gst_rate": 18.0, "gst_tax_type": "inclusive"})

    plan = db.query(Plan).filter(Plan.name == "pro").first()
    plan.price = 999
    plan.monthly_price = 999
    db.commit()

    service = BillingService()
    mock_gateway = MagicMock()
    mock_gateway.provider = "razorpay"
    mock_gateway.get_public_key.return_value = "rzp_test_key"
    mock_gateway.client.order.create.return_value = {"id": "order_inc_1"}

    with patch.object(service, "_resolve_gateway", return_value=mock_gateway):
        init_res = service.initiate_plan_purchase(
            db=db,
            workspace_id=str(ws.id),
            user_id=str(user.id),
            user_email=user.email,
            user_name=user.full_name,
            plan_key="pro",
            billing_cycle="monthly",
            provider="razorpay",
        )

    assert init_res["amount"] == 99900

    mock_gateway.verify_payment.return_value = {
        "order_id": "order_inc_1",
        "payment_id": "pay_inc_1",
        "signature": "sig_inc_1",
    }
    mock_gateway.fetch_payment.return_value = GatewayPayment(
        provider="razorpay",
        payment_id="pay_inc_1",
        amount=99900,
        currency="INR",
        status="captured",
        raw={
            "id": "pay_inc_1",
            "amount": 99900,
            "currency": "INR",
            "status": "captured",
            "method": "upi",
            "notes": {"workspace_id": str(ws.id), "plan_key": "pro", "billing_cycle": "monthly"},
        },
    )

    with patch.object(service, "_resolve_gateway", return_value=mock_gateway):
        verify_res = service.verify_plan_payment(
            db=db,
            workspace_id=str(ws.id),
            user_id=str(user.id),
            plan_key="pro",
            billing_cycle="monthly",
            order_id="order_inc_1",
            payment_id="pay_inc_1",
            signature="sig_inc_1",
            provider="razorpay",
        )

    assert verify_res["status"] == "ACTIVE"

    payment = db.query(Payment).filter(Payment.provider_payment_id == "pay_inc_1").first()
    assert payment is not None
    assert payment.status == PaymentStatus.paid
    assert Decimal(str(payment.total_amount)) == Decimal("999.00")
    assert Decimal(str(payment.gst_amount)) > Decimal("0.00")
    assert Decimal(str(payment.subtotal)) + Decimal(str(payment.gst_amount)) == Decimal("999.00")

    invoice = db.query(Invoice).filter(Invoice.payment_id == payment.id).first()
    assert invoice is not None
    assert Decimal(str(invoice.total_amount)) == Decimal("999.00")

    wcc_preview = WCCService.get_recharge_preview(db=db, workspace_id=ws.id, amount=Decimal("1000.00"))
    assert wcc_preview["gst_enabled"] is True
    assert wcc_preview["gst_tax_type"] == "inclusive"
    assert wcc_preview["tax_inclusive"] is True
    assert wcc_preview["total_amount"] == Decimal("1000.00")

    status = service.get_status(db=db, workspace_id=ws.id)
    assert status["gst_enabled"] is True
    assert status["gst_tax_type"] == "inclusive"

    pricing = asyncio.run(get_pricing(db=db))
    assert pricing["gst_enabled"] is True
    assert pricing["gst_tax_type"] == "inclusive"


def test_gst_disabled_mode_charges_exact_base_amount_with_zero_gst(db):
    user, ws = _create_owner_workspace(db)
    # Also verify string "false" is parsed safely as boolean False
    db.add(PlatformSetting(key="gst_enabled", value="false", value_type="string"))
    db.add(PlatformSetting(key="gst_rate", value="18.0", value_type="float"))
    db.add(PlatformSetting(key="gst_tax_type", value="exclusive", value_type="string"))
    db.commit()
    clear_settings_cache()

    plan = db.query(Plan).filter(Plan.name == "pro").first()
    plan.price = 199
    plan.monthly_price = 199
    db.commit()

    service = BillingService()
    mock_gateway = MagicMock()
    mock_gateway.provider = "razorpay"
    mock_gateway.get_public_key.return_value = "rzp_test_key"
    mock_gateway.client.order.create.return_value = {"id": "order_off_1"}

    with patch.object(service, "_resolve_gateway", return_value=mock_gateway):
        init_res = service.initiate_plan_purchase(
            db=db,
            workspace_id=str(ws.id),
            user_id=str(user.id),
            user_email=user.email,
            user_name=user.full_name,
            plan_key="pro",
            billing_cycle="monthly",
            provider="razorpay",
        )

    assert init_res["amount"] == 19900

    mock_gateway.verify_payment.return_value = {
        "order_id": "order_off_1",
        "payment_id": "pay_off_1",
        "signature": "sig_off_1",
    }
    mock_gateway.fetch_payment.return_value = GatewayPayment(
        provider="razorpay",
        payment_id="pay_off_1",
        amount=19900,
        currency="INR",
        status="captured",
        raw={
            "id": "pay_off_1",
            "amount": 19900,
            "currency": "INR",
            "status": "captured",
            "method": "upi",
            "notes": {"workspace_id": str(ws.id), "plan_key": "pro", "billing_cycle": "monthly"},
        },
    )

    with patch.object(service, "_resolve_gateway", return_value=mock_gateway):
        service.verify_plan_payment(
            db=db,
            workspace_id=str(ws.id),
            user_id=str(user.id),
            plan_key="pro",
            billing_cycle="monthly",
            order_id="order_off_1",
            payment_id="pay_off_1",
            signature="sig_off_1",
            provider="razorpay",
        )

    payment = db.query(Payment).filter(Payment.provider_payment_id == "pay_off_1").first()
    assert payment is not None
    assert Decimal(str(payment.total_amount)) == Decimal("199.00")
    assert Decimal(str(payment.gst_amount)) == Decimal("0.00")
    assert Decimal(str(payment.gst_rate)) == Decimal("0.00")

    invoice = db.query(Invoice).filter(Invoice.payment_id == payment.id).first()
    assert invoice is not None
    assert Decimal(str(invoice.total_amount)) == Decimal("199.00")
    assert Decimal(str(invoice.gst_amount)) == Decimal("0.00")
    assert Decimal(str(invoice.gst_rate)) == Decimal("0.00")

    wcc_preview = WCCService.get_recharge_preview(db=db, workspace_id=ws.id, amount=Decimal("1000.00"))
    assert wcc_preview["gst_enabled"] is False
    assert wcc_preview["gst_amount"] == Decimal("0.00")
    assert wcc_preview["total_amount"] == Decimal("1000.00")

    status = service.get_status(db=db, workspace_id=ws.id)
    assert status["gst_enabled"] is False

    pricing = asyncio.run(get_pricing(db=db))
    assert pricing["gst_enabled"] is False
