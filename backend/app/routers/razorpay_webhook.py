import hashlib
import hmac
import json
import logging
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session

from app.core.security import to_uuid
from app.database import get_db
from app.models.ai_action import Lead
from app.models.conversation import Conversation
from app.models.integration import Integration
from app.models.payment_link import PaymentLink
from app.services.integrations.razorpay_link_service import RAZORPAY_INTEGRATION_TYPE
from app.utils.crypto import decrypt_value

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/webhooks/razorpay", tags=["razorpay_webhooks"])
alias_router = APIRouter(prefix="/webhooks/razorpay", tags=["razorpay_webhooks"])


def _format_inr_amount(amount_val) -> str:
    try:
        num = float(amount_val)
        if num.is_integer():
            return f"{int(num)}"
        return f"{num:.2f}"
    except (TypeError, ValueError):
        return str(amount_val)


@router.post("/payment-link/{workspace_id}")
@alias_router.post("/payment-link/{workspace_id}")
async def handle_razorpay_payment_link_webhook(
    workspace_id: str,
    request: Request,
    x_razorpay_signature: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    """
    Per-workspace Razorpay Payment Link webhook handler.
    Strictly uses the workspace's own encrypted webhook secret (never global .env).
    """
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        raise HTTPException(status_code=400, detail="Invalid workspace_id")

    if not x_razorpay_signature:
        raise HTTPException(status_code=400, detail="Missing X-Razorpay-Signature header")

    raw_body = await request.body()

    integration = (
        db.query(Integration)
        .filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == RAZORPAY_INTEGRATION_TYPE,
            Integration.is_active == True,
        )
        .first()
    )
    if not integration or not integration.refresh_token:
        logger.warning(
            "[RazorpayWebhook] Webhook secret not configured for ws=%s; add Webhook Secret in Channels -> Razorpay.",
            ws_uuid,
        )
        raise HTTPException(
            status_code=400,
            detail="Razorpay webhook secret is not configured for this workspace. Please save your Webhook Secret in Channels -> Razorpay settings.",
        )

    try:
        webhook_secret = decrypt_value(integration.refresh_token).strip()
    except Exception as exc:
        logger.error(f"[RazorpayWebhook] Failed to decrypt webhook secret for ws={ws_uuid}: {exc}")
        raise HTTPException(status_code=500, detail="Failed to verify workspace webhook configuration")

    expected_sig = hmac.new(
        webhook_secret.encode("utf-8"),
        raw_body,
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(expected_sig, x_razorpay_signature.strip()):
        logger.warning(f"[RazorpayWebhook] Signature mismatch for ws={ws_uuid}")
        raise HTTPException(status_code=401, detail="Invalid webhook signature")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON payload")

    event = (payload.get("event") or "").strip()
    if event not in {"payment_link.paid", "payment_link.expired", "payment_link.cancelled"}:
        return {"status": "ignored", "event": event}

    plink_entity = ((payload.get("payload") or {}).get("payment_link") or {}).get("entity") or {}
    razorpay_link_id = plink_entity.get("id")
    if not razorpay_link_id:
        return {"status": "ignored", "event": event, "reason": "missing_payment_link_id"}

    payment_link = (
        db.query(PaymentLink)
        .filter(
            PaymentLink.razorpay_link_id == razorpay_link_id,
            PaymentLink.workspace_id == ws_uuid,
        )
        .with_for_update()
        .first()
    )
    if not payment_link:
        logger.info(f"[RazorpayWebhook] PaymentLink not found for link_id={razorpay_link_id} ws={ws_uuid}")
        return {"status": "ignored", "event": event, "reason": "payment_link_not_found"}

    # Idempotency check: never process a second time or send duplicate customer messages
    if payment_link.status == "paid":
        return {"status": "duplicate", "event": event, "razorpay_link_id": razorpay_link_id}

    now_utc = datetime.now(timezone.utc)
    transitioned_to_paid = False

    if event == "payment_link.paid":
        payment_entity = ((payload.get("payload") or {}).get("payment") or {}).get("entity") or {}
        payment_link.status = "paid"
        payment_link.paid_at = now_utc
        if payment_entity.get("id"):
            payment_link.razorpay_payment_id = payment_entity.get("id")
        payment_link.updated_at = now_utc
        transitioned_to_paid = True
    elif event == "payment_link.expired" and payment_link.status == "pending":
        payment_link.status = "expired"
        payment_link.updated_at = now_utc
    elif event == "payment_link.cancelled" and payment_link.status == "pending":
        payment_link.status = "cancelled"
        payment_link.updated_at = now_utc

    # Update associated Lead (using existing Lead payment columns + scoring history)
    lead = None
    if payment_link.lead_id:
        lead = (
            db.query(Lead)
            .filter(Lead.id == payment_link.lead_id, Lead.workspace_id == ws_uuid)
            .first()
        )
    elif payment_link.conversation_id:
        lead = (
            db.query(Lead)
            .filter(
                Lead.conversation_id == payment_link.conversation_id,
                Lead.workspace_id == ws_uuid,
            )
            .first()
        )

    if lead:
        lead.payment_status = payment_link.status
        lead.payment_link = payment_link.short_url
        lead.last_activity_at = now_utc
        if transitioned_to_paid:
            if lead.conversion_amount is None:
                lead.conversion_amount = payment_link.amount
            try:
                from app.services.crm.lead_scoring_service import recalculate_lead_score
                recalculate_lead_score(lead, db, reason="payment_received", commit=False)
            except Exception as score_err:
                logger.warning(f"[RazorpayWebhook] Lead score recalculation notice: {score_err}")

    if transitioned_to_paid:
        try:
            from app.core.event_bus import emit_event
            emit_event(
                event_name="payment_link.paid",
                payload={
                    "workspace_id": str(ws_uuid),
                    "payment_link_id": str(payment_link.id),
                    "razorpay_link_id": razorpay_link_id,
                    "amount": float(payment_link.amount),
                    "short_url": payment_link.short_url,
                    "lead_id": str(lead.id) if lead else None,
                    "conversation_id": str(payment_link.conversation_id) if payment_link.conversation_id else None,
                },
                workspace_id=ws_uuid,
                idempotency_key=f"rzp_paid:{razorpay_link_id}",
                db=db,
            )
        except Exception as evt_err:
            logger.warning(f"[RazorpayWebhook] Event emit notice: {evt_err}")

    # Persist status update before attempting outbound notification
    db.commit()
    db.refresh(payment_link)

    # Notify customer via channel if paid & conversation exists (never fail webhook on channel errors)
    if transitioned_to_paid and payment_link.conversation_id:
        try:
            conv = (
                db.query(Conversation)
                .filter(
                    Conversation.id == payment_link.conversation_id,
                    Conversation.workspace_id == ws_uuid,
                )
                .first()
            )
            if conv:
                from app.services.inbox.message_service import MessageService

                amt_str = _format_inr_amount(payment_link.amount)
                confirm_msg = f"✅ Payment of ₹{amt_str} received! Thank you."
                MessageService.send_reply(
                    db=db,
                    workspace_id=str(ws_uuid),
                    conversation_id=str(conv.id),
                    message=confirm_msg,
                    metadata={
                        "source": "payment_webhook",
                        "payment_link_id": str(payment_link.id),
                        "razorpay_link_id": razorpay_link_id,
                        "amount": float(payment_link.amount),
                    },
                    is_ai_reply=True,  # Prevents _trigger_human_takeover from pausing AI
                )
        except Exception as notify_err:
            logger.warning(
                "[RazorpayWebhook] Customer confirmation send failed for link=%s conv=%s: %s",
                razorpay_link_id,
                payment_link.conversation_id,
                notify_err,
            )

    # Broadcast realtime status update to Inbox UI
    try:
        from app.services.analytics.realtime_service import (
            EventType,
            publish_to_workspace,
            publish_to_workspace_conversation,
        )

        event_payload = {
            "workspace_id": str(ws_uuid),
            "conversation_id": str(payment_link.conversation_id) if payment_link.conversation_id else None,
            "payment_link": payment_link.to_dict(),
        }
        publish_to_workspace(
            workspace_id=str(ws_uuid),
            event_type=EventType.CONVERSATION_UPDATED,
            payload=event_payload,
        )
        if payment_link.conversation_id:
            publish_to_workspace_conversation(
                workspace_id=str(ws_uuid),
                conversation_id=str(payment_link.conversation_id),
                event_type=EventType.CONVERSATION_UPDATED,
                payload=event_payload,
            )
    except Exception as rt_err:
        logger.debug(f"[RazorpayWebhook] Realtime broadcast notice: {rt_err}")

    return {
        "status": "processed",
        "event": event,
        "razorpay_link_id": razorpay_link_id,
        "payment_status": payment_link.status,
    }
