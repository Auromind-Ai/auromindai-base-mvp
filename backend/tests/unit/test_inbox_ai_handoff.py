import asyncio
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_temp.db")
os.environ.setdefault("SECRET_KEY", "testsecret_12345678901234567890")
os.environ.setdefault("ENCRYPTION_KEY", "MTIzNDU2Nzg5MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTI=")
os.environ.setdefault("ENVIRONMENT", "testing")

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "../..")))

from app.database import Base, SessionLocal, engine
from app.main import app
from app.models.ai_action import ConversationState
from app.models.ai_agent import AIAgent
from app.models.automation import AutomationFlow
from app.models.conversation import ChannelType, Conversation
from app.models.flow_execution import FlowExecutionState
from app.models.scheduled_resume import ScheduledResume
from app.models.user import User
from app.models.workspace import Workspace, WorkspaceMember
from app.routers.auth import get_current_user
from app.services.ai.channel_agent_resolver import (
    is_agent_eligible_for_channel,
    normalize_channel_name,
    resolve_channel_ai_agent,
)
from app.services.automations.flow_service_v2 import (
    FlowServiceV2,
    get_button_mismatch_message,
    get_flow_fallback_message,
)


@pytest.fixture
def db_session():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _create_workspace_context(db):
    user = User(
        id=uuid.uuid4(),
        email=f"inbox_ai_{uuid.uuid4().hex[:8]}@example.com",
        full_name="Test Founder",
    )
    db.add(user)
    ws = Workspace(
        id=uuid.uuid4(),
        name="Test Workspace",
        created_by=user.id,
    )
    db.add(ws)
    member = WorkspaceMember(
        workspace_id=ws.id,
        user_id=user.id,
        role="founder",
        is_active=True,
    )
    db.add(member)
    db.commit()
    db.refresh(user)
    db.refresh(ws)
    return user, ws


def _create_agent(
    db,
    workspace_id,
    *,
    name="Sales Agent",
    status="active",
    is_draft=False,
    whatsapp_enabled=True,
    instagram_enabled=False,
    twilio_enabled=False,
    auto_reply=True,
    sync_crm=True,
):
    agent = AIAgent(
        id=uuid.uuid4(),
        workspace_id=workspace_id,
        name=name,
        status=status,
        is_draft=is_draft,
        channels_config={
            "whatsapp": {"enabled": whatsapp_enabled},
            "instagram": {"enabled": instagram_enabled},
            "twilio": {"enabled": twilio_enabled},
        },
        channel_settings={
            "auto_reply": auto_reply,
            "sync_crm": sync_crm,
        },
        ai_config={"provider": "google", "model": "gemini-2.0-flash"},
        knowledge_config={},
    )
    db.add(agent)
    db.commit()
    db.refresh(agent)
    return agent


def test_normalize_channel_name():
    assert normalize_channel_name(ChannelType.WHATSAPP) == "whatsapp"
    assert normalize_channel_name("meta_whatsapp") == "whatsapp"
    assert normalize_channel_name("instagram_direct") == "instagram"
    assert normalize_channel_name("twilio_sms") == "twilio"


def test_resolver_handles_two_agents_and_explicit_inbox_selection(db_session):
    _, ws = _create_workspace_context(db_session)

    # Agent A supports WhatsApp; Agent B supports only Instagram (created/updated later)
    agent_wa = _create_agent(
        db_session, ws.id, name="WhatsApp Sales", whatsapp_enabled=True, instagram_enabled=False
    )
    agent_ig = _create_agent(
        db_session, ws.id, name="Instagram Support", whatsapp_enabled=False, instagram_enabled=True
    )
    # Touch agent_ig so its updated_at is newer than agent_wa
    agent_ig.description = "Updated IG agent"
    db_session.commit()

    # Unconfigured inbox_ai_config: legacy fallback must skip IG-only agent and pick WhatsApp agent
    resolved_wa = resolve_channel_ai_agent(db_session, ws.id, "whatsapp")
    assert resolved_wa is not None
    assert resolved_wa.id == agent_wa.id

    # Add a second WhatsApp-enabled agent
    agent_wa_2 = _create_agent(
        db_session, ws.id, name="WhatsApp Support", whatsapp_enabled=True
    )

    # Explicit selection in inbox_ai_config pins strictly to agent_wa
    ws.inbox_ai_config = {"whatsapp": {"enabled": True, "agent_id": str(agent_wa.id)}}
    db_session.commit()

    resolved_explicit = resolve_channel_ai_agent(db_session, ws.id, "whatsapp")
    assert resolved_explicit is not None
    assert resolved_explicit.id == agent_wa.id

    # Turning toggle OFF must return None (must NOT fall back to agent_wa_2)
    ws.inbox_ai_config = {"whatsapp": {"enabled": False, "agent_id": str(agent_wa.id)}}
    db_session.commit()
    assert resolve_channel_ai_agent(db_session, ws.id, "whatsapp") is None

    # Re-enable but pause selected agent -> must return None (must NOT fall back to agent_wa_2)
    ws.inbox_ai_config = {"whatsapp": {"enabled": True, "agent_id": str(agent_wa.id)}}
    agent_wa.status = "paused"
    db_session.commit()
    assert resolve_channel_ai_agent(db_session, ws.id, "whatsapp") is None
    assert agent_wa_2.id != agent_wa.id


def test_inbox_ai_config_endpoints_validation_and_persistence(db_session):
    user, ws = _create_workspace_context(db_session)
    agent_ok = _create_agent(db_session, ws.id, name="Valid WA Agent", whatsapp_enabled=True)
    agent_no_wa = _create_agent(db_session, ws.id, name="IG Only Agent", whatsapp_enabled=False, instagram_enabled=True)
    agent_paused = _create_agent(db_session, ws.id, name="Paused WA Agent", status="paused", whatsapp_enabled=True)
    agent_no_autoreply = _create_agent(
        db_session, ws.id, name="No AutoReply Agent", whatsapp_enabled=True, auto_reply=False
    )

    client = TestClient(app)
    app.dependency_overrides[get_current_user] = lambda: user
    try:
        # 1. GET returns eligibility flags
        res = client.get(f"/api/agents/inbox-config?workspace_id={ws.id}&channel=whatsapp")
        assert res.status_code == 200
        body = res.json()
        by_id = {a["id"]: a for a in body["agents"]}
        assert by_id[str(agent_ok.id)]["eligible"] is True
        assert by_id[str(agent_no_wa.id)]["eligible"] is False
        assert by_id[str(agent_paused.id)]["eligible"] is False
        assert by_id[str(agent_no_autoreply.id)]["eligible"] is False

        # 2. Reject enabling without agent_id
        r_missing = client.put(
            f"/api/agents/inbox-config?workspace_id={ws.id}",
            json={"channel": "whatsapp", "enabled": True},
        )
        assert r_missing.status_code == 400

        # 3. Reject agent not enabled for WhatsApp
        r_no_wa = client.put(
            f"/api/agents/inbox-config?workspace_id={ws.id}",
            json={"channel": "whatsapp", "enabled": True, "agent_id": str(agent_no_wa.id)},
        )
        assert r_no_wa.status_code == 400

        # 4. Reject paused agent & auto_reply=False agent
        assert (
            client.put(
                f"/api/agents/inbox-config?workspace_id={ws.id}",
                json={"channel": "whatsapp", "enabled": True, "agent_id": str(agent_paused.id)},
            ).status_code
            == 400
        )
        assert (
            client.put(
                f"/api/agents/inbox-config?workspace_id={ws.id}",
                json={"channel": "whatsapp", "enabled": True, "agent_id": str(agent_no_autoreply.id)},
            ).status_code
            == 400
        )

        # 5. Accept valid agent
        r_ok = client.put(
            f"/api/agents/inbox-config?workspace_id={ws.id}",
            json={"channel": "whatsapp", "enabled": True, "agent_id": str(agent_ok.id)},
        )
        assert r_ok.status_code == 200
        cfg = r_ok.json()["active_channel_config"]
        assert cfg["enabled"] is True
        assert cfg["agent_id"] == str(agent_ok.id)
        assert cfg["effective_agent_name"] == "Valid WA Agent"

        # 6. Turn OFF preserves agent_id for easy re-enabling
        r_off = client.put(
            f"/api/agents/inbox-config?workspace_id={ws.id}",
            json={"channel": "whatsapp", "enabled": False},
        )
        assert r_off.status_code == 200
        cfg_off = r_off.json()["active_channel_config"]
        assert cfg_off["enabled"] is False
        assert cfg_off["agent_id"] == str(agent_ok.id)
    finally:
        app.dependency_overrides.pop(get_current_user, None)


def _setup_flow_and_conversation(db, ws_id, *, with_button=True, with_timeout=True):
    conv = Conversation(
        id=uuid.uuid4(),
        workspace_id=ws_id,
        phone=f"+9199{uuid.uuid4().hex[:8]}",
        channel=ChannelType.WHATSAPP,
        contact_name="Test Customer",
    )
    db.add(conv)

    flow = AutomationFlow(
        id=uuid.uuid4(),
        workspace_id=ws_id,
        name="Welcome Flow",
        status="Active",
        trigger_type="msg_recv",
        nodes=[
            {
                "id": "trigger_1",
                "type": "trigger",
                "config": {"event": "msg_recv", "keywords": ["hi", "hello"], "match_type": "word_match"},
            },
            {
                "id": "btn_1",
                "type": "action",
                "config": {
                    "type": "send_msg",
                    "message_type": "button_message",
                    "text": "What are you looking for?",
                    "buttons": [
                        {"label": "WhatsApp API", "value": "wa_api"},
                        {"label": "Bulk Marketing", "value": "bulk_mkt"},
                        {"label": "AI Automation", "value": "ai_auto"},
                    ],
                },
            },
            {
                "id": "next_ai_auto",
                "type": "action",
                "config": {
                    "type": "send_msg",
                    "message_type": "text",
                    "message": "Great choice! Let's set up AI Automation.",
                },
            },
        ],
        edges=[
            {"id": "e1", "source": "trigger_1", "target": "btn_1"},
            {"id": "e2", "source": "btn_1", "sourceHandle": "ai_auto", "target": "next_ai_auto"},
        ],
    )
    db.add(flow)

    state = FlowExecutionState(
        id=uuid.uuid4(),
        conversation_id=conv.id,
        active_flow_id=flow.id if with_button else None,
        current_node_id="btn_1" if with_button else None,
        pending_button={
            "node_id": "btn_1",
            "flow_id": str(flow.id),
            "buttons": [
                {"label": "WhatsApp API", "value": "wa_api"},
                {"label": "Bulk Marketing", "value": "bulk_mkt"},
                {"label": "AI Automation", "value": "ai_auto"},
            ],
        } if with_button else None,
        button_expires_at=(datetime.now(timezone.utc) + timedelta(minutes=5)) if with_button else None,
        runtime_context={
            "pending_timeout": {
                "node_id": "btn_1",
                "stage_index": 0,
                "timeouts": [{"timeout_seconds": 120, "message": "Still there?"}],
            }
        } if (with_button and with_timeout) else {},
    )
    db.add(state)

    if with_button and with_timeout:
        sr = ScheduledResume(
            conversation_id=conv.id,
            node_id="btn_1",
            flow_id=flow.id,
            run_at=datetime.now(timezone.utc) + timedelta(minutes=2),
            status="pending",
        )
        db.add(sr)

    db.commit()
    db.refresh(conv)
    db.refresh(flow)
    db.refresh(state)
    return conv, flow, state


def test_mid_flow_off_topic_handled_by_ai_then_button_click_resumes_flow(db_session):
    _, ws = _create_workspace_context(db_session)
    agent = _create_agent(db_session, ws.id, name="Orbion AI", whatsapp_enabled=True)
    ws.inbox_ai_config = {"whatsapp": {"enabled": True, "agent_id": str(agent.id)}}
    db_session.commit()

    conv, flow, state = _setup_flow_and_conversation(db_session, ws.id, with_button=True, with_timeout=True)
    service = FlowServiceV2()

    queued_bodies = []

    async def fake_queue(*args, **kwargs):
        queued_bodies.append(kwargs.get("body"))

    ai_replies = []

    def fake_send_reply(db, *, workspace_id, conversation_id, message, metadata=None, is_ai_reply=False, **kwargs):
        ai_replies.append({"message": message, "is_ai_reply": is_ai_reply, "agent_id": (metadata or {}).get("agent_id")})
        return {"status": "sent"}

    with patch.object(service, "_queue_outbound_message", side_effect=fake_queue), \
         patch("app.services.automations.flow_service_v2._trigger_send_next"), \
         patch("app.services.ai.agent_executor.execute_agent_conversation", new=AsyncMock(return_value={
             "reply": "We offer complete Digital Marketing & WhatsApp automation packages!",
             "model_used": "gemini-2.0-flash",
             "provider_used": "google",
             "sources_used": [],
             "execution_time_ms": 120,
         })), \
         patch("app.services.inbox.message_service.MessageService.send_reply", side_effect=fake_send_reply):

        # 1. Customer asks off-flow question "Digital marketing" while buttons are pending
        handled = asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="Digital marketing",
                metadata={},
            )
        )
        assert handled is True

        # Must NOT send "Sorry, something went wrong"
        assert not any("something went wrong" in (b or "").lower() for b in queued_bodies)
        assert len(ai_replies) == 1
        assert ai_replies[0]["is_ai_reply"] is True
        assert ai_replies[0]["agent_id"] == str(agent.id)

        db_session.refresh(state)
        # pending_button preserved & extended ~30 mins; pending_timeout cancelled
        assert state.pending_button is not None
        assert state.runtime_context.get("ai_handoff_during_button") is True
        assert state.runtime_context.get("pending_timeout") is None
        exp = state.button_expires_at if state.button_expires_at.tzinfo else state.button_expires_at.replace(tzinfo=timezone.utc)
        assert (exp - datetime.now(timezone.utc)).total_seconds() > 1500

        pending_sr = db_session.query(ScheduledResume).filter_by(conversation_id=conv.id, status="pending").count()
        assert pending_sr == 0

        # 2. Customer later taps "AI Automation" button -> flow resumes and reaches next_ai_auto!
        handled_btn = asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="AI Automation",
                metadata={"interactive_value": "ai_auto", "interactive_label": "AI Automation"},
            )
        )
        assert handled_btn is True
        db_session.refresh(state)
        assert state.pending_button is None
        assert "Great choice! Let's set up AI Automation." in queued_bodies


def test_expired_ai_handed_off_button_lets_free_text_trigger_new_flow_or_ai(db_session):
    _, ws = _create_workspace_context(db_session)
    agent = _create_agent(db_session, ws.id, name="Orbion AI", whatsapp_enabled=True)
    ws.inbox_ai_config = {"whatsapp": {"enabled": True, "agent_id": str(agent.id)}}
    db_session.commit()

    conv, flow, state = _setup_flow_and_conversation(db_session, ws.id, with_button=True, with_timeout=False)
    state.button_expires_at = datetime.now(timezone.utc) - timedelta(minutes=2)
    state.runtime_context = {"ai_handoff_during_button": True}
    db_session.commit()

    service = FlowServiceV2()
    queued_bodies = []
    ai_replies = []

    async def fake_queue(*args, **kwargs):
        queued_bodies.append(kwargs.get("body"))

    def fake_send_reply(db, *, message, **kwargs):
        ai_replies.append(message)
        return {"status": "sent"}

    with patch.object(service, "_queue_outbound_message", side_effect=fake_queue), \
         patch("app.services.automations.flow_service_v2._trigger_send_next"), \
         patch("app.services.ai.agent_executor.execute_agent_conversation", new=AsyncMock(return_value={
             "reply": "Our plans start at $29/month.",
             "model_used": "gemini-2.0-flash",
             "provider_used": "google",
             "sources_used": [],
             "execution_time_ms": 80,
         })), \
         patch("app.services.inbox.message_service.MessageService.send_reply", side_effect=fake_send_reply):

        # Free text after expired AI-handed-off button should NOT send "session expired"
        handled = asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="What is your pricing?",
                metadata={},
            )
        )
        assert handled is True
        assert not any("expired" in (b or "").lower() for b in queued_bodies)
        assert ai_replies == ["Our plans start at $29/month."]


def test_no_trigger_match_uses_selected_ai_agent_and_trigger_match_still_runs_flow(db_session):
    _, ws = _create_workspace_context(db_session)
    agent = _create_agent(db_session, ws.id, name="Orbion AI", whatsapp_enabled=True)
    ws.inbox_ai_config = {"whatsapp": {"enabled": True, "agent_id": str(agent.id)}}
    db_session.commit()

    conv, flow, state = _setup_flow_and_conversation(db_session, ws.id, with_button=False, with_timeout=False)
    service = FlowServiceV2()
    queued_bodies = []
    ai_replies = []

    async def fake_queue(*args, **kwargs):
        queued_bodies.append(kwargs.get("body"))

    def fake_send_reply(db, *, message, **kwargs):
        ai_replies.append(message)
        return {"status": "sent"}

    with patch.object(service, "_queue_outbound_message", side_effect=fake_queue), \
         patch("app.services.automations.flow_service_v2._trigger_send_next"), \
         patch("app.services.ai.agent_executor.execute_agent_conversation", new=AsyncMock(return_value={
             "reply": "Yes, we support Meta Cloud API!",
             "model_used": "gemini-2.0-flash",
             "provider_used": "google",
             "sources_used": [],
             "execution_time_ms": 90,
         })), \
         patch("app.services.inbox.message_service.MessageService.send_reply", side_effect=fake_send_reply):

        # 1. Message with NO matching trigger keyword -> AI Agent replies
        handled_ai = asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="Do you support Meta Cloud API?",
                metadata={},
            )
        )
        assert handled_ai is True
        assert ai_replies == ["Yes, we support Meta Cloud API!"]

        # 2. Message matching trigger keyword "hi" -> Automation Flow runs normally
        handled_flow = asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="Hi",
                metadata={},
            )
        )
        assert handled_flow is True
        assert "What are you looking for?" in queued_bodies


def test_button_mismatch_when_ai_off_sends_friendly_prompt_and_breaks_loop_on_third_miss(db_session):
    _, ws = _create_workspace_context(db_session)
    agent = _create_agent(db_session, ws.id, name="Orbion AI", whatsapp_enabled=True)
    # Explicitly OFF
    ws.inbox_ai_config = {"whatsapp": {"enabled": False, "agent_id": str(agent.id)}}
    db_session.commit()

    conv, flow, state = _setup_flow_and_conversation(db_session, ws.id, with_button=True, with_timeout=False)
    service = FlowServiceV2()
    queued_bodies = []

    async def fake_queue(*args, **kwargs):
        queued_bodies.append(kwargs.get("body"))

    with patch.object(service, "_queue_outbound_message", side_effect=fake_queue), \
         patch("app.services.automations.flow_service_v2._trigger_send_next"):

        # 1st & 2nd mismatch -> friendly guidance message listing buttons (never "Sorry, something went wrong")
        for _ in range(2):
            asyncio.run(
                service.execute_incoming_message(
                    db_session,
                    conversation_id=conv.id,
                    inbound_text="something else",
                    metadata={},
                )
            )
        assert len(queued_bodies) == 2
        assert "WhatsApp API" in queued_bodies[0]
        assert "something went wrong" not in queued_bodies[0].lower()
        db_session.refresh(state)
        assert state.pending_button is not None

        # 3rd mismatch -> cleanly exits menu so user isn't trapped forever
        asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="still asking something else",
                metadata={},
            )
        )
        db_session.refresh(state)
        assert state.pending_button is None
        assert state.active_flow_id is None
        assert "closed the menu options" in queued_bodies[2].lower()


def test_ask_question_and_human_takeover_remain_intact(db_session):
    _, ws = _create_workspace_context(db_session)
    agent = _create_agent(db_session, ws.id, name="Orbion AI", whatsapp_enabled=True)
    ws.inbox_ai_config = {"whatsapp": {"enabled": True, "agent_id": str(agent.id)}}
    db_session.commit()

    conv, flow, state = _setup_flow_and_conversation(db_session, ws.id, with_button=False, with_timeout=False)
    state.active_flow_id = flow.id
    state.current_node_id = "ask_1"
    state.pending_question = {
        "node_id": "ask_1",
        "flow_id": str(flow.id),
        "variable_name": "customer_name",
        "next_node_id": "next_ai_auto",
    }
    db_session.commit()

    service = FlowServiceV2()
    queued_bodies = []

    async def fake_queue(*args, **kwargs):
        queued_bodies.append(kwargs.get("body"))

    with patch.object(service, "_queue_outbound_message", side_effect=fake_queue), \
         patch("app.services.automations.flow_service_v2._trigger_send_next"), \
         patch.object(service, "_handle_ai_agent_auto_reply", new=AsyncMock(return_value=True)) as mock_ai:

        # 1. ask_question captures free text directly without invoking AI auto-reply
        handled = asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="Veera",
                metadata={},
            )
        )
        assert handled is True
        mock_ai.assert_not_called()
        db_session.refresh(state)
        assert state.runtime_context.get("customer_name") == "Veera"
        assert "Great choice! Let's set up AI Automation." in queued_bodies

        # 2. human_takeover=True stops both flows and AI auto-reply
        conv_state = ConversationState(
            workspace_id=ws.id,
            conversation_id=conv.id,
            human_takeover=True,
        )
        db_session.add(conv_state)
        db_session.commit()

        handled_paused = asyncio.run(
            service.execute_incoming_message(
                db_session,
                conversation_id=conv.id,
                inbound_text="Hello?",
                metadata={},
            )
        )
        assert handled_paused is False
        mock_ai.assert_not_called()


def test_helper_messages_separation():
    assert "something went wrong" in get_flow_fallback_message().lower()
    msg = get_button_mismatch_message([{"label": "A"}, {"label": "B"}])
    assert "A, B" in msg
    assert "something went wrong" not in msg.lower()
