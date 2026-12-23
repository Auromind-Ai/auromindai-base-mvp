import json
import logging
import requests
import hmac
import hashlib
import base64
import time
import re
import uuid
from typing import Optional


from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
)
from app.core.config import settings
from app.core.security import to_uuid
from app.core.permissions import has_workspace_permission
from fastapi import status as http_status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from app import schemas
from app.core.security import verify_workspace_access
from app.database import get_db
from app.routers.auth import CurrentUser, get_current_user
from app.models.message import Message
from app.models.conversation import Conversation
from app.models.workspace import Workspace, WorkspaceMember
from app.services.inbox.conversation_service import ConversationService
from app.services.inbox.message_service import MessageService
from app.services.analytics.realtime_service import publish_to_workspace
from app.services.config_service import config_service
from fastapi.encoders import jsonable_encoder

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Unified Inbox"])


def create_media_token(
    media_id: str,
    workspace_id: str,
    expires_in: int = 86400 * 365,
) -> str:
    # Bucket expiration into 1-hour blocks so the token and URL remain identical
    # across frequent polling requests. This enables browser caching and prevents
    # polling loops from retrying failed media every few seconds.
    # Expiration is set to 1 year so media access remains valid whenever a user views chat history.
    now = int(time.time())
    current_bucket = now // 3600
    expires_at = (current_bucket + 24 * 365) * 3600

    payload = f"{media_id}:{workspace_id}:{expires_at}".encode()

    secret = (settings.MEDIA_SIGNING_SECRET or settings.SECRET_KEY or "media-signing-secret-default").encode()
    signature = hmac.new(
        secret,
        payload,
        hashlib.sha256,
    ).digest()

    encoded_payload = base64.urlsafe_b64encode(payload).decode().rstrip("=")
    encoded_signature = base64.urlsafe_b64encode(signature).decode().rstrip("=")

    return f"{encoded_payload}.{encoded_signature}"


def verify_media_token(
    token: str,
    media_id: str,
    workspace_id: str,
) -> bool:
    try:
        encoded_payload, encoded_signature = token.split(".", 1)

        payload = base64.urlsafe_b64decode(
            encoded_payload + "=" * (-len(encoded_payload) % 4)
        )

        signature = base64.urlsafe_b64decode(
            encoded_signature + "=" * (-len(encoded_signature) % 4)
        )

        secret = (settings.MEDIA_SIGNING_SECRET or settings.SECRET_KEY or "media-signing-secret-default").encode()
        expected_signature = hmac.new(
            secret,
            payload,
            hashlib.sha256,
        ).digest()

        if not hmac.compare_digest(
            signature,
            expected_signature,
        ):
            return False

        payload_media_id, payload_workspace_id, expires_at = (
            payload.decode().split(":")
        )

        if payload_media_id != str(media_id):
            return False

        if payload_workspace_id != str(workspace_id):
            return False

        if int(expires_at) < time.time():
            return False

        # Authentic server signature for this media and workspace verified.
        return True

    except Exception:
        return False



def verify_conversation_access(db: Session, current_user, conversation_id: str) -> str:
    conv_uuid = to_uuid(conversation_id)
    conv = None
    if conv_uuid:
        conv = db.query(Conversation).filter(Conversation.id == conv_uuid).first()
    else:
        # Check if conversation_id is phone or placeholder like 
        raw_val = str(conversation_id).replace("whatsapp-", "").strip()
        cleaned = re.sub(r"[^\d+]", "", raw_val)
        if cleaned:
            user_ws_ids = [m.workspace_id for m in db.query(WorkspaceMember.workspace_id).filter(
                WorkspaceMember.user_id == current_user.id,
                WorkspaceMember.is_active == True
            ).all()]
            if user_ws_ids:
                conv = db.query(Conversation).filter(
                    Conversation.workspace_id.in_(user_ws_ids),
                    (Conversation.phone == cleaned) | (Conversation.phone == f"+{cleaned}") | (Conversation.external_id == cleaned)
                ).first()

    if not conv:
        if not conv_uuid and not str(conversation_id).startswith("whatsapp-"):
            raise HTTPException(status_code=400, detail="Invalid conversation ID format")
        raise HTTPException(status_code=404, detail="Conversation not found")
        
    membership = db.query(WorkspaceMember).filter(
        WorkspaceMember.user_id == current_user.id,
        WorkspaceMember.workspace_id == conv.workspace_id
    ).first()
    if not membership:
        raise HTTPException(status_code=403, detail="Access denied to this conversation")

    if getattr(membership, "is_active", True) is False:
        raise HTTPException(status_code=403, detail="Your membership in this workspace has been deactivated.")

    # Check granular permissions:
    can_access = has_workspace_permission(membership.role, membership.permissions, "inbox.conversations")
    if not can_access:
        raise HTTPException(status_code=403, detail="You do not have permission to access inbox conversations.")
        
    return str(conv.workspace_id)


@router.get("/conversations")
def get_conversations(
    workspace_id: str | None = None,
    channel: str | None = None,
    status: str | None = "OPEN",
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    verified_workspace_id = verify_workspace_access(current_user, db, workspace_id)
  
    ws_uuid = to_uuid(verified_workspace_id)

    membership = db.query(WorkspaceMember).filter(
        WorkspaceMember.user_id == current_user.id,
        WorkspaceMember.workspace_id == ws_uuid
    ).first()

    user_role = membership.role if membership else "member"
    user_perms = membership.permissions if membership else {}

    can_access = has_workspace_permission(user_role, user_perms, "inbox.conversations")

    if not can_access:
        raise HTTPException(
            status_code=http_status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access conversations in this workspace."
        )

    return ConversationService.list_conversations(
        db,
        workspace_id=verified_workspace_id,
        channel=channel,
        status=status,
        skip=skip,
        limit=limit,
    )


@router.get("/conversations/counts")
def get_conversation_counts(
    workspace_id: str | None = None,
    channel: str | None = None,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    verified_workspace_id = verify_workspace_access(current_user, db, workspace_id)
    ws_uuid = to_uuid(verified_workspace_id)

    membership = db.query(WorkspaceMember).filter(
        WorkspaceMember.user_id == current_user.id,
        WorkspaceMember.workspace_id == ws_uuid
    ).first()

    user_role = membership.role if membership else "member"
    user_perms = membership.permissions if membership else {}

    can_access = has_workspace_permission(user_role, user_perms, "inbox.conversations")

    if not can_access:
        raise HTTPException(
            status_code=http_status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access conversations in this workspace."
        )

    return ConversationService.get_conversation_counts(
        db,
        workspace_id=verified_workspace_id,
        channel=channel,
    )

@router.get("/conversations/{conversation_id}")
def get_conversation_by_id(
    conversation_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    workspace_id = verify_conversation_access(db, current_user, conversation_id)
    conv = ConversationService.get_conversation_or_404(
        db,
        workspace_id=workspace_id,
        conversation_id=conversation_id,
    )
    return {
        "id": str(conv.id),
        "channel": conv.channel.value.lower() if conv.channel else None,
        "status": conv.status.value.upper() if conv.status else None,
        "workspace_id": str(conv.workspace_id),
    }

@router.get("/conversations/{conversation_id}/customer-profile")
def get_customer_profile(
    conversation_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    workspace_id = verify_conversation_access(db, current_user, conversation_id)
    conv = ConversationService.get_conversation_or_404(
        db,
        workspace_id=workspace_id,
        conversation_id=conversation_id,
    )
    from app.models.ai_action import Lead
    from app.models.message import Message
    from app.models.payment_link import PaymentLink

    lead = db.query(Lead).filter(
        Lead.conversation_id == conv.id
    ).first()
    if not lead and conv.phone:
        lead = db.query(Lead).filter(
            Lead.workspace_id == conv.workspace_id,
            Lead.phone == conv.phone
        ).first()

    total_msgs = db.query(Message).filter(Message.conversation_id == conv.id).count()

    system_tier = "Cold"
    score = 0
    labels = []
    if lead:
        score = getattr(lead, "score", 0) or 0
        if score >= 70:
            system_tier = "Hot"
        elif score >= 40:
            system_tier = "Warm"
        else:
            system_tier = "Cold"

        if getattr(lead, "lead_tier", None):
            system_tier = lead.lead_tier.capitalize()

        if getattr(lead, "is_high_priority", False):
            labels.append("High Priority")
        if score >= 60:
            labels.append("Premium Lead")
        if getattr(lead, "status", None) in ["interested", "contacted", "new"]:
            labels.append("Interested")
        labels.append("Follow Up")
    else:
        labels = ["Interested", "Follow Up"]

    is_conv = (conv.status.value.upper() == "CONVERTED") if conv.status else False
    if lead and getattr(lead, "is_converted", False):
        is_conv = True

    payment_links = (
        db.query(PaymentLink)
        .filter(
            PaymentLink.conversation_id == conv.id,
            PaymentLink.workspace_id == conv.workspace_id,
        )
        .order_by(PaymentLink.created_at.desc())
        .all()
    )

    return {
        "id": str(conv.id),
        "name": (lead.name if lead and lead.name else (conv.contact_name or "Customer")),
        "phone": conv.phone or (lead.phone if lead else "") or "",
        "channel": conv.channel.value.lower() if conv.channel else "whatsapp",
        "system_tier": system_tier,
        "score": score,
        "labels": labels,
        "first_contact": conv.created_at.strftime("%b %d, %Y") if conv.created_at else "Recently",
        "last_contact": conv.last_message_at.strftime("%b %d, %Y %I:%M %p") if conv.last_message_at else "Recently",
        "total_messages": total_msgs,
        "status": conv.status.value.lower() if conv.status else "open",
        "is_converted": is_conv,
        "payment_links": [pl.to_dict() for pl in payment_links],
    }


@router.get("/conversations/{conversation_id}/payment-links")
def get_conversation_payment_links(
    conversation_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    workspace_id = verify_conversation_access(db, current_user, conversation_id)
    conv = ConversationService.get_conversation_or_404(
        db,
        workspace_id=workspace_id,
        conversation_id=conversation_id,
    )
    from app.models.payment_link import PaymentLink

    links = (
        db.query(PaymentLink)
        .filter(
            PaymentLink.conversation_id == conv.id,
            PaymentLink.workspace_id == conv.workspace_id,
        )
        .order_by(PaymentLink.created_at.desc())
        .all()
    )
    return {"payment_links": [pl.to_dict() for pl in links]}


@router.get("/messages/{conversation_id}")
def get_messages(
    conversation_id: str,
    request: Request,
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    before_timestamp: str | None = None,
    before_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    # Handle pending new chat placeholder 
    conv_uuid = to_uuid(conversation_id)
    if not conv_uuid:
        raw_val = str(conversation_id).replace("whatsapp-", "").strip()
        cleaned = re.sub(r"[^\d+]", "", raw_val)
        if cleaned:
            user_ws_ids = [m.workspace_id for m in db.query(WorkspaceMember.workspace_id).filter(
                WorkspaceMember.user_id == current_user.id,
                WorkspaceMember.is_active == True
            ).all()]
            conv = db.query(Conversation).filter(
                Conversation.workspace_id.in_(user_ws_ids),
                (Conversation.phone == cleaned) | (Conversation.phone == f"+{cleaned}") | (Conversation.external_id == cleaned)
            ).first() if user_ws_ids else None

            if conv:
                conversation_id = str(conv.id)
            else:
                # Placeholder chat not yet persisted in database; return empty list cleanly
                return []
        else:
            raise HTTPException(status_code=400, detail="Invalid conversation ID format")

    workspace_id = verify_conversation_access(
        db,
        current_user,
        conversation_id,
    )

    messages = MessageService.list_messages(
        db,
        workspace_id=workspace_id,
        conversation_id=conversation_id,
        skip=skip,
        limit=limit,
        before_timestamp=before_timestamp,
        before_id=before_id,
    )

    # Convert Pydantic / SQLAlchemy / ORM objects
    # into actual JSON response objects before modifying media_url.
    response_messages = jsonable_encoder(messages)

    if isinstance(response_messages, dict):
        response_messages = [response_messages]

    for message in response_messages:
        if not isinstance(message, dict):
            continue

        # Get metadata from serialized response
        metadata = (
            message.get("metadata_json")
            or message.get("metadata")
            or {}
        )

        if isinstance(metadata, str):
            try:
                metadata = json.loads(metadata)
            except json.JSONDecodeError:
                metadata = {}

        if not isinstance(metadata, dict):
            metadata = {}

        # Find media ID
        media_id = (
            metadata.get("media_id")
            or message.get("media_id")
            or ""
        )

        media_id = str(media_id).strip()

        # Find media type
        media_type = (
            message.get("media_type")
            or metadata.get("media_type")
            or metadata.get("message_type")
            or ""
        ).lower()

        # Normalize voice → audio
        if media_type == "voice":
            media_type = "audio"

        if not media_id:
            continue

        if not media_type:
            media_type = "document"

        # Create browser-safe signed URL
        token = create_media_token(
            media_id=media_id,
            workspace_id=str(workspace_id),
        )

        signed_url = (
            f"/api/inbox/media/meta/{media_id}"
            f"?token={token}"
        )

        # IMPORTANT:
        # overwrite serialized response itself
        message["media_url"] = signed_url
        message["media_type"] = media_type

        # Keep mime type available to frontend
        if not message.get("mime_type"):
            mime = metadata.get("mime_type")
            if mime:
                message["mime_type"] = mime

        # Propagate filename/file_name so frontend MessageRenderer shows clean name
        doc_filename = (
            metadata.get("filename")
            or metadata.get("file_name")
            or metadata.get("original_filename")
            or message.get("filename")
        )
        if doc_filename:
            message["filename"] = doc_filename
            message["file_name"] = doc_filename

        # Also update metadata copy if frontend reads meta.media_url
        if isinstance(metadata, dict):
            metadata["media_url"] = signed_url
            metadata["media_type"] = media_type
            if doc_filename:
                metadata["filename"] = doc_filename
                metadata["file_name"] = doc_filename
            message["metadata"] = metadata

    return response_messages


@router.post("/conversations/{conversation_id}/read")
def mark_conversation_as_read(
    conversation_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    workspace_id = verify_conversation_access(db, current_user, conversation_id)
    from app.models.message import Message, SenderType
    db.query(Message).filter(
        Message.conversation_id == conversation_id,
        Message.is_read == False,
        Message.sender_type == SenderType.USER,
    ).update({Message.is_read: True}, synchronize_session=False)
    db.commit()
    return {"status": "success", "conversation_id": conversation_id}


@router.post("/send-reply")
def send_reply(
    data: schemas.SendReply,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    workspace_id = verify_conversation_access(db, current_user, data.conversation_id)
    return MessageService.send_reply(
        db,
        workspace_id=workspace_id,
        conversation_id=data.conversation_id,
        message=data.message,
        metadata=data.metadata,
    )


@router.post("/ai-suggest")
async def ai_suggest(
    data: schemas.AISuggest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    workspace_id = verify_conversation_access(db, current_user, data.conversation_id)
    return await MessageService.generate_ai_suggestion(
        db,
        workspace_id=workspace_id,
        conversation_id=data.conversation_id,
        message=data.message,
    )


@router.post("/conversations/{conversation_id}/close")
def close_conversation(
    conversation_id: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    from datetime import datetime, timezone
    from app.models.ai_action import Lead
    from app.models.lead_scoring import LeadScoreHistory
 
    workspace_id = verify_conversation_access(db, current_user, conversation_id)
    
    # 1. Fetch conversation
    conversation = ConversationService.get_conversation_or_404(
        db,
        workspace_id=workspace_id,
        conversation_id=conversation_id,
    )
    # Update status to CLOSED and record closed_at timestamp
    from app.models.conversation import ConversationStatus
    conversation.status = ConversationStatus.CLOSED
    conversation.closed_at = datetime.now(timezone.utc)
    
    # Clear human takeover state when closing conversation
    from app.models.ai_action import ConversationState
    conv_state = db.query(ConversationState).filter_by(
        conversation_id=conversation.id,
        workspace_id=workspace_id
    ).first()
    if conv_state:
        conv_state.human_takeover = False
    
    # 2. Update associated lead if exists
    lead = (
        db.query(Lead)
        .filter(Lead.conversation_id == conversation.id, Lead.workspace_id == workspace_id)
        .first()
    )
    if lead:
        if not lead.is_converted and lead.status != "converted":
            lead.status = "closed"
            lead.lead_tier = "inactive"
        
        # Add a timeline/history log event
        history_entry = LeadScoreHistory(
            lead_id=lead.id,
            score_before=lead.score or 0,
            score_after=lead.score or 0,
            reason="conversation_closed",
            created_at=datetime.utcnow()
        )
        db.add(history_entry)
        
    db.commit()

    # Realtime pubsub
    try:
       
        publish_to_workspace(
            workspace_id=str(workspace_id),
            event_type="conversation_updated",
            payload={
                "type": "conversation_closed",
                "conversation_id": conversation_id,
            },
            conversation_id=conversation_id,
        )
    except Exception as evt_exc:
        logger.warning(f"Failed to publish conversation_closed event: {evt_exc}")

    return {"status": "success"}


@router.post("/conversations/{conversation_id}/convert")
def convert_conversation(
    conversation_id: str,
    body: schemas.lead_scoring.ConvertLeadRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
):
    from datetime import datetime, timezone
    from app.models.ai_action import Lead
    from app.models.lead_scoring import LeadScoreHistory
    from app.models.conversation import ConversationStatus
    from app.services.crm.lead_scoring_service import recalculate_lead_score
 
    workspace_id = verify_conversation_access(db, current_user, conversation_id)
    
    # 1. Fetch conversation
    conversation = ConversationService.get_conversation_or_404(
        db,
        workspace_id=workspace_id,
        conversation_id=conversation_id,
    )
    # Update status to CONVERTED
    conversation.status = ConversationStatus.CONVERTED
    
    # 2. Get or create associated lead
    lead = (
        db.query(Lead)
        .filter(Lead.conversation_id == conversation.id, Lead.workspace_id == workspace_id)
        .first()
    )
    
    is_new_lead = False
    if not lead:
        from app.services.billing.entitlement_service import EntitlementService
        ent_check = EntitlementService.check_entitlement(db, workspace_id, "lead")
        if not ent_check.get("allowed", True):
            EntitlementService.raise_entitlement_exceeded(
                db, workspace_id, "lead", ent_check.get("limit", 100)
            )
        is_new_lead = True
        lead = Lead(
            workspace_id=workspace_id,
            conversation_id=conversation.id,
            name=conversation.contact_name or conversation.phone or "Unknown Lead",
            phone=conversation.phone,
            source=conversation.channel.value.lower() if conversation.channel else "unknown",
            score=0,
            behavioral_score=0,
            semantic_intent_score=0,
            lead_tier="cold",
        )
        db.add(lead)
        db.flush()

    # Mark lead as converted and save details
    lead.status = "converted"
    lead.is_converted = True
    lead.conversion_amount = body.amount
    lead.converted_product = body.product
    lead.conversion_notes = body.notes
    lead.converted_at = datetime.now(timezone.utc)
    
    # Recalculate lead score
    recalculate_lead_score(lead, db, reason="converted" if not is_new_lead else "created_and_converted", commit=False)

    # 3. Add timeline/history log event
    history_entry = LeadScoreHistory(
        lead_id=lead.id,
        score_before=lead.score or 0,
        score_after=lead.score or 0,
        reason="conversation_converted",
        created_at=datetime.now(timezone.utc)
    )
    db.add(history_entry)
        
    db.commit()

    if is_new_lead:
        try:
            from app.core.event_bus import emit_event
            emit_event(
                event_name="lead.created",
                payload={
                    "lead_id": str(lead.id),
                    "lead_name": lead.name or lead.phone or "New Lead",
                    "lead_email": getattr(lead, "email", None) or lead.phone or "N/A",
                    "lead_phone": lead.phone or "N/A",
                    "source": (lead.source or "web").upper(),
                    "assigned_agent": getattr(lead, "assigned_to", None) or "Unassigned",
                    "workspace_id": str(workspace_id)
                },
                workspace_id=workspace_id,
                idempotency_key=f"lead_created:{lead.id}",
                db=db
            )
        except Exception as evt_exc:
            logger.warning(f"Failed to emit lead.created event: {evt_exc}")

    # Realtime pubsub (Task 7)
    from app.services.analytics.realtime_service import publish_to_workspace
    publish_to_workspace(
        workspace_id=str(workspace_id),
        event_type="lead.converted",
        payload={
            "type": "lead_converted",
            "conversation_id": conversation_id,
            "lead_id": str(lead.id),
            "amount": float(lead.conversion_amount) if lead.conversion_amount is not None else None,
            "product": lead.converted_product,
        },
        conversation_id=conversation_id,
    )

    return {
        "status": "success",
        "conversation_status": "CONVERTED",
        "lead_id": str(lead.id)
    }

from app.services.inbox.meta_media_service import MetaMediaService, FAILED_META_MEDIA_CACHE

@router.get("/media/meta/{media_id}")
@router.get("/inbox/media/meta/{media_id}")
@router.get("/api/inbox/media/meta/{media_id}")
def get_meta_media(
    media_id: str,
    request: Request,
    token: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    # Basic validation
    media_id = media_id.strip()

    if not media_id:
        raise HTTPException(
            status_code=400,
            detail="Media ID is required",
        )

    try:
        message = (
            db.query(Message)
            .join(
                Conversation,
                Conversation.id == Message.conversation_id,
            )
            .filter(
                Message.metadata_json.contains(media_id),
            )
            .first()
        )

        if not message:
            raise HTTPException(
                status_code=404,
                detail="Media not found",
            )

        # Get conversation
        conversation = (
            db.query(Conversation)
            .filter(Conversation.id == message.conversation_id)
            .first()
        )

        if not conversation:
            raise HTTPException(
                status_code=404,
                detail="Conversation associated with media not found",
            )

        # Get workspace
        workspace = (
            db.query(Workspace)
            .filter(Workspace.id == conversation.workspace_id)
            .first()
        )

        if not workspace:
            raise HTTPException(
                status_code=404,
                detail="Workspace not found",
            )

        is_authorized = False
        if token and verify_media_token(
            token=token,
            media_id=media_id,
            workspace_id=str(workspace.id),
        ):
            is_authorized = True
        else:
            # Check user session or authorization header from request
            auth_header = request.headers.get("authorization") or request.cookies.get("access_token")
            if auth_header:
                try:
                    from app.routers.auth import decode_token
                    raw_token = auth_header.replace("Bearer ", "").strip()
                    payload = decode_token(raw_token)
                    user_id = payload.get("sub") or payload.get("user_id")
                    if user_id:
                        member = db.query(WorkspaceMember).filter(
                            WorkspaceMember.workspace_id == workspace.id,
                            WorkspaceMember.user_id == user_id,
                            WorkspaceMember.is_active == True
                        ).first()
                        if member:
                            is_authorized = True
                except Exception:
                    pass

        if not is_authorized:
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired media token",
            )

        # Parse metadata_json
        metadata = message.metadata_json or {}
        if isinstance(metadata, str):
            try:
                metadata = json.loads(metadata)
            except json.JSONDecodeError:
                metadata = {}
        if not isinstance(metadata, dict):
            metadata = {}

        # 1. Fast path: check persistent storage/local cache first
        cached_bytes, cached_mime, stored_path = MetaMediaService.get_cached_media(
            workspace_id=workspace.id,
            media_id=media_id,
            message=message,
            db=db,
        )

        # Fallback: direct MediaFile record lookup for UUID media uploaded via /upload
        mf_direct = None
        if not cached_bytes:
            try:
                media_uuid = uuid.UUID(media_id)
            except ValueError:
                media_uuid = None
            if media_uuid:
                from app.models.media import MediaFile
                from app.services.storage.service import get_storage
                mf_direct = db.query(MediaFile).filter(
                    MediaFile.id == media_uuid,
                    MediaFile.workspace_id == workspace.id,
                ).first()
                if mf_direct and mf_direct.file_path:
                    try:
                        cached_bytes = get_storage().get_file_bytes(mf_direct.file_path)
                        cached_mime = mf_direct.mime_type or cached_mime or metadata.get("mime_type")
                    except Exception as storage_exc:
                        logger.warning("Direct MediaFile storage read failed for %s: %s", media_id, storage_exc)

        # Resolve clean display filename
        filename = (
            metadata.get("filename")
            or metadata.get("file_name")
            or metadata.get("original_filename")
            or (mf_direct.original_filename if mf_direct else None)
        )
        if not filename:
            from app.models.media import MediaFile
            mf = db.query(MediaFile).filter(
                MediaFile.workspace_id == workspace.id,
                MediaFile.file_path.contains(media_id)
            ).first()
            if mf and mf.original_filename and not mf.original_filename.startswith("meta_"):
                filename = mf.original_filename

        from app.services.inbox.meta_media_service import MIME_EXTENSION_MAP
        resolved_mime = cached_mime or metadata.get("mime_type") or "application/octet-stream"
        ext = MIME_EXTENSION_MAP.get(resolved_mime, "")
        if not filename:
            filename = f"document_{media_id}{ext}" if ext else f"document_{media_id}"

        if cached_bytes:
            return Response(
                content=cached_bytes,
                media_type=cached_mime or "application/octet-stream",
                headers={
                    "Cache-Control": "public, max-age=31536000, immutable",
                    "Accept-Ranges": "bytes",
                    "Content-Length": str(len(cached_bytes)),
                    "Content-Disposition": f'inline; filename="{filename}"',
                },
            )

        # 2. Negative cache check
        if FAILED_META_MEDIA_CACHE.get(media_id, 0) > time.time():
            raise HTTPException(
                status_code=404,
                detail="Meta media expired or unavailable",
            )

        # 3. Download from Meta, store persistently, and return
        file_bytes, mime_type, stored_path = MetaMediaService.download_and_store_meta_media(
            workspace_id=workspace.id,
            media_id=media_id,
            message_id=message.id,
            mime_type=metadata.get("mime_type"),
            media_type=metadata.get("media_type"),
            original_filename=filename,
            db=db,
        )

        if not file_bytes:
            raise HTTPException(
                status_code=404,
                detail="Meta media expired or unavailable",
            )

        return Response(
            content=file_bytes,
            media_type=mime_type or "application/octet-stream",
            headers={
                "Cache-Control": "public, max-age=31536000, immutable",
                "Accept-Ranges": "bytes",
                "Content-Length": str(len(file_bytes)),
                "Content-Disposition": f'inline; filename="{filename}"',
            },
        )

    except HTTPException:
        raise
    except Exception as exc:
        logger.exception(
            "Unexpected error while serving Meta media %s: %s",
            media_id,
            exc,
        )
        raise HTTPException(
            status_code=500,
            detail="Failed to retrieve media",
        )


# In-memory TTL cache for Instagram contact avatars: {conv_id: (bytes, mime_type, expires_at)}
_IG_AVATAR_CACHE: dict[str, tuple[bytes, str, float]] = {}
_IG_AVATAR_NEG_CACHE: dict[str, float] = {}
_IG_AVATAR_TTL_SECONDS = 3600
_IG_AVATAR_NEG_TTL_SECONDS = 300
_IG_AVATAR_CACHE_MAX = 500


from urllib.parse import urlparse


def _is_allowed_ig_avatar_url(url: str) -> bool:
    """Allow only HTTPS URLs hosted on Meta/Instagram CDN domains."""
    if not url:
        return False
    try:
        parsed = urlparse(url)
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower().rstrip(".")
    return (
        host == "cdninstagram.com"
        or host.endswith(".cdninstagram.com")
        or host == "fbcdn.net"
        or host.endswith(".fbcdn.net")
    )


def _fetch_image_bytes(url: str, max_redirects: int = 3) -> tuple[Optional[bytes], Optional[str]]:
    """Fetch image bytes from a validated Instagram/Meta CDN URL without blind redirects."""
    current_url = url
    for _ in range(max_redirects + 1):
        if not _is_allowed_ig_avatar_url(current_url):
            return None, None
        try:
            res = requests.get(current_url, timeout=8, allow_redirects=False)
        except Exception as exc:
            logger.debug("Instagram avatar fetch failed for %s: %s", current_url[:80], exc)
            return None, None

        if res.status_code in (301, 302, 303, 307, 308):
            location = res.headers.get("location")
            if not location:
                return None, None
            current_url = location
            continue

        if res.status_code == 200 and res.content:
            ctype = (res.headers.get("content-type") or "").split(";")[0].strip().lower()
            if ctype.startswith("image/") or not ctype:
                return res.content, ctype or "image/jpeg"
        return None, None
    return None, None


@router.get("/instagram/avatar/{conversation_id}")
@router.get("/inbox/instagram/avatar/{conversation_id}")
@router.get("/api/inbox/instagram/avatar/{conversation_id}")
def get_instagram_avatar(
    conversation_id: str,
    token: Optional[str] = Query(None),
    db: Session = Depends(get_db),
):
    """Serve an Instagram contact's profile picture, auto-refreshing expired Meta CDN URLs."""
    conv_uuid = to_uuid(conversation_id)
    if not conv_uuid:
        raise HTTPException(status_code=400, detail="Invalid conversation ID")

    conv = db.query(Conversation).filter(Conversation.id == conv_uuid).first()
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    if not token or not verify_media_token(token, str(conv.id), str(conv.workspace_id)):
        raise HTTPException(status_code=403, detail="Invalid or expired avatar token")

    cache_key = str(conv.id)
    now = time.time()

    cached = _IG_AVATAR_CACHE.get(cache_key)
    if cached and now < cached[2]:
        return Response(
            content=cached[0],
            media_type=cached[1],
            headers={"Cache-Control": "private, max-age=3600"},
        )

    neg_until = _IG_AVATAR_NEG_CACHE.get(cache_key)
    if neg_until and now < neg_until:
        raise HTTPException(status_code=404, detail="Avatar not available")

    # 1. Try existing stored profile_pic URL first
    img_bytes, mime = _fetch_image_bytes(getattr(conv, "profile_pic", None) or "")

    # 2. If missing or expired (403/404), refresh from Instagram Graph API
    if not img_bytes and conv.external_id:
        workspace = db.query(Workspace).filter(Workspace.id == conv.workspace_id).first()
        if workspace:
            from app.services.inbox.webhook_service import WebhookService
            profile = None
            try:
                profile = WebhookService._fetch_instagram_profile(workspace, conv.external_id)
            except Exception as exc:
                logger.warning("Instagram profile refresh failed for %s: %s", conv.external_id, exc)

            if isinstance(profile, dict):
                fresh_pic = profile.get("profile_pic")
                fresh_name = profile.get("contact_name")

                if fresh_pic:
                    img_bytes, mime = _fetch_image_bytes(fresh_pic)
                    if img_bytes:
                        conv.profile_pic = fresh_pic
                        if fresh_name and (not conv.contact_name or conv.contact_name == conv.external_id):
                            conv.contact_name = fresh_name
                        try:
                            db.commit()
                        except Exception:
                            db.rollback()

    if not img_bytes:
        _IG_AVATAR_NEG_CACHE[cache_key] = now + _IG_AVATAR_NEG_TTL_SECONDS
        raise HTTPException(status_code=404, detail="Avatar not available")

    if len(_IG_AVATAR_CACHE) >= _IG_AVATAR_CACHE_MAX:
        _IG_AVATAR_CACHE.clear()
    _IG_AVATAR_CACHE[cache_key] = (img_bytes, mime or "image/jpeg", now + _IG_AVATAR_TTL_SECONDS)

    return Response(
        content=img_bytes,
        media_type=mime or "image/jpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )
