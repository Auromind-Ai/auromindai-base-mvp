import logging
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.core.security import to_uuid
from app.models.ai_agent import AIAgent
from app.models.workspace import Workspace

logger = logging.getLogger(__name__)

SUPPORTED_INBOX_CHANNELS = ("whatsapp", "instagram", "twilio")

_CHANNEL_ALIASES = {
    "meta_whatsapp": "whatsapp",
    "whatsapp_business": "whatsapp",
    "whatsapp": "whatsapp",
    "ig": "instagram",
    "instagram_direct": "instagram",
    "instagram": "instagram",
    "sms": "twilio",
    "twilio_sms": "twilio",
    "twilio": "twilio",
}


def normalize_channel_name(channel: Any) -> str:
    """Normalize a channel enum/string into a canonical inbox channel key."""
    raw = channel.value if hasattr(channel, "value") else str(channel or "")
    cleaned = raw.strip().lower()
    if "." in cleaned:
        cleaned = cleaned.split(".")[-1]
    return _CHANNEL_ALIASES.get(cleaned, cleaned)


def is_agent_eligible_for_channel(
    agent: Optional[AIAgent],
    channel: str,
    *,
    require_auto_reply: bool = True,
) -> Tuple[bool, Optional[str]]:
    """Verify whether an AIAgent is published, active, and enabled for the given channel."""
    if not isinstance(agent, AIAgent):
        return False, "Agent not found"

    if agent.is_draft or (agent.status or "").lower() == "draft":
        return False, "Agent is still in draft. Publish it first."

    if (agent.status or "").lower() != "active":
        return False, "Agent is currently paused."

    channels_config = agent.channels_config if isinstance(agent.channels_config, dict) else {}
    ch_cfg = channels_config.get(channel)
    if not isinstance(ch_cfg, dict) or not ch_cfg.get("enabled", False):
        label = {"whatsapp": "WhatsApp", "instagram": "Instagram", "twilio": "Twilio SMS"}.get(
            channel, channel.title()
        )
        return False, f"{label} is not enabled on this agent."

    if require_auto_reply:
        channel_settings = agent.channel_settings if isinstance(agent.channel_settings, dict) else {}
        if not channel_settings.get("auto_reply", True):
            return False, "Auto-reply is disabled in this agent's channel settings."

    return True, None


def resolve_channel_ai_agent(
    db: Session,
    workspace_id: Any,
    channel: Any,
    *,
    require_auto_reply: bool = True,
) -> Optional[AIAgent]:
    """
    Resolve the single AI Agent authorized to auto-reply on a workspace channel.

    When workspace.inbox_ai_config has an explicit entry for `channel`, strictly enforce it:
    - disabled -> None
    - enabled -> validate and return ONLY the selected agent_id (never fall back to another agent)

    When `channel` has never been explicitly configured in workspace.inbox_ai_config,
    fall back to the most recently updated eligible active agent for that channel so
    existing workspaces continue working seamlessly.
    """
    ws_uuid = to_uuid(workspace_id)
    if not ws_uuid:
        return None

    channel_name = normalize_channel_name(channel)
    if not channel_name:
        return None

    workspace = db.query(Workspace).filter(Workspace.id == ws_uuid).first()
    inbox_cfg = (
        workspace.inbox_ai_config
        if isinstance(workspace, Workspace) and isinstance(workspace.inbox_ai_config, dict)
        else None
    )

    if inbox_cfg is not None and channel_name in inbox_cfg and isinstance(inbox_cfg.get(channel_name), dict):
        ch_entry = inbox_cfg[channel_name]
        if not ch_entry.get("enabled", False):
            return None

        selected_uuid = to_uuid(ch_entry.get("agent_id"))
        if not selected_uuid:
            return None

        selected_agent = (
            db.query(AIAgent)
            .filter(
                AIAgent.id == selected_uuid,
                AIAgent.workspace_id == ws_uuid,
            )
            .first()
        )
        eligible, reason = is_agent_eligible_for_channel(
            selected_agent, channel_name, require_auto_reply=require_auto_reply
        )
        if not eligible:
            logger.info(
                "[ChannelAgentResolver] Selected Inbox agent '%s' skipped for %s: %s",
                selected_uuid,
                channel_name,
                reason,
            )
            return None
        return selected_agent

    # Legacy fallback when workspace.inbox_ai_config[channel] has never been explicitly set
    candidates = (
        db.query(AIAgent)
        .filter(
            AIAgent.workspace_id == ws_uuid,
            AIAgent.status == "active",
            AIAgent.is_draft == False,
        )
        .order_by(AIAgent.updated_at.desc().nullslast(), AIAgent.created_at.desc())
        .all()
    )
    if not isinstance(candidates, list):
        return None

    for candidate in candidates:
        eligible, _ = is_agent_eligible_for_channel(
            candidate, channel_name, require_auto_reply=require_auto_reply
        )
        if eligible:
            return candidate

    return None


def build_inbox_ai_config_payload(
    db: Session,
    workspace: Workspace,
    channel: str,
) -> Dict[str, Any]:
    """Build Inbox AI config & per-channel agent eligibility list for the frontend."""
    channel_name = normalize_channel_name(channel) or "whatsapp"
    if channel_name not in SUPPORTED_INBOX_CHANNELS:
        channel_name = "whatsapp"

    raw_cfg = workspace.inbox_ai_config if isinstance(workspace.inbox_ai_config, dict) else {}

    agents = (
        db.query(AIAgent)
        .filter(
            AIAgent.workspace_id == workspace.id,
            AIAgent.is_draft == False,
            AIAgent.status != "draft",
        )
        .order_by(AIAgent.updated_at.desc().nullslast(), AIAgent.created_at.desc())
        .all()
    )

    serialized_agents: List[Dict[str, Any]] = []
    for agent in agents:
        eligible, reason = is_agent_eligible_for_channel(
            agent, channel_name, require_auto_reply=True
        )
        item = agent.to_dict()
        item["eligible"] = eligible
        item["ineligible_reason"] = reason
        serialized_agents.append(item)

    channels_state: Dict[str, Dict[str, Any]] = {}
    for ch_key in SUPPORTED_INBOX_CHANNELS:
        explicit_entry = raw_cfg.get(ch_key) if isinstance(raw_cfg.get(ch_key), dict) else None
        effective_agent = resolve_channel_ai_agent(db, workspace.id, ch_key, require_auto_reply=True)

        if explicit_entry is not None:
            selected_id = str(explicit_entry.get("agent_id")) if explicit_entry.get("agent_id") else None
            selected_valid = effective_agent is not None and str(effective_agent.id) == selected_id
            channels_state[ch_key] = {
                "configured": True,
                "enabled": bool(explicit_entry.get("enabled", False)),
                "agent_id": selected_id,
                "effective_agent_id": str(effective_agent.id) if effective_agent else None,
                "effective_agent_name": effective_agent.name if effective_agent else None,
                "selection_valid": selected_valid if explicit_entry.get("enabled", False) else True,
            }
        else:
            channels_state[ch_key] = {
                "configured": False,
                "enabled": effective_agent is not None,
                "agent_id": str(effective_agent.id) if effective_agent else None,
                "effective_agent_id": str(effective_agent.id) if effective_agent else None,
                "effective_agent_name": effective_agent.name if effective_agent else None,
                "selection_valid": True,
            }

    return {
        "channel": channel_name,
        "active_channel_config": channels_state[channel_name],
        "channels": channels_state,
        "agents": serialized_agents,
    }
