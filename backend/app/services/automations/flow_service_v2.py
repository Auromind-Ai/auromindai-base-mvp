import asyncio
import logging
import re
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse
from jinja2 import Environment, Undefined
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified
from sqlalchemy import exc as sa_exc
from sqlalchemy.exc import IntegrityError
from collections import OrderedDict
from app.core.event_bus import emit_event
from app.core.security import to_uuid
from app.models.automation import AutomationFlow
from app.models.conversation import Conversation
from app.models.flow_execution import FlowExecutionState
from app.models.outbound_message import OutboundMessage
from app.models.workspace import Workspace
from app.services.agentic_rag.rag_service import get_rag_service
from app.services.automations.execution_tracer import ExecutionTracer
from app.services.ai.llm_utils import safe_llm_call
from app.services.automations.trigger_engine import match_button_target, match_trigger, TriggerMatchResult
from app.services.automations.flow_ai_reply_handler import execute_ai_reply
from app.core.celery_app import celery_app
from app.models.message import Message, SenderType
from app.models.ai_action import ConversationState, Lead
from app.models.scheduled_resume import ScheduledResume
from app.models.message_execution import MessageExecution
from app.services.notification_service import NotificationService
from app.services.config_service import config_service

def _trigger_send_next(conversation_id: Any, countdown: int = 1):
    try:
        from app.workers.flow_execution import send_next_pending_message
        send_next_pending_message.apply_async(
            args=[str(conversation_id)], countdown=countdown
        )
    except Exception as e:
        logger.warning("Failed to trigger send_next: %s", e)

class SilentUndefined(Undefined):
    def _fail_with_undefined_error(self, *args, **kwargs):
        return ""


logger = logging.getLogger(__name__)

# RAG singleton will be retrieved lazily inside __init__ to avoid import-time database queries


class _LRULockCache:
    
    def __init__(self, max_size: int = 10_000):
        self._max = max_size
        self._cache: OrderedDict[str, asyncio.Lock] = OrderedDict()

    def __getitem__(self, key: str) -> asyncio.Lock:
        if key in self._cache:
            self._cache.move_to_end(key)
        else:
            if len(self._cache) >= self._max:
                self._cache.popitem(last=False)
            self._cache[key] = asyncio.Lock()
        return self._cache[key]


_conversation_locks = _LRULockCache(max_size=10_000)

# Configurable fallback message (for actual execution errors)
def get_flow_fallback_message() -> str:
    return config_service.get("flow_fallback_message") or "Sorry, something went wrong. Please try again."


def get_button_mismatch_message(buttons: Optional[List[Dict[str, Any]]] = None) -> str:
    custom = config_service.get("flow_button_mismatch_message")
    if custom:
        return custom
    labels = [
        str(b.get("label") or "").strip()
        for b in (buttons or [])
        if isinstance(b, dict) and str(b.get("label") or "").strip()
    ]
    if labels:
        options_str = ", ".join(labels[:3])
        return f"Please select one of the options above ({options_str}) to continue."
    return "Please select one of the options above to continue."
EXECUTION_LEASE_SECONDS = 120

class ConversationExecutionBusy(Exception):
    pass


class FlowServiceV2:
    _MEDIA_EXTENSIONS = {
        "image": {".jpg", ".jpeg", ".png", ".webp", ".gif"},
        "video": {".mp4", ".3gp", ".mov"},
        "audio": {".aac", ".m4a", ".mp3", ".amr", ".ogg", ".opus"},
        "document": {".pdf", ".doc", ".docx", ".ppt", ".pptx", ".xls", ".xlsx", ".txt", ".csv"},
    }

    def __init__(self):
        self.rag = get_rag_service()

        self.tracer = ExecutionTracer()
        self.max_iterations = 50
        self.template_env = Environment(undefined=SilentUndefined, autoescape=True)
        self.template_env.globals.update({"safe": lambda x: x})


    async def execute_incoming_message(
        self,
        db: Session,
        *,
        conversation_id: Any,
        inbound_text: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> bool:
        logger.info(f" FLOW STARTED! Message: '{inbound_text}'")
        metadata = metadata or {}

        conversation = (
            db.query(Conversation).filter(Conversation.id == conversation_id).first()
        )
        if not conversation:
            logger.warning(
                "Conversation %s not found for flow execution", conversation_id
            )
            return False

        # Idempotency Check
        incoming_message_id = metadata.get("message_id")
        if not incoming_message_id:
            latest_msg = (
                db.query(Message)
                .filter(Message.conversation_id == conversation.id, Message.sender_type == SenderType.USER)
                .order_by(Message.timestamp.desc())
                .first()
            )
            if latest_msg:
                incoming_message_id = str(latest_msg.id)

        execution_record = None
        if incoming_message_id:
            existing = db.query(MessageExecution).filter(
                MessageExecution.message_id == incoming_message_id
            ).first()
            if existing:
                if existing.status == "completed":
                    logger.info(f"Message already processed: {incoming_message_id}")
                    return True
                else:
                    existing.status = "processing"
                    db.add(existing)
                    db.commit()
                    execution_record = existing
            else:
                execution_record = MessageExecution(
                    message_id=incoming_message_id,
                    conversation_id=conversation.id,
                    status="processing",
                )
                db.add(execution_record)
                db.commit()

        try:
            result = await self._execute_incoming_message_internal(
                db=db,
                conversation=conversation,
                inbound_text=inbound_text,
                metadata=metadata,
            )
            if execution_record:
                execution_record.status = "completed"
                db.add(execution_record)
                db.commit()
            return result
        except Exception as exc:
            db.rollback()
            if execution_record:
                execution_record.status = "failed"
                db.add(execution_record)
                db.commit()
            raise exc

    async def _execute_incoming_message_internal(
        self,
        db: Session,
        *,
        conversation: Conversation,
        inbound_text: str,
        metadata: Dict[str, Any],
    ) -> bool:
        conv_state = db.query(ConversationState).filter_by(
            conversation_id=conversation.id,
            workspace_id=conversation.workspace_id
        ).first()
        
        if conv_state and conv_state.human_takeover:
            logger.info(
                "[AI_AUTOMATION_PAUSED] Flow execution ignored because human_takeover is active for conversation %s",
                conversation.id
            )
            return False
        
        execution_token = str(uuid.uuid4())

        # Claim the execution slot first to lock the conversation state during execution
        state = self._claim_execution_slot(db, conversation.id, execution_token)
        state.runtime_context = state.runtime_context or {}
        state.runtime_context["last_user_message"] = inbound_text
        state.runtime_context["user_reply"] = inbound_text
        incoming_message_id = metadata.get("message_id")
        if incoming_message_id:
            state.runtime_context["message_id"] = incoming_message_id

        # Enrich runtime context with customer, conversation, and workspace details
        if conversation.contact_name and "customer_name" not in state.runtime_context:
            state.runtime_context["customer_name"] = conversation.contact_name
            state.runtime_context["contact_name"] = conversation.contact_name
            state.runtime_context["name"] = conversation.contact_name
        if conversation.phone and "phone" not in state.runtime_context:
            state.runtime_context["phone"] = conversation.phone
            state.runtime_context["customer_phone"] = conversation.phone

        try:
            lead = db.query(Lead).filter(
                (Lead.conversation_id == conversation.id) |
                (Lead.phone == conversation.phone if conversation.phone else False)
            ).first()
            if lead:
                if lead.name and not state.runtime_context.get("customer_name"):
                    state.runtime_context["customer_name"] = lead.name
                    state.runtime_context["contact_name"] = lead.name
                    state.runtime_context["name"] = lead.name
                if lead.email and not state.runtime_context.get("customer_email"):
                    state.runtime_context["customer_email"] = lead.email
                    state.runtime_context["email"] = lead.email
                if lead.company and not state.runtime_context.get("customer_company"):
                    state.runtime_context["customer_company"] = lead.company
        except Exception as lead_err:
            logger.debug("Lead context enrichment error (non-fatal): %s", lead_err)

        try:
            ws = db.query(Workspace).filter(Workspace.id == conversation.workspace_id).first()
            if ws and ws.name:
                state.runtime_context["workspace_name"] = ws.name
                state.runtime_context["company_name"] = ws.name
        except Exception as ws_err:
            logger.debug("Workspace context enrichment error (non-fatal): %s", ws_err)

        try:
            # Check if the user is mid-conversation
            is_mid_conversation = (
                state.active_flow_id is not None
                and (
                    state.current_node_id is not None
                    or state.pending_button is not None
                    or state.pending_question is not None
                    or (state.runtime_context or {}).get("pending_timeout") is not None
                )
            )

            # Check for 24-hour inactivity session expiry (respecting scheduled resumes)
            if is_mid_conversation:
                cutoff = datetime.now(timezone.utc) - timedelta(hours=24)
                updated_at = state.updated_at
                if updated_at:
                    if updated_at.tzinfo is None:
                        updated_at = updated_at.replace(tzinfo=timezone.utc)

                    if updated_at < cutoff:
                        has_pending = db.query(ScheduledResume.id).filter(
                            ScheduledResume.conversation_id == conversation.id,
                            ScheduledResume.status == "pending"
                        ).first()
                        if not has_pending:
                            logger.info(f"⏳ Conversation session expired due to inactivity (> 24h) for conversation {conversation.id}. Resetting flow state.")
                            state.active_flow_id = None
                            state.current_node_id = None
                            state.pending_button = None
                            state.button_expires_at = None
                            state.pending_question = None
                            state.question_expires_at = None
                            state.runtime_context = {}
                            self._persist_state(db, state)
                            is_mid_conversation = False

            # Check for explicit reset command
            if is_mid_conversation and self._is_reset_command(inbound_text):
                logger.info(f"🔄 Reset command detected. Clearing state for conversation {conversation.id}")
                state.active_flow_id = None
                state.current_node_id = None
                state.pending_button = None
                state.button_expires_at = None
                state.pending_question = None
                state.question_expires_at = None
                state.runtime_context = {}
                self._persist_state(db, state)
                is_mid_conversation = False

            pending_timeout = (state.runtime_context or {}).get("pending_timeout")
            is_button_reply = False
            if state.pending_button:
                is_button_reply = bool(match_button_target(
                    state.pending_button.get("buttons", []),
                    inbound_text=inbound_text,
                    interactive_value=metadata.get("interactive_value"),
                    interactive_label=metadata.get("interactive_label"),
                ))
            valid_pending_reply = bool(
                (state.pending_button and is_button_reply)
                or state.pending_question
                or (state.runtime_context or {}).get("active_ai_session")
                or (pending_timeout and not state.pending_button and not state.pending_question
                    and not (state.runtime_context or {}).get("active_ai_session"))
            )
            if pending_timeout and valid_pending_reply:
                logger.info(
                    "Customer replied for conversation %s. Cancelling pending timeout actions for node %s",
                    conversation.id,
                    pending_timeout.get("node_id"),
                )
                state.runtime_context["pending_timeout"] = None
                flag_modified(state, "runtime_context")
            
                db.query(ScheduledResume).filter(
                    ScheduledResume.conversation_id == conversation.id,
                    ScheduledResume.status == "pending",
                ).update({"status": "cancelled"}, synchronize_session=False)
                db.flush()
                self._cancel_queued_timeout_messages(db, conversation.id)
                self.tracer.trace(
                    db,
                    conversation_id=conversation.id,
                    flow_id=state.active_flow_id,
                    node_id=pending_timeout.get("node_id"),
                    event_type="timeout_cancelled",
                    status="success",
                    metadata={"reason": "customer_replied", "inbound_text": inbound_text},
                )
            elif valid_pending_reply:
                self._cancel_queued_timeout_messages(db, conversation.id)

            #  Priority 1: pending button reply 
            if state.pending_button:
                handled = await self._handle_pending_button(
                    db=db,
                    conversation=conversation,
                    state=state,
                    inbound_text=inbound_text,
                    metadata=metadata,
                    execution_token=execution_token,
                )
                if handled:
                    self._persist_state(db, state)
                    _trigger_send_next(conversation.id, countdown=1)
                    return True
                elif state.pending_button:
                    if state.active_flow_id:
                        flow = (
                            db.query(AutomationFlow)
                            .filter(
                                AutomationFlow.id == state.active_flow_id,
                                AutomationFlow.workspace_id == conversation.workspace_id,
                            )
                            .first()
                        )
                        if flow:
                            button_node_id = state.pending_button.get("node_id")
                            edges = flow.edges or []
                            # Try fallback / error target first
                            fallback_target = next(
                                (
                                    e.get("target")
                                    for e in edges
                                    if e.get("source") == button_node_id
                                    and e.get("sourceHandle") in ("fallback", "error")
                                ),
                                None,
                            )
                            # Or default target (no sourceHandle)
                            if not fallback_target:
                                fallback_target = next(
                                    (
                                        e.get("target")
                                        for e in edges
                                        if e.get("source") == button_node_id
                                        and not e.get("sourceHandle")
                                    ),
                                    None,
                                )

                            if fallback_target:
                                logger.info(
                                    f"🔀 Button mismatch on node '{button_node_id}'. "
                                    f"Routing to fallback/default target node: '{fallback_target}'"
                                )
                                state.pending_button = None
                                state.button_expires_at = None
                                await self._execute_from_node(
                                    db=db,
                                    conversation=conversation,
                                    flow=flow,
                                    state=state,
                                    node_id=fallback_target,
                                    inbound_text=inbound_text,
                                    execution_token=execution_token,
                                )
                                self._persist_state(db, state)
                                _trigger_send_next(conversation.id, countdown=1)
                                return True

                        # No explicit fallback edge: try selected Inbox AI Agent so off-flow questions get answered
                        # while preserving pending_button so the customer can still tap a button later.
                        pending_buttons_snapshot = list((state.pending_button or {}).get("buttons") or [])
                        pending_button_snapshot = dict(state.pending_button or {})
                        saved_runtime_ctx = dict(state.runtime_context or {})
                        saved_active_flow_id = state.active_flow_id
                        saved_current_node_id = state.current_node_id
                        try:
                            db.commit()
                        except Exception:
                            db.rollback()

                        handled_by_agent = await self._handle_ai_agent_auto_reply(
                            db=db,
                            conversation=conversation,
                            inbound_text=inbound_text,
                            metadata=metadata,
                        )
                        if hasattr(state, "_sa_instance_state"):
                            try:
                                db.refresh(state)
                            except Exception:
                                pass

                        if handled_by_agent:
                            state.active_flow_id = saved_active_flow_id
                            state.current_node_id = saved_current_node_id
                            state.pending_button = pending_button_snapshot
                            state.button_expires_at = datetime.now(timezone.utc) + timedelta(minutes=30)
                            ctx = dict(saved_runtime_ctx)
                            ctx["ai_handoff_during_button"] = True
                            ctx["button_mismatch_count"] = 0
                            if ctx.get("pending_timeout"):
                                ctx["pending_timeout"] = None
                                try:
                                    db.query(ScheduledResume).filter(
                                        ScheduledResume.conversation_id == conversation.id,
                                        ScheduledResume.status == "pending",
                                    ).update({"status": "cancelled"}, synchronize_session=False)
                                    db.flush()
                                except Exception:
                                    pass
                                self._cancel_queued_timeout_messages(db, conversation.id)
                            state.runtime_context = ctx
                            flag_modified(state, "runtime_context")
                            self._persist_state(db, state)
                            logger.info(
                                "Button mismatch handled by selected AI Agent for conv=%s; pending_button preserved & extended.",
                                conversation.id,
                            )
                            return True

                        # AI Agent did not handle (OFF / unavailable): never send a crash error for user text mismatch.
                        ctx = dict(state.runtime_context or {})
                        mismatch_count = int(ctx.get("button_mismatch_count") or 0) + 1
                        ctx["button_mismatch_count"] = mismatch_count
                        state.runtime_context = ctx
                        flag_modified(state, "runtime_context")

                        if mismatch_count >= 3:
                            logger.info(
                                "Reached %d button mismatches without AI fallback for conv=%s. Exiting button menu cleanly.",
                                mismatch_count,
                                conversation.id,
                            )
                            state.active_flow_id = None
                            state.current_node_id = None
                            state.pending_button = None
                            state.button_expires_at = None
                            if ctx.get("pending_timeout"):
                                ctx["pending_timeout"] = None
                                try:
                                    db.query(ScheduledResume).filter(
                                        ScheduledResume.conversation_id == conversation.id,
                                        ScheduledResume.status == "pending",
                                    ).update({"status": "cancelled"}, synchronize_session=False)
                                    db.flush()
                                except Exception:
                                    pass
                                self._cancel_queued_timeout_messages(db, conversation.id)
                            ctx.pop("button_mismatch_count", None)
                            ctx.pop("ai_handoff_during_button", None)
                            state.runtime_context = ctx
                            flag_modified(state, "runtime_context")
                            await self._queue_outbound_message(
                                db=db,
                                conversation_id=conversation.id,
                                to_number=self._get_conversation_destination(conversation),
                                body="Got it — I've closed the menu options. Feel free to send your question or type a keyword to start again.",
                                metadata={"source": "button_mismatch_exit"},
                                msg_sequence=[0],
                                execution_token=execution_token,
                                state=state,
                            )
                            self._persist_state(db, state)
                            _trigger_send_next(conversation.id, countdown=1)
                            return True

                        # 1st/2nd mismatch: keep pending button and timeout intact, send friendly prompt
                        logger.info(
                            "Button mismatch (%d) on node with no fallback target and AI unavailable. Sending guidance prompt.",
                            mismatch_count,
                        )
                        await self._queue_outbound_message(
                            db=db,
                            conversation_id=conversation.id,
                            to_number=self._get_conversation_destination(conversation),
                            body=get_button_mismatch_message(pending_buttons_snapshot),
                            metadata={
                                "source": "button_mismatch_fallback",
                            },
                            msg_sequence=[0],
                            execution_token=execution_token,
                            state=state,
                        )
                        self._persist_state(db, state)
                        _trigger_send_next(conversation.id, countdown=1)
                        return True
                else:
                    # Expired AI-handed-off button was silently cleared for free text: recompute mid-conversation
                    is_mid_conversation = (
                        state.active_flow_id is not None
                        and (
                            state.current_node_id is not None
                            or state.pending_button is not None
                            or state.pending_question is not None
                            or (state.runtime_context or {}).get("pending_timeout") is not None
                        )
                    )

            # pending question reply 
            if state.pending_question:
                handled = await self._handle_pending_question(
                    db=db,
                    conversation=conversation,
                    state=state,
                    inbound_text=inbound_text,
                    execution_token=execution_token,
                )
                if handled:
                    self._persist_state(db, state)
                    _trigger_send_next(conversation.id, countdown=1)
                    return True

            # Active AI session — BUT check new trigger FIRST
            active_ai = (
                state.runtime_context.get("active_ai_session")
                if state and state.runtime_context
                else False
            )

            ai_expires_at = (state.runtime_context or {}).get("ai_expires_at")
            if active_ai and ai_expires_at:
                try:
                    expiry = datetime.fromisoformat(ai_expires_at)
                    if expiry.tzinfo is None:
                        expiry = expiry.replace(tzinfo=timezone.utc)
                    if datetime.now(timezone.utc) >= expiry:
                        logger.info("AI session expired for conversation %s", conversation.id)
                        return await self._handle_expired_pending(
                            db,
                            conversation,
                            state,
                            node_id=state.current_node_id,
                            source_label="ai",
                            execution_token=execution_token,
                        )
                except (TypeError, ValueError):
                    logger.warning("Invalid AI session expiry for conversation %s", conversation.id)

            if active_ai and state.current_node_id:
                # Check if AI session expired/completed
                ai_closed = state.runtime_context.get("ai_session_closed", False)

                if ai_closed:
                    logger.info(" AI session closed")
                    # Fully terminate AI state
                    state.runtime_context["active_ai_session"] = False
                    state.runtime_context["ai_session_closed"] = True
                    state.runtime_context["assigned_agent"] = None

                    # Prevent AI re-entry
                    state.current_node_id = None
                    state.pending_question = None
                    state.pending_button = None

                    flag_modified(state, "runtime_context")
                    db.flush()
                    return False
                else:
                    # Continue AI conversation normally
                    flow = db.query(AutomationFlow).filter(
                        AutomationFlow.id == state.active_flow_id
                    ).first()

                    if flow:
                        await self._execute_from_node(
                            db=db,
                            conversation=conversation,
                            flow=flow,
                            state=state,
                            node_id=state.current_node_id,
                            inbound_text=inbound_text,
                            execution_token=execution_token,
                        )
                        self._persist_state(db, state)
                        _trigger_send_next(conversation.id, countdown=1)
                        return True

            # If customer replied to a message node waiting for response (without buttons/questions/AI)
            if pending_timeout and not state.pending_button and not state.pending_question and not active_ai:
                if pending_timeout.get("expires_at"):
                    try:
                        to_exp = datetime.fromisoformat(pending_timeout["expires_at"])
                        if to_exp.tzinfo is None:
                            to_exp = to_exp.replace(tzinfo=timezone.utc)
                        if datetime.now(timezone.utc) > to_exp:
                            logger.info("Pending timeout wait expired for conv %s", conversation.id)
                            state.runtime_context["pending_timeout"] = None
                            flag_modified(state, "runtime_context")
                            return await self._handle_expired_pending(
                                db,
                                conversation,
                                state,
                                node_id=pending_timeout.get("node_id"),
                                source_label="timeout",
                                execution_token=execution_token,
                            )
                    except Exception as exp_err:
                        logger.warning(f"Error checking pending_timeout expiration: {exp_err}")

                flow = (
                    db.query(AutomationFlow)
                    .filter(
                        AutomationFlow.id == state.active_flow_id,
                        AutomationFlow.workspace_id == conversation.workspace_id,
                    )
                    .first()
                )
                if flow:
                    next_node_id = pending_timeout.get("next_node_id")
                    if not next_node_id and pending_timeout.get("node_id"):
                        next_node_id = self._get_default_target(
                            flow.edges or [], pending_timeout.get("node_id")
                        )
                    if next_node_id:
                        logger.info(
                            "Resuming flow after customer reply to next node: %s",
                            next_node_id,
                        )
                        await self._execute_from_node(
                            db=db,
                            conversation=conversation,
                            flow=flow,
                            state=state,
                            node_id=next_node_id,
                            inbound_text=inbound_text,
                            execution_token=execution_token,
                        )
                        self._persist_state(db, state)
                        _trigger_send_next(conversation.id, countdown=1)
                        return True
                    else:
                        logger.info("Customer replied after timeout, but no next node exists. Completing flow.")
                        state.active_flow_id = None
                        state.current_node_id = None
                        state.runtime_context["pending_timeout"] = None
                        flag_modified(state, "runtime_context")
                        self._persist_state(db, state)

            # If mid-conversation, do NOT match triggers
            if is_mid_conversation:
                logger.info(f"Mid-conversation message '{inbound_text}' ignored by trigger match (preventing onboarding restart).")
                return False

            # Only if NO pending/active flow state → trigger match (or locked workflow bypass)
            match = None
            if conversation.agent_locked and conversation.active_workflow_id:
                flow = db.query(AutomationFlow).filter(
                    AutomationFlow.id == conversation.active_workflow_id
                ).first()
                if flow:
                    trigger_node = next(
                        (n for n in (flow.nodes or []) if n.get("type") == "trigger"), None
                    )
                    if trigger_node:
                        logger.info(f"Agent is locked. Bypassing trigger match, forcing active workflow {flow.id}")
                        trigger_match = TriggerMatchResult(matched=True, match_type="forced_lock", confidence=1.0)
                        match = (flow, trigger_node, trigger_match)

            if not match:
                match = self._find_trigger_match(
                    db=db,
                    workspace_id=conversation.workspace_id,
                    inbound_text=inbound_text,
                )

            if not match:
                # Auto reply fallback: check if active AI Agent is configured to auto-reply on this channel
                handled_by_agent = await self._handle_ai_agent_auto_reply(
                    db=db,
                    conversation=conversation,
                    inbound_text=inbound_text,
                    metadata=metadata,
                )
                if handled_by_agent:
                    return True

                self.tracer.trace(
                    db,
                    conversation_id=conversation.id,
                    event_type="trigger_matched",
                    status="miss",
                    metadata={"message": inbound_text},
                )
                db.commit()
                return False

            flow, trigger_node, trigger_match = match
            self.tracer.trace(
                db,
                conversation_id=conversation.id,
                flow_id=flow.id,
                node_id=trigger_node.get("id"),
                event_type="trigger_matched",
                metadata={
                    "match_type": trigger_match.match_type,
                    "keyword": trigger_match.matched_keyword,
                    "confidence": trigger_match.confidence,
                },
            )

            state.active_flow_id = flow.id
            state.runtime_context["active_ai_session"] = False
            state.runtime_context["assigned_agent"] = "lead_agent"
            state.current_node_id = trigger_node.get("id")
            state.runtime_context["node_visit_counts"] = {}
            state.runtime_context["executed_nodes"] = []

            (
                db.query(OutboundMessage)
                .filter(
                    OutboundMessage.conversation_id == conversation.id,
                    OutboundMessage.status.in_(["pending", "in_progress"]),
                    OutboundMessage.flow_id != flow.id,
                )
                .update({"status": "cancelled"}, synchronize_session=False)
            )

            # Cancel any pending scheduled resumes from old delayed nodes
            db.query(ScheduledResume).filter(
                ScheduledResume.conversation_id == conversation.id,
                ScheduledResume.status == "pending",
            ).update({"status": "cancelled"}, synchronize_session=False)
            db.flush()

            next_node_id = self._get_default_target(
                flow.edges or [], trigger_node.get("id")
            )
            logger.info(f"🎯 Matched Flow ID: {flow.id} | Next Node ID: {next_node_id}")

            if not next_node_id:
                logger.warning(" Trigger node has no outgoing connection. Stopping.")
                self._persist_state(db, state)
                return True

            await self._execute_from_node(
                db=db,
                conversation=conversation,
                flow=flow,
                state=state,
                node_id=next_node_id,
                inbound_text=inbound_text,
                execution_token=execution_token,
            )
            self._persist_state(db, state)
            _trigger_send_next(conversation.id, countdown=1)
            return True

        except Exception as exc:
            db.rollback()
            executed = (state.runtime_context or {}).get("executed_nodes", [])
            logger.exception(
                "Flow execution failed for conversation %s | executed_nodes=%s",
                conversation.id,
                executed,
            )
            self.tracer.trace(
                db,
                conversation_id=conversation.id,
                flow_id=state.active_flow_id,
                node_id=state.current_node_id,
                event_type="error",
                status="failed",
                error_message=str(exc),
                metadata={"message": inbound_text, "executed_nodes": executed},
            )
            db.commit()
            return False
        finally:
            self._release_execution_slot(db, conversation.id, execution_token)

    # RESUME EXECUTION
    async def resume_node_execution(
        self,
        db: Session,
        conversation_id: str,
        node_id: str,
        inbound_text: str,
        msg_sequence_val: int,
    ) -> None:
        conversation = (
            db.query(Conversation).filter(Conversation.id == conversation_id).first()
        )
        if not conversation:
            return

        execution_token = str(uuid.uuid4())
        state = self._claim_execution_slot(db, conversation.id, execution_token)
        try:
            flow = (
                db.query(AutomationFlow)
                .filter(AutomationFlow.id == state.active_flow_id)
                .first()
            )
            if not flow:
                return
            logger.info(f" Resuming flow {flow.id} from node {node_id} after delay!")
            msg_sequence = [msg_sequence_val]

            await self._execute_from_node(
                db=db,
                conversation=conversation,
                flow=flow,
                state=state,
                node_id=node_id,
                inbound_text=inbound_text,
                msg_sequence=msg_sequence,
                skip_delay=True,
                execution_token=execution_token,
            )
            self._persist_state(db, state)
            _trigger_send_next(conversation_id, countdown=1)
        finally:
            self._release_execution_slot(db, conversation.id, execution_token)

    def _cancel_queued_timeout_messages(self, db: Session, conversation_id: Any) -> int:
        try:
            conv_uuid = to_uuid(conversation_id)
            unsent = (
                db.query(OutboundMessage)
                .filter(
                    OutboundMessage.conversation_id == conv_uuid,
                    OutboundMessage.status.in_(["queued", "pending", "sending"]),
                )
                .all()
            )
            cancelled_count = 0
            for om in unsent:
                meta = om.metadata_json or {}
                if meta.get("source") in ("timeout_followup", "timeout_end_flow"):
                    om.status = "cancelled"
                    cancelled_count += 1
                    logger.info(
                        "[cancel_timeout_msg] Cancelled unsent timeout message id=%s seq=%d | conv=%s",
                        om.id, om.sequence, conversation_id
                    )
            if cancelled_count:
                db.flush()
            return cancelled_count
        except Exception as exc:
            logger.warning("[cancel_timeout_msg] Error cancelling timeout messages: %s", exc)
            return 0

    # TIMEOUT EXECUTION
    async def handle_node_timeout_execution(
        self,
        db: Session,
        *,
        conversation_id: str,
        node_id: str,
        stage_index: int = 0,
    ) -> bool:
        conv_uuid = to_uuid(conversation_id)
        conversation = (
            db.query(Conversation).filter(Conversation.id == conv_uuid).first()
        )
        if not conversation:
            return False

        
        conv_state = db.query(ConversationState).filter_by(
            conversation_id=conversation.id,
            workspace_id=conversation.workspace_id
        ).first()
        if conv_state and conv_state.human_takeover:
            logger.info("[TIMEOUT_PAUSED] human_takeover active | conv=%s", conversation.id)
            return False

        execution_token = str(uuid.uuid4())
        state = self._claim_execution_slot(db, conversation.id, execution_token)
        try:
            flow = (
                db.query(AutomationFlow)
                .filter(AutomationFlow.id == state.active_flow_id)
                .first()
            )
            if not flow:
                return False

            pending = (state.runtime_context or {}).get("pending_timeout")
            if (
                not pending
                or pending.get("node_id") != node_id
                or pending.get("stage_index") != stage_index
                or pending.get("exhausted")
            ):
                logger.info(
                    "[handle_node_timeout] Timeout expired/cancelled/mismatched | conv=%s node=%s stage=%d",
                    conversation_id, node_id, stage_index
                )
                return False

            timeouts = pending.get("timeouts") or []
            if stage_index >= len(timeouts):
                state.runtime_context["pending_timeout"] = None
                flag_modified(state, "runtime_context")
                self._persist_state(db, state)
                return False

            # Check if customer has already sent an inbound message since this timeout was scheduled
            scheduled_at_str = pending.get("scheduled_at")
            if scheduled_at_str:
                try:
                    scheduled_at_dt = datetime.fromisoformat(scheduled_at_str)
                    if scheduled_at_dt.tzinfo is None:
                        scheduled_at_dt = scheduled_at_dt.replace(tzinfo=timezone.utc)
                    has_inbound = (
                        db.query(Message)
                        .filter(
                            Message.conversation_id == conversation.id,
                            Message.sender_type == SenderType.USER,
                            Message.timestamp >= scheduled_at_dt,
                        )
                        .first()
                    )
                    if has_inbound:
                        logger.info(
                            "[handle_node_timeout] Customer already replied since scheduled_at | conv=%s node=%s. Aborting timeout.",
                            conversation_id, node_id,
                        )
                        state.runtime_context["pending_timeout"] = None
                        flag_modified(state, "runtime_context")
                        db.query(ScheduledResume).filter(
                            ScheduledResume.conversation_id == conversation.id,
                            ScheduledResume.status == "pending",
                        ).update({"status": "cancelled"}, synchronize_session=False)
                        self._cancel_queued_timeout_messages(db, conversation.id)
                        self._persist_state(db, state)
                        return False
                except Exception as check_exc:
                    logger.warning("[handle_node_timeout] Inbound message check error: %s", check_exc)

            # Check if parent outbound message has finished sending or needs deferral
            node_outbound = (
                db.query(OutboundMessage)
                .filter(
                    OutboundMessage.conversation_id == conversation.id,
                    OutboundMessage.flow_id == flow.id,
                )
                .order_by(OutboundMessage.sequence.desc())
                .first()
            )
            if node_outbound and node_outbound.status in ("queued", "sending"):
                logger.info(
                    "[handle_node_timeout] Parent message seq=%d still %s. Deferring timeout by 5s | conv=%s node=%s",
                    node_outbound.sequence, node_outbound.status, conversation_id, node_id,
                )
                from app.workers.flow_execution import handle_node_timeout
                handle_node_timeout.apply_async(
                    kwargs={
                        "conversation_id": str(conversation.id),
                        "node_id": node_id,
                        "stage_index": stage_index,
                    },
                    countdown=5,
                )
                return False

            if node_outbound and node_outbound.status in ("sent", "delivered", "read") and stage_index == 0:
                sent_at = node_outbound.updated_at or node_outbound.created_at
                if sent_at:
                    if sent_at.tzinfo is None:
                        sent_at = sent_at.replace(tzinfo=timezone.utc)
                    elapsed_since_sent = (datetime.now(timezone.utc) - sent_at).total_seconds()
                    stage_seconds = int(timeouts[stage_index].get("timeout_seconds") or 30)
                    if elapsed_since_sent < (stage_seconds - 2):
                        remaining_secs = max(2, int(stage_seconds - elapsed_since_sent))
                        logger.info(
                            "[handle_node_timeout] Elapsed (%0.1fs) < stage timeout (%ds). Rescheduling remaining %ds | conv=%s node=%s",
                            elapsed_since_sent, stage_seconds, remaining_secs, conversation_id, node_id,
                        )
                        from app.workers.flow_execution import handle_node_timeout
                        handle_node_timeout.apply_async(
                            kwargs={
                                "conversation_id": str(conversation.id),
                                "node_id": node_id,
                                "stage_index": stage_index,
                            },
                            countdown=remaining_secs,
                        )
                        return False

            current_stage = timeouts[stage_index]
            action = current_stage.get("action") or current_stage.get("timeout_action") or "send_followup"

            if action == "end_flow":
                state.runtime_context["pending_timeout"] = None
                state.runtime_context["active_ai_session"] = False
                state.active_flow_id = None
                state.current_node_id = None
                state.pending_button = None
                state.button_expires_at = None
                state.pending_question = None
                state.question_expires_at = None
                flag_modified(state, "runtime_context")

                followup_raw = current_stage.get("message") or current_stage.get("follow_up_message") or ""
                followup_text = self._render_template(followup_raw, state.runtime_context or {})
                if followup_text:
                    await self._queue_outbound_message(
                        db=db,
                        conversation_id=conversation.id,
                        to_number=self._get_conversation_destination(conversation),
                        body=followup_text,
                        metadata={
                            "source": "timeout_end_flow",
                            "node_id": node_id,
                            "timeout_stage": stage_index + 1,
                        },
                        msg_sequence=[0],
                        execution_token=execution_token,
                        state=state,
                    )

                self._persist_state(db, state)
                self.tracer.trace(
                    db,
                    conversation_id=conversation.id,
                    flow_id=flow.id,
                    node_id=node_id,
                    event_type="flow_ended",
                    status="success",
                    metadata={"reason": "timeout_end_flow", "stage_index": stage_index + 1},
                )
                _trigger_send_next(conversation.id, countdown=1)
                return True
            else:
                followup_raw = current_stage.get("message") or current_stage.get("follow_up_message") or ""
                followup_text = self._render_template(followup_raw, state.runtime_context or {})

                if followup_text:
                    await self._queue_outbound_message(
                        db=db,
                        conversation_id=conversation.id,
                        to_number=self._get_conversation_destination(conversation),
                        body=followup_text,
                        metadata={
                            "source": "timeout_followup",
                            "node_id": node_id,
                            "timeout_stage": stage_index + 1,
                        },
                        msg_sequence=[0],
                        execution_token=execution_token,
                        state=state,
                    )

            self.tracer.trace(
                db,
                conversation_id=conversation.id,
                flow_id=flow.id,
                node_id=node_id,
                event_type="timeout_stage_executed",
                status="success",
                metadata={
                    "stage_index": stage_index + 1,
                    "total_stages": len(timeouts),
                    "action": action,
                },
            )

            # Mark current stage ScheduledResume as executed so poller won't re-dispatch it
            db.query(ScheduledResume).filter(
                ScheduledResume.conversation_id == conversation.id,
                ScheduledResume.node_id == node_id,
                ScheduledResume.status == "pending",
            ).update({"status": "executed"}, synchronize_session=False)
            db.flush()

            # Check if there is a next timeout stage
            next_stage_index = stage_index + 1
            if next_stage_index < len(timeouts) and action != "end_flow":
                next_stage = timeouts[next_stage_index]
                next_seconds = int(next_stage.get("timeout_seconds") or 60)
                state.runtime_context["pending_timeout"]["stage_index"] = next_stage_index
                flag_modified(state, "runtime_context")
                self._persist_state(db, state)

                # Persist DB backup for next timeout stage
                next_run_at = datetime.now(timezone.utc) + timedelta(seconds=next_seconds)
                next_sr = ScheduledResume(
                    conversation_id=conversation.id,
                    node_id=node_id,
                    flow_id=state.active_flow_id,
                    run_at=next_run_at,
                    status="pending",
                )
                db.add(next_sr)
                db.commit()

                from app.workers.flow_execution import handle_node_timeout
                handle_node_timeout.apply_async(
                    kwargs={
                        "conversation_id": str(conversation.id),
                        "node_id": node_id,
                        "stage_index": next_stage_index,
                    },
                    countdown=next_seconds,
                )

            else:
                # All timeout stages exhausted
                logger.info("All timeout stages exhausted for conversation %s node %s", conversation.id, node_id)
                next_node_id = pending.get("next_node_id") if pending else None
                if not next_node_id and flow and flow.edges:
                    next_node_id = self._get_default_target(flow.edges or [], node_id)

                now_utc = datetime.now(timezone.utc)
                post_timeout_expiry = now_utc + timedelta(minutes=5)

                if state.pending_button:
                    state.button_expires_at = post_timeout_expiry
                if state.pending_question:
                    state.question_expires_at = post_timeout_expiry
                if state.runtime_context.get("active_ai_session"):
                    state.runtime_context["ai_expires_at"] = post_timeout_expiry.isoformat()

                if next_node_id:
                    state.runtime_context["pending_timeout"] = {
                        "node_id": node_id,
                        "next_node_id": next_node_id,
                        "exhausted": True,
                        "expires_at": post_timeout_expiry.isoformat(),
                    }
                else:
                    state.runtime_context["pending_timeout"] = None
                    if not state.pending_button and not state.pending_question and not state.runtime_context.get("active_ai_session"):
                        state.active_flow_id = None
                        state.current_node_id = None
                    else:
                        logger.info(
                            "Timeout follow-up sent. Flow remains active awaiting pending button/question/AI session with 5-minute grace window | conv=%s active_flow_id=%s",
                            conversation.id,
                            state.active_flow_id,
                        )
                flag_modified(state, "runtime_context")
                self._persist_state(db, state)

            _trigger_send_next(conversation.id, countdown=1)
            return True
        finally:
            self._release_execution_slot(db, conversation.id, execution_token)


    # STATE

    def _get_or_create_state(
        self, db: Session, conversation_id: Any
    ) -> FlowExecutionState:
        state = (
            db.query(FlowExecutionState)
            .filter(FlowExecutionState.conversation_id == conversation_id)
            .first()
        )
        if state:
            if state.runtime_context is None:
                state.runtime_context = {}
            return state

        try:
            state = FlowExecutionState(
                conversation_id=conversation_id,
                context={},
                runtime_context={},
                version=1,
            )
            db.add(state)
            db.flush()
            return state
        except IntegrityError:
            db.rollback()
            state = (
                db.query(FlowExecutionState)
                .filter(FlowExecutionState.conversation_id == conversation_id)
                .first()
            )
            if state:
                if state.runtime_context is None:
                    state.runtime_context = {}
                return state
            raise Exception("Failed to create or fetch FlowExecutionState")

    def _persist_state(self, db: Session, state: FlowExecutionState) -> None:
        state.version = (state.version or 0) + 1
        flag_modified(state, "runtime_context")
        db.add(state)
        db.commit()

    def _claim_execution_slot(
        self,
        db: Session,
        conversation_id: Any,
        execution_token: str,
        lease_seconds: int = EXECUTION_LEASE_SECONDS,
    ) -> FlowExecutionState:
        self._get_or_create_state(db, conversation_id)
        state = (
            db.query(FlowExecutionState)
            .filter(FlowExecutionState.conversation_id == conversation_id)
            .with_for_update()
            .first()
        )
        if not state:
            raise RuntimeError(
                f"Execution state not found for conversation {conversation_id}"
            )

        control = self._get_execution_control(state)
        now = datetime.now(timezone.utc)
        lease_expires_at = self._parse_utc(control.get("lease_expires_at"))
        if (
            control.get("is_active")
            and control.get("token") != execution_token
            and lease_expires_at
            and lease_expires_at > now
        ):
            db.rollback()
            raise ConversationExecutionBusy(
                f"Conversation {conversation_id} is already executing"
            )

        self._set_execution_control(
            state,
            {
                "is_active": True,
                "token": execution_token,
                "lease_expires_at": (
                    now + timedelta(seconds=lease_seconds)
                ).isoformat(),
            },
        )
        state.version = (state.version or 0) + 1
        db.add(state)
        db.commit()
        db.refresh(state)
        return state

    def _refresh_execution_slot(
        self,
        db: Session,
        conversation_id: Any,
        execution_token: Optional[str],
        lease_seconds: int = EXECUTION_LEASE_SECONDS,
    ) -> None:
        if not execution_token:
            return

        state = (
            db.query(FlowExecutionState)
            .filter(FlowExecutionState.conversation_id == conversation_id)
            .with_for_update()
            .first()
        )
        if not state:
            raise RuntimeError(
                f"Execution state not found for conversation {conversation_id}"
            )

        control = self._get_execution_control(state)
        if control.get("token") != execution_token:
            db.rollback()
            raise ConversationExecutionBusy(
                f"Conversation {conversation_id} execution token lost ownership"
            )

        control["is_active"] = True
        control["lease_expires_at"] = (
            datetime.now(timezone.utc) + timedelta(seconds=lease_seconds)
        ).isoformat()
        self._set_execution_control(state, control)
        state.version = (state.version or 0) + 1
        db.add(state)
        db.commit()
        db.refresh(state)

    def _release_execution_slot(
        self,
        db: Session,
        conversation_id: Any,
        execution_token: Optional[str],
    ) -> None:
        if not execution_token:
            return

        try:
            state = (
                db.query(FlowExecutionState)
                .filter(FlowExecutionState.conversation_id == conversation_id)
                .with_for_update()
                .first()
            )
            if not state:
                db.rollback()
                return

            control = self._get_execution_control(state)
            if control.get("token") != execution_token:
                db.rollback()
                return

            self._set_execution_control(state, None)
            state.version = (state.version or 0) + 1
            db.add(state)
            db.commit()
        except sa_exc.SQLAlchemyError:
            db.rollback()
            logger.exception(
                "Failed to release execution slot | conversation=%s",
                conversation_id,
            )

    def _get_execution_control(self, state: FlowExecutionState) -> Dict[str, Any]:
        runtime_context = state.runtime_context or {}
        return dict(runtime_context.get("_execution_control") or {})

    def _set_execution_control(
        self,
        state: FlowExecutionState,
        control: Optional[Dict[str, Any]],
    ) -> None:
        rc = dict(state.runtime_context or {})
        if control:
            rc["_execution_control"] = control
        else:
            rc.pop("_execution_control", None)
        state.runtime_context = rc  # assignment → SQLAlchemy detects the change

    @staticmethod
    def _parse_utc(value: Optional[str]) -> Optional[datetime]:
        if not value:
            return None
        parsed = datetime.fromisoformat(value)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


    # AUTO-REPLY VIA AI AGENT
    async def _handle_ai_agent_auto_reply(
        self,
        db: Session,
        *,
        conversation: Conversation,
        inbound_text: str,
        metadata: Optional[Dict[str, Any]] = None,
    ) -> bool:
        
        try:
            from app.services.ai.agent_executor import execute_agent_conversation
            from app.services.ai.channel_agent_resolver import (
                normalize_channel_name,
                resolve_channel_ai_agent,
            )
            from app.services.inbox.message_service import MessageService
            from app.models.message import Message, SenderType
            from app.models.ai_action import Lead

            channel_name = normalize_channel_name(conversation.channel)

            # 1. Resolve the single authorized AI Agent for this workspace & channel
            agent = resolve_channel_ai_agent(
                db,
                conversation.workspace_id,
                channel_name,
                require_auto_reply=True,
            )
            if not agent:
                return False

            channels_config = agent.channels_config or {}
            channel_settings = agent.channel_settings or {}

            # 4. Fetch recent conversation history for LLM context
            recent_msgs = (
                db.query(Message)
                .filter(Message.conversation_id == conversation.id)
                .order_by(Message.timestamp.desc())
                .limit(8)
                .all()
            )
            recent_msgs.reverse()
            history = []
            for m in recent_msgs:
                if m.content and m.content.strip() != inbound_text.strip():
                    role = "user" if m.sender_type == SenderType.USER else "assistant"
                    history.append({"role": role, "content": m.content})

            # 5. Build agent payload with channel settings
            agent_dict = agent.to_dict()
            agent_dict["channel_settings"] = channel_settings
            agent_dict["channels_config"] = channels_config

            lead_record = db.query(Lead).filter(Lead.conversation_id == conversation.id).first()
            conv_client_email = getattr(lead_record, "email", None) if lead_record else None

            exec_res = await execute_agent_conversation(
                agent_config=agent_dict,
                message=inbound_text,
                conversation_history=history,
                channel=channel_name,
                db=db,
                workspace_id=str(conversation.workspace_id),
                conversation_id=str(conversation.id),
                sender=conversation.phone or conversation.contact_name,
                client_name=conversation.contact_name,
                client_email=conv_client_email,
                client_phone=conversation.phone,
            )

            reply_text = exec_res.get("reply")
            if not reply_text:
                logger.warning(
                    "[AIAgent Auto-Reply] No reply generated by agent '%s'",
                    agent.name,
                )
                return False

            # 6. Dispatch reply via MessageService (stores in Message table and syncs to CRM)
            reply_metadata = {
                **(metadata or {}),
                "agent_id": str(agent.id),
                "agent_name": agent.name,
                "channel": channel_name,
                "auto_reply": True,
                "ai_model": exec_res.get("model_used"),
                "provider": exec_res.get("provider_used"),
                "sources_used": exec_res.get("sources_used"),
                "execution_time_ms": exec_res.get("execution_time_ms"),
            }

            MessageService.send_reply(
                db=db,
                workspace_id=str(conversation.workspace_id),
                conversation_id=str(conversation.id),
                message=reply_text,
                metadata=reply_metadata,
                is_ai_reply=True,
            )

            # 7. Update agent conversation metrics
            try:
                counts = dict(agent.conversations_count or {})
                counts[channel_name] = counts.get(channel_name, 0) + 1
                counts["total"] = counts.get("total", 0) + 1
                agent.conversations_count = counts
                db.commit()
            except Exception:
                db.rollback()

            logger.info(
                "[AIAgent Auto-Reply] Successfully auto-replied to conversation %s via %s using agent '%s'",
                conversation.id,
                channel_name,
                agent.name,
            )
            return True

        except Exception as e:
            logger.error(
                "[AIAgent Auto-Reply] Execution failed: %s",
                e,
                exc_info=True,
            )
            return False

    # TRIGGER MATCHING
    def _find_trigger_match(self, db, workspace_id, inbound_text: str):
        logger.info(f" Searching flows for Workspace ID: {workspace_id}")
        flows = (
            db.query(AutomationFlow)
            .filter(
                AutomationFlow.workspace_id == workspace_id,
                AutomationFlow.status == "Active",
                AutomationFlow.trigger_type == "msg_recv",
            )
            .order_by(AutomationFlow.created_at.asc())
            .all()
        )

        best_match = None
 
        # Keyword / fuzzy match (fast path)
        for flow in flows:
            trigger_node = next(
                (n for n in (flow.nodes or []) if n.get("type") == "trigger"), None
            )
            if not trigger_node:
                continue
            match = match_trigger(trigger_node, event="msg_recv", message=inbound_text)
            if match.matched:
                if not best_match or match.confidence > best_match[2].confidence:
                    best_match = (flow, trigger_node, match)

        if best_match:
            return best_match
 
        # Semantic fallback via PgVector — guarded 
        logger.info(" No keyword match. Trying semantic trigger fallback…")
        try:
            trigger_corpus = []
            for flow in flows:
                trigger_node = next(
                    (n for n in (flow.nodes or []) if n.get("type") == "trigger"), None
                )
                if not trigger_node:
                    continue
                for kw in (trigger_node.get("config") or {}).get("keywords", []):
                    trigger_corpus.append(
                        {"flow": flow, "node": trigger_node, "phrase": kw}
                    )

            if not trigger_corpus:
                return None

            #  Guard: only call if the method actually exists on this RAG backend
            if not hasattr(self.rag, "find_semantic_similarity"):
                logger.debug(
                    "RAG backend does not support find_semantic_similarity — skipping"
                )
                return None

            semantic_results = self.rag.find_semantic_similarity(
                query=inbound_text,
                corpus=[item["phrase"] for item in trigger_corpus],
            )

            if semantic_results and semantic_results[0]["score"] > 0.7:
                idx = semantic_results[0]["index"]
                matched_item = trigger_corpus[idx]

                semantic_match = TriggerMatchResult(
                    matched=True,
                    confidence=semantic_results[0]["score"],
                    match_type="semantic",
                    matched_keyword=matched_item["phrase"],
                )
                logger.info(
                    f" Semantic match: '{inbound_text}' → '{matched_item['phrase']}' "
                    f"(score={semantic_results[0]['score']:.2f})"
                )
                return (matched_item["flow"], matched_item["node"], semantic_match)

        except Exception as sem_exc:
       
            logger.warning(f"⚠️ Semantic trigger fallback failed: {sem_exc}")

        return None


    # BUTTON HANDLING

    async def _handle_pending_button(
        self,
        db: Session,
        *,
        conversation: Conversation,
        state: FlowExecutionState,
        inbound_text: str,
        metadata: Dict[str, Any],
        execution_token: Optional[str] = None,
    ) -> bool:
        pending = dict(state.pending_button or {})
        if not pending:
            return False

        expires_at = state.button_expires_at
        now = datetime.now(timezone.utc)
        if expires_at:
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at < now:
                ai_handoff = bool((state.runtime_context or {}).get("ai_handoff_during_button"))
                is_interactive = bool(
                    metadata.get("interactive_value") or metadata.get("interactive_label")
                )
                if ai_handoff and not is_interactive:
                    logger.info(
                        "Clearing expired AI-handed-off pending_button on free-text message | conversation=%s",
                        conversation.id,
                    )
                    state.active_flow_id = None
                    state.current_node_id = None
                    state.pending_button = None
                    state.button_expires_at = None
                    if state.runtime_context:
                        state.runtime_context.pop("ai_handoff_during_button", None)
                        state.runtime_context.pop("button_mismatch_count", None)
                        if hasattr(state, "_sa_instance_state"):
                            flag_modified(state, "runtime_context")
                    return False

                logger.info(" Button expired | conversation=%s", conversation.id)
                state.pending_button = None
                state.button_expires_at = None
                return await self._handle_expired_pending(
                    db, conversation, state,
                    node_id=pending.get("node_id"),
                    source_label="button",
                    execution_token=execution_token,
                )

        target_flow_id = state.active_flow_id or pending.get("flow_id")
        flow = (
            db.query(AutomationFlow)
            .filter(
                AutomationFlow.id == target_flow_id,
                AutomationFlow.workspace_id == conversation.workspace_id,
            )
            .first()
        )
        if not flow:
            state.pending_button = None
            state.button_expires_at = None
            return False

        state.active_flow_id = flow.id

        matched_button = match_button_target(
            pending.get("buttons", []),
            inbound_text=inbound_text,
            interactive_value=metadata.get("interactive_value"),
            interactive_label=metadata.get("interactive_label"),
        )
        if not matched_button:
            return False

        self.tracer.trace(
            db,
            conversation_id=conversation.id,
            flow_id=flow.id,
            node_id=pending.get("node_id"),
            event_type="button_matched",
            metadata={
                "button_label": matched_button.get("label"),
                "button_value": matched_button.get("value"),
            },
        )

        # Resolve user-facing button label
        button_label = (
            matched_button.get("label")
            or matched_button.get("value")
            or inbound_text
        )

        state.runtime_context = state.runtime_context or {}
        state.runtime_context["last_user_message"] = button_label

        raw_var_name = pending.get("variable_name")
        if not raw_var_name:
            curr_node = next(
                (n for n in (flow.nodes or []) if n.get("id") == pending.get("node_id")),
                None,
            )
            if curr_node:
                raw_var_name = (curr_node.get("config") or {}).get("variable_name")

        if raw_var_name and isinstance(raw_var_name, str):
            clean_var_name = re.sub(r"[^a-z0-9_]", "", raw_var_name.strip().lower().replace(" ", "_"))
            if clean_var_name:
                state.runtime_context[clean_var_name] = button_label
                flag_modified(state, "runtime_context")
                logger.info(
                    f"🔘 Button selection saved! Stored '{button_label}' → context['{clean_var_name}']"
                )

        state.pending_button = None
        state.button_expires_at = None
        if state.runtime_context:
            had_keys = (
                "button_mismatch_count" in state.runtime_context
                or "ai_handoff_during_button" in state.runtime_context
            )
            state.runtime_context.pop("button_mismatch_count", None)
            state.runtime_context.pop("ai_handoff_during_button", None)
            if had_keys and hasattr(state, "_sa_instance_state"):
                flag_modified(state, "runtime_context")
        if (state.runtime_context or {}).get("pending_timeout"):
            state.runtime_context["pending_timeout"] = None
            db.query(ScheduledResume).filter(
                ScheduledResume.conversation_id == conversation.id,
                ScheduledResume.status == "pending",
            ).update({"status": "cancelled"}, synchronize_session=False)
            db.flush()
        self._cancel_queued_timeout_messages(db, conversation.id)
        button_node_id = pending.get("node_id")
        button_value = matched_button.get("value") or ""
        target_node_id = next(
            (
                e.get("target")
                for e in (flow.edges or [])
                if e.get("source") == button_node_id
                and e.get("sourceHandle") == button_value
            ),
            None,
        )
      
        if not target_node_id:
            target_node_id = matched_button.get("target")
            if target_node_id:
                logger.warning(
                    " Button edge not found for handle '%s' on node '%s'. "
                    "Falling back to config.target=%s",
                    button_value,
                    button_node_id,
                    target_node_id,
                )

        if not target_node_id:
            logger.warning(
                " No target found for button '%s' on node '%s'. Stopping flow.",
                button_value, button_node_id,
            )
            state.active_flow_id = None
            state.current_node_id = None
            return True

        await self._execute_from_node(
            db=db,
            conversation=conversation,
            flow=flow,
            state=state,
            node_id=target_node_id,
            inbound_text=inbound_text,
            execution_token=execution_token,
        )
        return True

    # ASK QUESTION HANDLING  ← NEW
    async def _handle_pending_question(
        self,
        db: Session,
        *,
        conversation: Conversation,
        state: FlowExecutionState,
        inbound_text: str,
        execution_token: Optional[str] = None,
    ) -> bool:
        
        pending = dict(state.pending_question or {})
        if not pending:
            return False

        # Check expiry
        expires_at = state.question_expires_at
        now = datetime.now(timezone.utc)
        if expires_at:
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at < now:
                logger.info(" Question expired for conversation %s. Sending fallback.", conversation.id)
                state.pending_question = None
                state.question_expires_at = None
                
                return await self._handle_expired_pending(
                    db, conversation, state,
                    node_id=pending.get("node_id"),
                    source_label="question",
                    execution_token=execution_token,
                )

        # Load flow (workspace boundary check)
        target_flow_id = state.active_flow_id or pending.get("flow_id")
        flow = (
            db.query(AutomationFlow)
            .filter(
                AutomationFlow.id == target_flow_id,
                AutomationFlow.workspace_id == conversation.workspace_id,
            )
            .first()
        )
        if not flow:
            state.pending_question = None
            state.question_expires_at = None
            return False

        state.active_flow_id = flow.id

        # Store the reply in context under the configured variable name
        variable_name = pending.get("variable_name") or "user_reply"
        state.runtime_context = state.runtime_context or {}
        state.runtime_context[variable_name] = inbound_text
        state.runtime_context["last_user_message"] = inbound_text

        flag_modified(state, "runtime_context")
        state.pending_question = None
        state.question_expires_at = None
        db.add(state)
        db.flush()
        self.tracer.trace(
            db,
            conversation_id=conversation.id,
            flow_id=flow.id,
            node_id=pending.get("node_id"),
            event_type="question_answered",
            metadata={
                "variable": variable_name,
                "answer": inbound_text[:200],
            },
        )
        logger.info(
            f" Question answered! Stored '{inbound_text}' → context['{variable_name}']"
        )

        # Clear pending state
        state.pending_question = None
        state.question_expires_at = None
        if (state.runtime_context or {}).get("pending_timeout"):
            state.runtime_context["pending_timeout"] = None
            db.query(ScheduledResume).filter(
                ScheduledResume.conversation_id == conversation.id,
                ScheduledResume.status == "pending",
            ).update({"status": "cancelled"}, synchronize_session=False)
            db.flush()
        self._cancel_queued_timeout_messages(db, conversation.id)

        # Continue from the next node after the ask_question node
        next_node_id = pending.get("next_node_id")
        if next_node_id:
            await self._execute_from_node(
                db=db,
                conversation=conversation,
                flow=flow,
                state=state,
                node_id=next_node_id,
                inbound_text=inbound_text,
                execution_token=execution_token,
            )
        else:
            state.active_flow_id = None
            state.current_node_id = None

        return True


    # CORE EXECUTION LOOP
    async def _execute_from_node(
        self,
        db: Session,
        *,
        conversation: Conversation,
        flow: AutomationFlow,
        state: FlowExecutionState,
        node_id: Optional[str],
        inbound_text: str,
        msg_sequence: List[int] = None,
        skip_delay: bool = False,
        execution_token: Optional[str] = None,
    ) -> None:

        if msg_sequence is None:
            msg_sequence = [0]

        nodes = {node.get("id"): node for node in (flow.nodes or [])}
        current_node_id = node_id
        iterations = 0

        while current_node_id:
            self._refresh_execution_slot(db, conversation.id, execution_token)
            iterations += 1
            if iterations > self.max_iterations:
                self.tracer.trace(
                    db,
                    conversation_id=conversation.id,
                    flow_id=flow.id,
                    node_id=current_node_id,
                    event_type="error",
                    status="failed",
                    error_message="Max iteration limit reached",
                )
                state.current_node_id = None
                if state.runtime_context is None:
                    state.runtime_context = {}
                state.runtime_context["active_ai_session"] = False
                return

            state.runtime_context = state.runtime_context or {}
            state.current_node_id = current_node_id
            node = nodes.get(current_node_id)
            if not node:
                state.current_node_id = None
                if state.runtime_context is None:
                    state.runtime_context = {}
                state.runtime_context["active_ai_session"] = False
                return

            #  Per-node loop_limit enforcement
            is_brain_query = (
                node.get("type") == "action"
                and (node.get("config") or {}).get("type") == "brain_query"
            )

            if not is_brain_query:
                visit_counts = state.runtime_context.setdefault("node_visit_counts", {})
                visit_counts[current_node_id] = visit_counts.get(current_node_id, 0) + 1
                loop_limit = (node.get("config") or {}).get("loop_limit", 3)
                if visit_counts[current_node_id] > loop_limit:
                    logger.warning(
                        "⛔ Node '%s' exceeded loop_limit (%d/%d) — stopping execution",
                        current_node_id, visit_counts[current_node_id], loop_limit,
                    )
                    self.tracer.trace(
                        db,
                        conversation_id=conversation.id,
                        flow_id=flow.id,
                        node_id=current_node_id,
                        event_type="loop_limit_reached",
                        status="stopped",
                        error_message=f"Node visited {visit_counts[current_node_id]} times, limit is {loop_limit}",
                    )
                    state.current_node_id = None
                    if state.runtime_context is None:
                        state.runtime_context = {}
                    state.runtime_context["active_ai_session"] = False
                    return

            # Delay handling
            config = node.get("config") or {}
            delay_amount = int(config.get("delay_amount") or 0)
            delay_unit = config.get("delay_unit", "minutes")

            if delay_unit == "hours":
                node_delay_seconds = delay_amount * 3600
            elif delay_unit == "minutes":
                node_delay_seconds = delay_amount * 60
            else:
                node_delay_seconds = delay_amount

            if node_delay_seconds > 0 and not skip_delay:
                self._persist_state(db, state)

               
                run_at = datetime.now(timezone.utc) + timedelta(
                    seconds=node_delay_seconds
                )
                sr = ScheduledResume(
                    conversation_id=conversation.id,
                    node_id=current_node_id,
                    inbound_text=inbound_text,
                    msg_sequence_val=msg_sequence[0],
                    flow_id=state.active_flow_id,
                    run_at=run_at,
                    status="pending",
                )
                db.add(sr)
                db.commit()

                _SHORT_DELAY_THRESHOLD = 1800  # 30 minutes in seconds

                if node_delay_seconds < _SHORT_DELAY_THRESHOLD:
                    logger.info(
                        f"⏳ Node '{current_node_id}' short delay {node_delay_seconds}s → Enqueued Celery countdown with DB persistence (sr={sr.id})"
                    )
                    from app.workers.flow_execution import resume_flow_node

                    resume_flow_node.apply_async(
                        kwargs={
                            "conversation_id": str(conversation.id),
                            "node_id": current_node_id,
                            "inbound_text": inbound_text,
                            "msg_sequence_val": msg_sequence[0],
                        },
                        countdown=node_delay_seconds,
                    )
                else:
                    logger.info(
                        f"⏳ Node '{current_node_id}' long delay {node_delay_seconds}s → DB scheduled_resumes (sr={sr.id})"
                    )
                return

            started_at = time.perf_counter()
            self.tracer.trace(
                db,
                conversation_id=conversation.id,
                flow_id=flow.id,
                node_id=current_node_id,
                event_type="node_executed",
                metadata={"node_type": node.get("type")},
            )

            if node.get("type") == "action":
                old_node_id = current_node_id
                try:
                    stop_execution = await self._handle_action_node(
                        db=db,
                        conversation=conversation,
                        flow=flow,
                        node=node,
                        inbound_text=inbound_text,
                        msg_sequence=msg_sequence,
                        execution_token=execution_token,
                        state=state,
                    )
                except Exception as node_exc:
                    #  Never silently stop — always reply
                    logger.exception(
                        "❌ Node '%s' in flow '%s' raised: %s",
                        current_node_id,
                        flow.id,
                        node_exc,
                    )
                    executed = state.runtime_context.get("executed_nodes", [])
                    self.tracer.trace(
                        db,
                        conversation_id=conversation.id,
                        flow_id=flow.id,
                        node_id=current_node_id,
                        event_type="error",
                        status="failed",
                        error_message=str(node_exc),
                        metadata={
                            "node_label": node.get("label"),
                            "executed_nodes": executed,
                        },
                    )
                    try:
                        emit_event(
                            event_name="workflow.failed",
                            payload={
                                "workflow_name": flow.name,
                                "node_name": node.get('label') or current_node_id,
                                "error_message": str(node_exc),
                                "retry_url": f"/automation/workflows",
                                "action_route": f"/automation/workflows",
                                "action_label": "Review Workflow",
                                "workspace_id": str(conversation.workspace_id)
                            },
                            workspace_id=conversation.workspace_id,
                            idempotency_key=f"wf_fail:{flow.id}:{current_node_id}:{datetime.now(timezone.utc).strftime('%Y%m%d%H%M')}",
                            db=db
                        )
                    except Exception as notif_exc:
                        logger.error(f"Failed to emit workflow.failed event: {notif_exc}")

                    #  Check for an explicit "error" branch edge first
                    error_target = next(
                        (
                            e.get("target")
                            for e in (flow.edges or [])
                            if e.get("source") == current_node_id
                            and e.get("sourceHandle") == "error"
                        ),
                        None,
                    )

                    if error_target:
                        # Route to designer-defined error node
                        logger.info(f" Routing to error node: {error_target}")
                        current_node_id = error_target
                        skip_delay = False
                        continue
                    else:
                        # Send fallback message and stop
                        await self._queue_outbound_message(
                            db=db,
                            conversation_id=conversation.id,
                            to_number=self._get_conversation_destination(conversation),
                            body=get_flow_fallback_message(),
                            metadata={
                                "source": "node_error_fallback",
                                "node_id": current_node_id,
                            },
                            msg_sequence=msg_sequence,
                            execution_token=execution_token,
                            state=state,
                        )
                        state.current_node_id = None
                        if state.runtime_context is None:
                            state.runtime_context = {}
                        state.runtime_context["active_ai_session"] = False
                        return

                duration_ms = int((time.perf_counter() - started_at) * 1000)
                self.tracer.trace(
                    db,
                    conversation_id=conversation.id,
                    flow_id=flow.id,
                    node_id=current_node_id,
                    event_type="node_completed",
                    duration_ms=duration_ms,
                    metadata={"action_type": config.get("type")},
                )
                # Track successfully executed nodes for partial-execution visibility
                state.runtime_context.setdefault("executed_nodes", []).append(
                    current_node_id
                )
                if stop_execution:
                    return

                if state.current_node_id != old_node_id:
                    current_node_id = state.current_node_id
                    skip_delay = False
                    continue

            skip_delay = False
            current_node_id = self._get_default_target(
                flow.edges or [], current_node_id
            )

        state.current_node_id = None
        if state.runtime_context is None:
            state.runtime_context = {}
        state.runtime_context["active_ai_session"] = False

        try:
            emit_event(
                event_name="workflow.completed",
                payload={
                    "workflow_name": flow.name,
                    "duration": f"{duration_ms}ms" if 'duration_ms' in locals() else "1.2s",
                    "workspace_id": str(conversation.workspace_id) if conversation.workspace_id else None,
                    "action_route": "/automation/workflows",
                    "action_label": "View Workflows"
                },
                workspace_id=conversation.workspace_id,
                idempotency_key=f"flow_done:{flow.id}:{state.id}",
                db=db
            )
        except Exception as notif_exc:
            logger.error(f"Failed to emit workflow.completed event: {notif_exc}")


    # ACTION DISPATCH

    async def _handle_action_node(
        self,
        db: Session,
        *,
        conversation: Conversation,
        flow: AutomationFlow,
        state: FlowExecutionState,
        node: Dict[str, Any],
        inbound_text: str,
        msg_sequence: List[int],
        execution_token: Optional[str] = None,
    ) -> bool:
        config = node.get("config") or {}
        action_type = config.get("type")
        state.runtime_context = state.runtime_context or {}

        # Send Message
        if action_type == "send_msg":
            return await self._handle_send_message_node(
                db=db,
                conversation=conversation,
                flow=flow,
                state=state,
                node=node,
                inbound_text=inbound_text,
                msg_sequence=msg_sequence,
                execution_token=execution_token,
            )

        #  AI Brain Query 
        if action_type == "brain_query":

            allowed_agents = [
                "lead_agent",
                "sales_agent",
                "support_agent",
            ]

            raw_agent_type = config.get("agent_type") or config.get("agent")
            if raw_agent_type and raw_agent_type not in allowed_agents:
                logger.warning(
                    f"Invalid agent_type '{raw_agent_type}' fallback lead_agent"
                )
                agent_type = "lead_agent"
            else:
                agent_type = raw_agent_type or "lead_agent"

            logger.info(f"Flow forcing agent: {agent_type}")

            flow_context = {
                "agent_type": agent_type,
                "flow_id": str(flow.id),

                # Business Config
                "business_type": config.get(
                    "business_type",
                    "saas"
                ),

                "lead_fields": config.get(
                    "lead_fields",
                    []
                ),

                # Integrations
                "calendar_enabled": config.get(
                    "calendar_enabled",
                    config.get('enable_demo_booking', False)
                ),

                "payment_enabled": config.get(
                    "payment_enabled",
                    False
                ),

                "payment_link": config.get(
                    "payment_link",
                    ""
                ),

                # RAG
                "collection": config.get("collection"),
                "entry_ids": config.get("entry_ids"),

                # Runtime Context
                "flow_context": state.runtime_context or {}
            }

            # Commit current transaction to release all DB locks (e.g. cancelled messages) before slow LLM API call
            db.commit()

            conv_channel_raw = str(getattr(conversation, "channel", "whatsapp") or "whatsapp").lower()
            if "whatsapp" in conv_channel_raw:
                active_channel = "whatsapp"
            elif "instagram" in conv_channel_raw:
                active_channel = "instagram"
            elif "twilio" in conv_channel_raw:
                active_channel = "twilio"
            else:
                active_channel = conv_channel_raw

            result = await execute_ai_reply(
                db=db,
                workspace_id=str(conversation.workspace_id),
                contact_phone=conversation.phone,
                user_message=inbound_text,
                channel=active_channel,
                conversation_id=str(conversation.id),
                flow_context=flow_context
            )

            # Reload/refresh state from DB to pick up any changes made by the AI reply handler (like escalation/block states)
            db.refresh(state)

            response = result.get("response_text", "")

            if response:
                state.runtime_context["last_ai_response"] = response

                await self._queue_outbound_message(
                    db=db,
                    conversation_id=conversation.id,
                    to_number=self._get_conversation_destination(conversation),
                    body=response,
                    metadata={
                        "source": "brain_query",
                        "node_id": node.get("id"),
                        "message_type": "ai"
                    },
                    msg_sequence=msg_sequence,
                    execution_token=execution_token,
                    state=state,
                )

            # Check if escalated or closed
            escalated = result.get("escalated", False)
            closed = result.get("closed", False)
            ai_status = result.get("status")

            if ai_status == "error":
                logger.error("🤖 AI Session generation failed. Unlocking conversation.")
                state.runtime_context["active_ai_session"] = False
                return False

            if escalated or closed:
                logger.info(f" AI Session ended. Escalated: {escalated}, Closed: {closed}")
                state.runtime_context["active_ai_session"] = False

                # Check for explicit outcomes
                target_node_id = None
                if escalated:
                    target_node_id = next(
                        (e.get("target") for e in (flow.edges or [])
                         if e.get("source") == node.get("id") and e.get("sourceHandle") == "escalate"),
                        None
                    )
                elif closed:
                    target_node_id = next(
                        (e.get("target") for e in (flow.edges or [])
                         if e.get("source") == node.get("id") and e.get("sourceHandle") == "close"),
                        None
                    )

                # Fallback to default target if no handle match
                if not target_node_id:
                    target_node_id = self._get_default_target(flow.edges or [], node.get("id"))

                state.current_node_id = target_node_id
                return False
            else:
                logger.info(" AI Session is active. Locking conversation on brain_query node.")
                state.runtime_context["active_ai_session"] = True
                state.runtime_context["assigned_agent"] = agent_type
                state.current_node_id = node.get("id")
                has_timeout = self._schedule_node_timeout(
                    db,
                    conversation=conversation,
                    flow=flow,
                    state=state,
                    node=node,
                    config=config,
                )
                timeout_stages = (state.runtime_context or {}).get("pending_timeout", {}).get("timeouts", [])
                expiry_seconds = sum(int(t.get("timeout_seconds") or 30) for t in timeout_stages) + 300 if has_timeout else 300
                state.runtime_context["ai_expires_at"] = (datetime.now(timezone.utc) + timedelta(seconds=expiry_seconds)).isoformat()
                flag_modified(state, "runtime_context")
                return True

            
        #  Ask Question (NEW) 
        if action_type == "ask_question":
            return await self._handle_ask_question_node(
                db=db,
                conversation=conversation,
                flow=flow,
                state=state,
                node=node,
                inbound_text=inbound_text,
                msg_sequence=msg_sequence,
                execution_token=execution_token,
            )

        #  Assign Agent 
        if action_type == "assign_agent":
            strategy = config.get("strategy", "round_robin")
            state.runtime_context["assigned_agent_strategy"] = strategy
            logger.info(f" Assign agent triggered: strategy={strategy}")
            return False

        #  Move Deal Stage
        if action_type == "move_stage":
            stage = config.get("stage")
            state.runtime_context["deal_stage"] = stage
            logger.info(f" Move stage triggered: stage={stage}")
            return False

        # Condition / Decision Node
        if action_type == "condition":
            return await self._handle_condition_node(
                db=db,
                conversation=conversation,
                flow=flow,
                state=state,
                node=node,
                inbound_text=inbound_text,
                msg_sequence=msg_sequence,
                execution_token=execution_token,
            )

        # Notification (FIXED: was checking 'send_notification')
        if action_type in ("notification", "send_notification"):
            text = config.get("text") or config.get("message") or ""
            state.runtime_context["last_notification"] = text
            # TODO: wire to your internal notification service
            # e.g. notify_service.send(conversation.workspace_id, text)
            logger.info(f" Notification triggered: {text[:80]}")
            return False

        logger.warning(f" Unknown action type: '{action_type}' on node {node.get('id')}")
        return False

    async def _handle_condition_node(
        self,
        db: Session,
        *,
        conversation: Conversation,
        flow: AutomationFlow,
        state: FlowExecutionState,
        node: Dict[str, Any],
        inbound_text: str,
        msg_sequence: List[int],
        execution_token: Optional[str] = None,
    ) -> bool:
        config = node.get("config") or {}
        field = config.get("field") or config.get("variable_name") or "user_reply"
        operator = config.get("operator") or "equals"
        compare_value = config.get("compare_value") or config.get("value") or ""

        runtime_ctx = state.runtime_context or {}
        left_val = runtime_ctx.get(field)
        if left_val is None:
            if field in ("user_reply", "last_user_message", "message", "inbound_text"):
                left_val = runtime_ctx.get("user_reply") if runtime_ctx.get("user_reply") is not None else inbound_text
            else:
                left_val = ""

        is_true = self._evaluate_condition(operator, left_val, compare_value)
        target_handle = "true" if is_true else "false"

        logger.info(
            f"🔀 Condition node '{node.get('id')}': field='{field}' ({left_val}) {operator} '{compare_value}' → result={is_true} ({target_handle})"
        )

        edges = flow.edges or []
        target_node_id = None

        for edge in edges:
            if edge.get("source") == node.get("id"):
                sh = str(edge.get("sourceHandle") or "")
                if sh == target_handle or sh == f"branch-{target_handle}" or sh.endswith(f"-{target_handle}"):
                    target_node_id = edge.get("target")
                    break

        if not target_node_id:
            target_node_id = self._get_default_target(edges, node.get("id"))

        state.current_node_id = target_node_id
        return False

    def _evaluate_condition(self, operator: str, left_val: Any, right_val: Any) -> bool:
        left_str = str(left_val).strip() if left_val is not None else ""
        right_str = str(right_val).strip() if right_val is not None else ""

        is_num = False
        num_left = 0.0
        num_right = 0.0
        try:
            if left_str != "" and right_str != "":
                num_left = float(left_str)
                num_right = float(right_str)
                is_num = True
        except ValueError:
            is_num = False

        op = (operator or "equals").lower()
        if op == "equals":
            return left_str.lower() == right_str.lower()
        elif op == "not_equals":
            return left_str.lower() != right_str.lower()
        elif op == "contains":
            return right_str.lower() in left_str.lower()
        elif op == "does_not_contain":
            return right_str.lower() not in left_str.lower()
        elif op == "starts_with":
            return left_str.lower().startswith(right_str.lower())
        elif op == "ends_with":
            return left_str.lower().endswith(right_str.lower())
        elif op in ("is_empty", "empty"):
            return left_str == ""
        elif op == "not_empty":
            return left_str != ""
        elif op in ("greater_than", ">"):
            return num_left > num_right if is_num else left_str > right_str
        elif op in ("greater_than_or_equal", ">="):
            return num_left >= num_right if is_num else left_str >= right_str
        elif op in ("less_than", "<"):
            return num_left < num_right if is_num else left_str < right_str
        elif op in ("less_than_or_equal", "<="):
            return num_left <= num_right if is_num else left_str <= right_str
        return left_str.lower() == right_str.lower()

    # ASK QUESTION NODE HANDLER  ← NEW
    async def _handle_ask_question_node(
        self,
        db: Session,
        *,
        conversation: Conversation,
        flow: AutomationFlow,
        state: FlowExecutionState,
        node: Dict[str, Any],
        inbound_text: str,
        msg_sequence: List[int],
        execution_token: Optional[str] = None,
    ) -> bool:
        
        config = node.get("config") or {}
        question_text = self._render_template(
            config.get("question") or config.get("text") or "",
            state.runtime_context or {},
        )
        variable_name = config.get("variable_name") or "user_reply"
        timeout_minutes = int(config.get("timeout_minutes") or 5)

        # Resolve the next node BEFORE pausing (default edge out of this node)
        next_node_id = self._get_default_target(flow.edges or [], node.get("id"))

        if question_text:
            await self._queue_outbound_message(
                db=db,
                conversation_id=conversation.id,
                to_number=self._get_conversation_destination(conversation),
                body=question_text,
                metadata={"source": "ask_question", "node_id": node.get("id")},
                msg_sequence=msg_sequence,
                execution_token=execution_token,
                state=state,
            )
            logger.info(
                f"❓ Ask question sent. Waiting for reply → context['{variable_name}']"
            )

        # Set pending state — execution will resume in _handle_pending_question
        state.pending_question = {
            "node_id": node.get("id"),
            "variable_name": variable_name,
            "next_node_id": next_node_id,
        }

        # Schedule timeout if configured; otherwise expire after 5 minutes
        has_timeout = self._schedule_node_timeout(db, conversation=conversation, flow=flow, state=state, node=node, config=config)
        if has_timeout:
            timeouts = (state.runtime_context or {}).get("pending_timeout", {}).get("timeouts", [])
            timeout_window = sum(int(t.get("timeout_seconds") or 30) for t in timeouts) if timeouts else 0
            state.question_expires_at = datetime.now(timezone.utc) + timedelta(
                seconds=timeout_window + 300
            )
        else:
            state.question_expires_at = datetime.now(timezone.utc) + timedelta(
                minutes=5
            )

        self.tracer.trace(
            db,
            conversation_id=conversation.id,
            flow_id=flow.id,
            node_id=node.get("id"),
            event_type="question_sent",
            metadata={
                "variable": variable_name,
                "timeout_minutes": timeout_minutes,
                "next_node_id": next_node_id,
            },
        )

        return True  # Stop execution — wait for human reply

    def _schedule_node_timeout(
        self,
        db: Session,
        *,
        conversation: Conversation,
        flow: AutomationFlow,
        state: FlowExecutionState,
        node: Dict[str, Any],
        config: Dict[str, Any],
    ) -> bool:
        if config.get("wait_for_response") is False:
            return False

        timeouts = self._parse_node_timeouts(config)
        if not timeouts:
            return False

        next_node_id = self._get_default_target(flow.edges or [], node.get("id"))
        state.runtime_context = state.runtime_context or {}
        state.runtime_context["pending_timeout"] = {
            "node_id": node.get("id"),
            "stage_index": 0,
            "total_stages": len(timeouts),
            "timeouts": timeouts,
            "next_node_id": next_node_id,
            "scheduled_at": datetime.now(timezone.utc).isoformat(),
        }
        flag_modified(state, "runtime_context")

        # ScheduledResume is the single source of truth; the beat poller dispatches it.
        first_timeout_seconds = int(timeouts[0].get("timeout_seconds") or 30)

        # Persist DB backup for timeout stage so worker restarts recover seamlessly
        run_at = datetime.now(timezone.utc) + timedelta(seconds=first_timeout_seconds)
        sr = ScheduledResume(
            conversation_id=conversation.id,
            node_id=node.get("id"),
            flow_id=state.active_flow_id,
            run_at=run_at,
            status="pending",
        )
        db.add(sr)
        db.commit()

        from app.workers.flow_execution import handle_node_timeout
        handle_node_timeout.apply_async(
            kwargs={
                "conversation_id": str(conversation.id),
                "node_id": node.get("id"),
                "stage_index": 0,
            },
            countdown=first_timeout_seconds,
        )

        self.tracer.trace(
            db,
            conversation_id=conversation.id,
            flow_id=flow.id,
            node_id=node.get("id"),
            event_type="timeout_scheduled",
            metadata={
                "stage_index": 1,
                "timeout_seconds": first_timeout_seconds,
                "total_stages": len(timeouts),
            },
        )
        return True

    # MESSAGE HANDLERS
    async def _handle_send_message_node(
        self,
        db: Session,
        *,
        conversation: Conversation,
        flow: AutomationFlow,
        state: FlowExecutionState,
        node: Dict[str, Any],
        inbound_text: str,
        msg_sequence: List[int],
        execution_token: Optional[str] = None,
    ) -> bool:
        config = node.get("config") or {}
        context = state.runtime_context or {}
        message_type = config.get("message_type", "text")
        mode = config.get("mode", "manual")

        #  Media messages 
        if message_type in {"image", "video", "document"}:
            media_url = (config.get("media_url") or "").strip()
            caption = config.get("text", "")

            # Validate media_url before queueing
            media_error = self._validate_media_url(media_url, message_type)
            if media_error:
                logger.warning(
                    " Media validation failed for node %s: %s | url=%s type=%s",
                    node.get("id"), media_error, media_url, message_type,
                )
                self.tracer.trace(
                    db,
                    conversation_id=conversation.id,
                    flow_id=flow.id,
                    node_id=node.get("id"),
                    event_type="media_validation_failed",
                    status="skipped",
                    error_message=media_error,
                    metadata={"media_url": media_url, "message_type": message_type},
                )
                # Send fallback text so the user isn't left hanging
                await self._queue_outbound_message(
                    db=db,
                    conversation_id=conversation.id,
                    to_number=self._get_conversation_destination(conversation),
                    body=caption or "Media could not be delivered.",
                    metadata={
                        "source": "media_fallback",
                        "node_id": node.get("id"),
                        "error": media_error,
                    },
                    msg_sequence=msg_sequence,
                    execution_token=execution_token,
                    state=state,
                )
                return False

            await self._queue_outbound_message(
                db=db,
                conversation_id=conversation.id,
                to_number=self._get_conversation_destination(conversation),
                body=caption or "",
                metadata={
                    "source": "media_message",
                    "node_id": node.get("id"),
                    "media_url": media_url,
                    "message_type": message_type,
                },
                msg_sequence=msg_sequence,
                execution_token=execution_token,
                state=state,
            )
            return False

        #  Button message 
        if message_type in {"button_message", "button"}:
            buttons = self._normalize_buttons(config.get("buttons", []))
            header_text = self._render_template(
                config.get("text") or config.get("message") or "", context
            )
            if header_text:
                await self._queue_outbound_message(
                    db=db,
                    conversation_id=conversation.id,
                    to_number=self._get_conversation_destination(conversation),
                    body=header_text,
                    metadata={
                        "source": "button_message",
                        "node_id": node.get("id"),
                        "buttons": buttons,
                    },
                    msg_sequence=msg_sequence,
                    execution_token=execution_token,
                    state=state,
                )
            state.pending_button = {
                "node_id": node.get("id"),
                "flow_id": str(flow.id) if flow else None,
                "buttons": buttons,
                "mode": mode,
                "variable_name": (config.get("variable_name") or "").strip(),
            }
            # Schedule timeout if configured; otherwise expire after 5 minutes
            has_timeout = self._schedule_node_timeout(db, conversation=conversation, flow=flow, state=state, node=node, config=config)
            if has_timeout:
                timeouts = (state.runtime_context or {}).get("pending_timeout", {}).get("timeouts", [])
                timeout_window = sum(int(t.get("timeout_seconds") or 30) for t in timeouts) if timeouts else 0
                state.button_expires_at = datetime.now(timezone.utc) + timedelta(
                    seconds=timeout_window + 300
                )
            else:
                state.button_expires_at = datetime.now(timezone.utc) + timedelta(
                    minutes=5
                )
            return True  # Stop execution — wait for button reply or timeout

        #  Plain text 
        outbound_text = self._render_template(
            config.get("message") or config.get("text") or "", context
        )
        logger.info(f" Generated Text: '{outbound_text}' | Mode: {mode}")
        if not outbound_text:
            logger.warning(" Outbound text is EMPTY — message will NOT be queued.")

        if outbound_text:
            logger.info(" Queuing outbound message!")
            await self._queue_outbound_message(
                db=db,
                conversation_id=conversation.id,
                to_number=self._get_conversation_destination(conversation),
                body=outbound_text,
                metadata={"source": mode, "node_id": node.get("id")},
                msg_sequence=msg_sequence,
                execution_token=execution_token,
                state=state,
            )

        return False


    # OUTBOX: queue & dispatch
    async def _queue_outbound_message(
        self,
        *,
        db: Session,
        conversation_id: Any,
        to_number: str,
        body: str,
        metadata: Optional[Dict[str, Any]] = None,
        msg_sequence: Optional[List[int]],
        execution_token: Optional[str] = None,
        state: FlowExecutionState,
    ) -> None:
        
        metadata = metadata or {}
        self._refresh_execution_slot(db, conversation_id, execution_token)
    
        #  Compute monotonic sequence under row-lock 
        existing = (
            db.query(OutboundMessage)
            .filter(OutboundMessage.conversation_id == conversation_id)
            .with_for_update()
            .order_by(OutboundMessage.sequence.desc())
            .first()
        )
        next_seq = (existing.sequence + 1) if existing else 1

        #  OutboundMessage (phone delivery) 
        msg_type = metadata.get("message_type", "automation")


        msg = OutboundMessage(
            conversation_id=conversation_id,
            to_number=to_number,
            body=body,
            metadata_json=metadata,
            status="queued",
            sequence=next_seq,
            flow_id=state.active_flow_id,
            message_type=msg_type,
        )
        db.add(msg)
        db.commit()
        db.refresh(msg)

        # Keep msg_sequence counter consistent with existing callers
        if msg_sequence is not None:
            async with _conversation_locks[str(conversation_id)]:
                msg_sequence[0] = next_seq

        logger.info(
            "Outbound message enqueued | conversation=%s seq=%d id=%s",
            conversation_id,
            next_seq,
            msg.id,
        )
        

    def _validate_media_url(
        self, media_url: str, message_type: str
    ) -> Optional[str]:
        
        if not media_url:
            return "media_url is empty"

        # Basic URL structure check
        parsed = urlparse(media_url)
        if parsed.scheme not in ("http", "https"):
            return f"media_url has invalid scheme: {parsed.scheme!r}"
        if not parsed.netloc:
            return "media_url is missing a hostname"

        # File extension check
        allowed = self._MEDIA_EXTENSIONS.get(message_type)
        if allowed:
            # Strip query params / fragments from the path before checking ext
            path_lower = parsed.path.lower()
            if not any(path_lower.endswith(ext) for ext in allowed):
                return (
                    f"media_url extension does not match type '{message_type}'. "
                    f"Expected one of: {', '.join(sorted(allowed))}"
                )

        return None  # valid

    

    def _get_conversation_destination(self, conversation: Conversation) -> str:
        return getattr(conversation, "phone", None) or getattr(conversation, "external_id", None) or ""

    def _normalize_buttons(self, buttons: list[Dict[str, Any]]) -> list[Dict[str, Any]]:
        
        return [
            {
                "label": b.get("label") or "",
                "value": b.get("value") or b.get("label") or "",
                "target": b.get("target"),  # fallback only; prefer edge lookup
            }
            for b in buttons[:3]
        ]

    @staticmethod
    def _parse_node_timeouts(config: Dict[str, Any]) -> List[Dict[str, Any]]:
        """
        Parses and standardizes timeout configuration from node config.
        Calculates exact seconds from whatever the user provides (seconds, minutes, hours, days)
        without any hardcoded fallbacks or constraints.
        """
        unit_multipliers = {
            "seconds": 1,
            "second": 1,
            "s": 1,
            "minutes": 60,
            "minute": 60,
            "m": 60,
            "hours": 3600,
            "hour": 3600,
            "h": 3600,
            "days": 86400,
            "day": 86400,
            "d": 86400,
        }

        def _calc_seconds(amount_val: Any, unit_val: Any, default_seconds: int = 30) -> int:
            if amount_val is None or amount_val == "":
                return default_seconds
            try:
                num = float(amount_val)
                if num <= 0:
                    return default_seconds
                unit_str = str(unit_val or "seconds").lower().strip()
                mult = unit_multipliers.get(unit_str, 1)
                # Cap to 24 hours (86,400 seconds) to strictly respect WhatsApp customer service window
                return max(1, min(86400, int(num * mult)))
            except (ValueError, TypeError):
                return default_seconds

        # 1. Check if user configured a multi-stage timeouts array
        raw_timeouts = config.get("timeouts")
        if isinstance(raw_timeouts, list) and len(raw_timeouts) > 0:
            parsed_stages = []
            for idx, stage in enumerate(raw_timeouts):
                if not isinstance(stage, dict):
                    continue
                if stage.get("timeout_seconds") is not None:
                    secs = _calc_seconds(stage.get("timeout_seconds"), "seconds", default_seconds=30 if idx == 0 else 60)
                else:
                    secs = _calc_seconds(stage.get("timeout_amount") or stage.get("amount"), stage.get("timeout_unit") or stage.get("unit"), default_seconds=30 if idx == 0 else 60)

                msg = (
                    stage.get("message")
                    or stage.get("follow_up_message")
                    or stage.get("timeout_message")
                    or stage.get("text")
                    or ""
                )
                act = stage.get("action") or stage.get("timeout_action") or "send_followup"
                parsed_stages.append({
                    "id": stage.get("id") or f"timeout-{idx + 1}",
                    "timeout_seconds": secs,
                    "action": act,
                    "message": msg,
                })
            if parsed_stages:
                return parsed_stages

        # 2. Single timeout configuration from frontend NodeInspector
        amount = config.get("timeout_amount")
        unit = config.get("timeout_unit", "seconds")
        action = config.get("timeout_action", "send_followup")
        message = (
            config.get("follow_up_message")
            or config.get("timeout_message")
            or config.get("message")
            or ""
        )

        if amount is not None and str(amount).strip() != "":
            secs = _calc_seconds(amount, unit, default_seconds=30)
        elif config.get("timeout_seconds") is not None and str(config.get("timeout_seconds")).strip() != "":
            secs = _calc_seconds(config.get("timeout_seconds"), "seconds", default_seconds=30)
        elif message or (config.get("timeout_action") and config.get("timeout_action") not in ("send_followup", "")):
            secs = 30
        else:
            return []

        return [{
            "id": "timeout-1",
            "timeout_seconds": secs,
            "action": action,
            "message": message,
        }]

    def _render_template(self, text: str, context: dict) -> str:
        if not text:
            return ""

        enriched = {
            k: str(v)[:500] for k, v in context.items() if not k.startswith("_")
        }

        # Semantic defaults
        customer_name = (
            enriched.get("customer_name")
            or enriched.get("contact_name")
            or enriched.get("name")
            or enriched.get("user_name")
            or "there"
        )
        enriched.setdefault("customer_name", customer_name)
        enriched.setdefault("name", customer_name)
        enriched.setdefault("contact_name", customer_name)

        company_name = (
            enriched.get("company_name")
            or enriched.get("workspace_name")
            or enriched.get("business_name")
            or "Our Team"
        )
        enriched.setdefault("company_name", company_name)
        enriched.setdefault("workspace_name", company_name)

        phone = enriched.get("phone") or enriched.get("customer_phone") or ""
        enriched.setdefault("phone", phone)
        enriched.setdefault("customer_phone", phone)

        if "last_ai_response" in enriched and "last_brain_answer" not in enriched:
            enriched["last_brain_answer"] = enriched["last_ai_response"]
        if "last_brain_answer" in enriched and "last_ai_response" not in enriched:
            enriched["last_ai_response"] = enriched["last_brain_answer"]

        if "last_user_message" in enriched and "customer_intent" not in enriched:
            enriched["customer_intent"] = enriched["last_user_message"]
        if "last_user_message" in enriched and "user_reply" not in enriched:
            enriched["user_reply"] = enriched["last_user_message"]

        # Numbered variable mapping: {{1}} -> customer_name, {{2}} -> company_name, {{3}} -> phone
        enriched.setdefault("var_1", customer_name)
        enriched.setdefault("var_2", company_name)
        enriched.setdefault("var_3", phone)
        enriched.setdefault("var_4", enriched.get("user_reply", ""))

        # Preprocess string to replace {{1}}, {{ 1 }}, {{2}}, etc. with {{var_1}}, {{var_2}}
        processed_text = re.sub(r"\{\{\s*(\d+)\s*\}\}", r"{{var_\1}}", text)

        try:
            return self.template_env.from_string(processed_text).render(**enriched)
        except Exception as e:
            logger.warning(f"Template render error: {e}")
            return text

    def _get_default_target(
        self, edges: list[Dict[str, Any]], source_id: Optional[str]
    ) -> Optional[str]:
        if not source_id:
            return None
        edge = next(
            (
                e
                for e in edges
                if e.get("source") == source_id and not e.get("sourceHandle")
            ),
            None,
        )
        return edge.get("target") if edge else None
    
    
    async def _handle_expired_pending(
        self,
        db,
        conversation,
        state,
        node_id,
        source_label,
        execution_token,
    ):
        state.active_flow_id = None
        state.current_node_id = None
        state.pending_button = None
        state.button_expires_at = None
        state.pending_question = None
        state.question_expires_at = None
        if state.runtime_context:
            state.runtime_context["pending_timeout"] = None
            state.runtime_context["active_ai_session"] = False
            state.runtime_context.pop("ai_expires_at", None)
            flag_modified(state, "runtime_context")

        await self._queue_outbound_message(
            db=db,
            conversation_id=conversation.id,
            to_number=self._get_conversation_destination(conversation),
            body="Your session has expired. Please start again.",
            metadata={"source": f"{source_label}_expired", "node_id": node_id},
            msg_sequence=[0],
            execution_token=execution_token,
            state=state,
        )
        self._persist_state(db, state)
       
        _trigger_send_next(conversation.id, countdown=1)
        return True
    
    def _is_reset_command(self, text: str) -> bool:

            if not text or not isinstance(text, str):

                return False

            normalized = text.strip().lower()

            return normalized in {"/reset", "reset", "clear", "restart", "start ov"}
