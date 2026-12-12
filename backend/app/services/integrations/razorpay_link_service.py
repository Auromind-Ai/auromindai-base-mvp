from __future__ import annotations

import logging
import math
import time
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Optional
from uuid import UUID

import httpx
from sqlalchemy.orm import Session

from app.core.security import to_uuid
from app.models.ai_action import Lead
from app.models.integration import Integration
from app.models.payment_link import PaymentLink
from app.utils.crypto import decrypt_value, encrypt_value

logger = logging.getLogger(__name__)

RAZORPAY_API_BASE = "https://api.razorpay.com/v1"
RAZORPAY_INTEGRATION_TYPE = "razorpay"


def mask_key_id(key_id: Optional[str]) -> Optional[str]:
    if not key_id:
        return None
    raw = str(key_id).strip()
    if len(raw) <= 8:
        return "****" + raw[-4:] if len(raw) >= 4 else "****"
    prefix_end = raw.find("_", 4)
    if prefix_end != -1 and prefix_end + 1 < len(raw) - 4:
        prefix = raw[: prefix_end + 1]
        return f"{prefix}****{raw[-4:]}"
    return f"{raw[:4]}****{raw[-4:]}"


def _clean_phone_for_razorpay(phone: Optional[str]) -> Optional[str]:
    if not phone:
        return None
    digits = "".join(ch for ch in str(phone) if ch.isdigit())
    if len(digits) < 8 or len(digits) > 15:
        return None
    if str(phone).strip().startswith("+"):
        return f"+{digits}"
    if len(digits) == 10:
        return f"+91{digits}"
    return f"+{digits}"


def verify_razorpay_credentials(key_id: str, key_secret: str) -> None:
    """Validate per-workspace Razorpay Key ID & Key Secret against Razorpay API."""
    clean_id = (key_id or "").strip()
    clean_secret = (key_secret or "").strip()
    if not clean_id or not clean_secret:
        raise ValueError("Razorpay Key ID and authentication credential are required.")
    if not clean_id.startswith("rzp_"):
        raise ValueError("Invalid Razorpay Key ID format. It must start with 'rzp_test_' or 'rzp_live_'.")

    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.get(
                f"{RAZORPAY_API_BASE}/payment_links",
                params={"count": 1},
                auth=(clean_id, clean_secret),
            )
    except httpx.RequestError as exc:
        logger.warning(f"[Razorpay] Network error during credential check: {exc}")
        raise RuntimeError("Unable to reach payment gateway to verify credentials. Please try again.") from exc

    if resp.status_code != 200:
        logger.warning(f"[Razorpay] Credential verification rejected with status={resp.status_code}")
        raise ValueError("Invalid Razorpay credentials. Please check your Key ID and authentication details.")


def upsert_razorpay_integration(
    db: Session,
    workspace_id: str | UUID,
    key_id: str,
    key_secret: str,
    webhook_secret: Optional[str] = None,
) -> Integration:
    """Encrypt and store per-workspace Razorpay credentials in integrations table."""
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        raise ValueError("Invalid workspace_id")

    clean_id = key_id.strip()
    enc_key_secret = encrypt_value(key_secret.strip())

    existing_rows = (
        db.query(Integration)
        .filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == RAZORPAY_INTEGRATION_TYPE,
        )
        .order_by(Integration.created_at.asc())
        .all()
    )

    if existing_rows:
        record = existing_rows[0]
        for extra in existing_rows[1:]:
            db.delete(extra)

        record.connected_account_id = clean_id
        record.access_token = enc_key_secret
        if webhook_secret is not None:
            ws_clean = webhook_secret.strip()
            record.refresh_token = encrypt_value(ws_clean) if ws_clean else None
        record.is_active = True
        record.updated_at = datetime.now(timezone.utc)
    else:
        ws_clean = (webhook_secret or "").strip()
        record = Integration(
            workspace_id=ws_uuid,
            integration_type=RAZORPAY_INTEGRATION_TYPE,
            connected_account_id=clean_id,
            access_token=enc_key_secret,
            refresh_token=encrypt_value(ws_clean) if ws_clean else None,
            is_active=True,
        )
        db.add(record)

    db.commit()
    db.refresh(record)
    return record


def get_razorpay_status(db: Session, workspace_id: str | UUID) -> dict[str, Any]:
    """Return non-sensitive connection status for a workspace's Razorpay integration."""
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        return {"connected": False, "key_id_masked": None, "webhook_configured": False}

    record = (
        db.query(Integration)
        .filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == RAZORPAY_INTEGRATION_TYPE,
            Integration.is_active == True,
        )
        .first()
    )
    if not record or not record.connected_account_id or not record.access_token:
        return {"connected": False, "key_id_masked": None, "webhook_configured": False}

    return {
        "connected": True,
        "key_id_masked": mask_key_id(record.connected_account_id),
        "webhook_configured": bool(record.refresh_token),
    }


def disconnect_razorpay(db: Session, workspace_id: str | UUID) -> bool:
    """Deactivate and wipe stored Razorpay credentials for the workspace."""
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        return False

    rows = (
        db.query(Integration)
        .filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == RAZORPAY_INTEGRATION_TYPE,
        )
        .all()
    )
    if not rows:
        return False

    for row in rows:
        row.is_active = False
        row.access_token = None
        row.refresh_token = None
        row.updated_at = datetime.now(timezone.utc)

    db.commit()
    return True


def update_razorpay_webhook_secret(
    db: Session,
    workspace_id: str | UUID,
    webhook_secret: str,
) -> Integration:
    """Encrypt and update the Razorpay Webhook Secret for an already-connected workspace."""
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        raise ValueError("Invalid workspace_id")

    clean_secret = (webhook_secret or "").strip()
    if not clean_secret:
        raise ValueError("Webhook secret is required.")

    record = (
        db.query(Integration)
        .filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == RAZORPAY_INTEGRATION_TYPE,
            Integration.is_active == True,
        )
        .first()
    )
    if not record or not record.connected_account_id or not record.access_token:
        raise RuntimeError("Razorpay is not connected for this workspace.")

    record.refresh_token = encrypt_value(clean_secret)
    record.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(record)
    return record


def get_active_razorpay_credentials(
    db: Session,
    workspace_id: str | UUID,
) -> tuple[str, str, Optional[str]]:
    """Fetch and decrypt per-workspace Razorpay credentials strictly from DB."""
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        raise ValueError("Invalid workspace_id")

    record = (
        db.query(Integration)
        .filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == RAZORPAY_INTEGRATION_TYPE,
            Integration.is_active == True,
        )
        .first()
    )
    if not record or not record.connected_account_id or not record.access_token:
        raise RuntimeError("Razorpay is not connected for this workspace.")

    key_id = record.connected_account_id.strip()
    try:
        key_secret = decrypt_value(record.access_token)
        webhook_secret = decrypt_value(record.refresh_token) if record.refresh_token else None
    except Exception as exc:
        logger.error(f"[Razorpay] Failed to decrypt stored credentials for ws={ws_uuid}: {exc}")
        raise RuntimeError(
            "Stored Razorpay credentials cannot be decrypted. Please disconnect and reconnect Razorpay in Channels settings."
        ) from exc
    return key_id, key_secret, webhook_secret


def create_payment_link(
    db: Session,
    workspace_id: UUID | str,
    amount_inr: float,
    description: str,
    customer_name: Optional[str] = None,
    customer_phone: Optional[str] = None,
    lead_id: Optional[UUID | str] = None,
    conversation_id: Optional[UUID | str] = None,
    customer_email: Optional[str] = None,
    expire_by_minutes: int = 1440,
) -> dict[str, Any]:
    """
    Create a Razorpay Payment Link using the workspace's own connected Razorpay account,
    persist it to payment_links, and update the linked Lead status if present.
    """
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        raise ValueError("Invalid workspace_id")

    try:
        numeric_amount = float(amount_inr)
    except (TypeError, ValueError) as exc:
        raise ValueError("Invalid payment amount.") from exc

    if not math.isfinite(numeric_amount) or numeric_amount < 1.0 or numeric_amount > 10_000_000.0:
        raise ValueError("Payment amount must be between ₹1 and ₹1,00,00,000.")

    amount_paise = int(round(numeric_amount * 100))
    clean_desc = (description or "Payment").strip()[:2048] or "Payment"

    key_id, key_secret, _ = get_active_razorpay_credentials(db, ws_uuid)

    lead_uuid = to_uuid(lead_id) if lead_id else None
    conv_uuid = to_uuid(conversation_id) if conversation_id else None

    if not lead_uuid and conv_uuid:
        lead_obj = (
            db.query(Lead)
            .filter(Lead.workspace_id == ws_uuid, Lead.conversation_id == conv_uuid)
            .first()
        )
        if lead_obj:
            lead_uuid = lead_obj.id

    expire_mins = max(15, int(expire_by_minutes or 1440))
    expire_by_ts = int(time.time()) + expire_mins * 60

    customer_payload: dict[str, str] = {}
    if customer_name and str(customer_name).strip():
        customer_payload["name"] = str(customer_name).strip()[:100]
    cleaned_phone = _clean_phone_for_razorpay(customer_phone)
    if cleaned_phone:
        customer_payload["contact"] = cleaned_phone
    if customer_email and "@" in str(customer_email):
        customer_payload["email"] = str(customer_email).strip()[:150]

    payload: dict[str, Any] = {
        "amount": amount_paise,
        "currency": "INR",
        "description": clean_desc,
        "notify": {"sms": False, "email": False},
        "expire_by": expire_by_ts,
        "notes": {
            "workspace_id": str(ws_uuid),
            "lead_id": str(lead_uuid) if lead_uuid else "",
            "conversation_id": str(conv_uuid) if conv_uuid else "",
        },
    }
    if customer_payload:
        payload["customer"] = customer_payload

    try:
        with httpx.Client(timeout=15.0) as client:
            resp = client.post(
                f"{RAZORPAY_API_BASE}/payment_links",
                json=payload,
                auth=(key_id, key_secret),
            )
    except httpx.RequestError as exc:
        logger.error(f"[Razorpay] Network error creating payment link for ws={ws_uuid}: {exc}")
        raise RuntimeError("Unable to reach Razorpay to create payment link.") from exc

    if resp.status_code not in (200, 201):
        logger.error(
            "[Razorpay] create_payment_link failed ws=%s status=%s body=%s",
            ws_uuid,
            resp.status_code,
            resp.text[:300],
        )
        rzp_desc = None
        try:
            err_json = resp.json()
            rzp_desc = ((err_json.get("error") or {}).get("description") or "").strip()
        except Exception:
            pass
        if rzp_desc:
            raise ValueError(rzp_desc)
        raise RuntimeError(f"Razorpay payment link creation failed (HTTP {resp.status_code}).")

    data = resp.json()
    rzp_link_id = data.get("id")
    short_url = data.get("short_url")
    if not rzp_link_id or not short_url:
        raise RuntimeError("Razorpay response did not include payment link URL or ID.")

    record = PaymentLink(
        workspace_id=ws_uuid,
        lead_id=lead_uuid,
        conversation_id=conv_uuid,
        razorpay_link_id=rzp_link_id,
        short_url=short_url,
        amount=Decimal(str(round(numeric_amount, 2))),
        currency="INR",
        description=clean_desc,
        customer_name=customer_payload.get("name"),
        customer_phone=customer_payload.get("contact") or (str(customer_phone).strip()[:50] if customer_phone else None),
        customer_email=customer_payload.get("email"),
        status="pending",
        expires_at=datetime.fromtimestamp(expire_by_ts, tz=timezone.utc),
    )
    db.add(record)

    if lead_uuid:
        lead_obj = db.query(Lead).filter(Lead.id == lead_uuid, Lead.workspace_id == ws_uuid).first()
        if lead_obj:
            lead_obj.payment_link = short_url
            lead_obj.payment_status = "pending"
            lead_obj.last_activity_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(record)

    return {
        "id": str(record.id),
        "short_url": record.short_url,
        "razorpay_link_id": record.razorpay_link_id,
        "amount": float(record.amount),
        "currency": record.currency,
        "description": record.description,
        "status": record.status,
    }
