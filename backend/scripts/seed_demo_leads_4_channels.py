#!/usr/bin/env python3
"""
Script: seed_demo_leads_4_channels.py
Description: Idempotently seeds 200+ realistic fictional demo leads across
             4 channels (WhatsApp, Instagram, Twilio, Manual) — at least 50
             leads per channel — into the target development workspace.

Usage:
    python scripts/seed_demo_leads_4_channels.py
    python scripts/seed_demo_leads_4_channels.py --workspace-id <workspace_uuid>
    python scripts/seed_demo_leads_4_channels.py --per-channel 50
"""

import argparse
import os
import random
import sys
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(backend_dir, ".env"))
except ImportError:
    pass

if not os.path.exists("/.dockerenv") and "@db:5432" in os.environ.get("DATABASE_URL", ""):
    os.environ["DATABASE_URL"] = os.environ["DATABASE_URL"].replace("@db:5432", "@localhost:5435")

from sqlalchemy import func
from app.database import SessionLocal
from app.models.workspace import Workspace
from app.models.ai_action import Lead
from app.models.conversation import Conversation, ChannelType, ConversationStatus
from app.models.message import Message, SenderType, MessageStatus
from app.models.lead_scoring import LeadScoreHistory

SEED_TAG = "demo_leads_4_channels_v1"

FIRST_NAMES = [
    "Aarav", "Aditi", "Ananya", "Arjun", "Bhavna", "Chirag", "Deepika", "Dev",
    "Divya", "Esha", "Farhan", "Gaurav", "Harish", "Isha", "Jay", "Kabir",
    "Karan", "Kavya", "Keerthi", "Kriti", "Lakshmi", "Manav", "Meera", "Nikhil",
    "Nisha", "Omkar", "Pallavi", "Pranav", "Priya", "Rahul", "Rhea", "Rohan",
    "Sanya", "Siddharth", "Simran", "Sneha", "Tanvi", "Tarun", "Uday", "Varun",
    "Vedant", "Vidya", "Vikram", "Yash", "Zara", "Elena", "Marcus", "Sophia",
    "Liam", "Maya",
]

LAST_NAMES = [
    "Sharma", "Patel", "Nair", "Reddy", "Iyer", "Verma", "Gupta", "Mehta",
    "Kapoor", "Joshi", "Kulkarni", "Rao", "Malhotra", "Bhat", "Desai", "Menon",
    "Chopra", "Sinha", "Das", "Bose", "Agarwal", "Banerjee", "Saxena", "Chauhan",
    "Krishnan", "Subramanian", "Sundaram", "Pillai", "Kaur", "Gill", "Sethi",
    "Khanna", "Bansal", "Mittal", "Tiwari", "Pandey", "Mishra", "Dubey",
    "Arora", "Sood", "Brooks", "Chen", "Morales", "Park", "Reed",
    "Silva", "Taylor", "Walker", "Wright", "Young",
]

COMPANIES = [
    "Northstar Retail", "BluePeak Studio", "Crescent Wellness", "VelvetCraft Co",
    "BrightPath Learning", "UrbanNest Realty", "SilverLine Logistics", "AuraGlow Beauty",
    "MetroFit Club", "GreenLeaf Organics", "Summit Tech", "CoralBay Hospitality",
    "PixelForge Media", "HarborView Clinic", "Oakwood Furnishings", "NovaSpark Labs",
]

TIERS = ["hot", "warm", "cold"]
LABELS_POOL = ["Interested", "High Priority", "Premium Lead", "Follow Up"]

CHANNEL_CONFIGS = {
    "whatsapp": {
        "channel_type": ChannelType.WHATSAPP,
        "source": "whatsapp",
        "messages": [
            ("Hi, I saw your WhatsApp catalog and want pricing for the Growth plan.", "inbound"),
            ("Sure! Let me share our current plans and onboarding timeline.", "outbound"),
            ("Can we schedule a quick product walkthrough this week?", "inbound"),
        ],
        "requirement": "Interested in WhatsApp automation and lead qualification workflows.",
    },
    "instagram": {
        "channel_type": ChannelType.INSTAGRAM,
        "source": "instagram",
        "messages": [
            ("Hey! Loved your recent reel — do you support Instagram DM automation?", "inbound"),
            ("Yes! We automate DM replies, lead capture, and story reactions.", "outbound"),
            ("Awesome, please share your starter package details here.", "inbound"),
        ],
        "requirement": "Inquiring via Instagram DM about automated replies and CRM sync.",
    },
    "twilio": {
        "channel_type": ChannelType.TWILIO,
        "source": "twilio",
        "messages": [
            ("Hi, following up on my SMS inquiry about appointment reminders.", "inbound"),
            ("Happy to help! How many monthly SMS notifications do you send?", "outbound"),
            ("Around 5,000 messages per month across two locations.", "inbound"),
        ],
        "requirement": "Needs SMS notifications and two-way Twilio customer messaging.",
    },
    "manual": {
        "channel_type": ChannelType.WEB,
        "source": "manual",
        "messages": [
            ("Manual CRM entry from inbound discovery call.", "outbound"),
        ],
        "requirement": "Entered manually after sales discovery call and demo request.",
    },
}


def resolve_target_workspace(db, workspace_id: str | None) -> Workspace:
    if workspace_id:
        ws = db.query(Workspace).filter(Workspace.id == uuid.UUID(workspace_id)).first()
        if not ws:
            raise ValueError(f"Workspace {workspace_id} not found")
        return ws

    # Prefer the primary active dev workspace (highest lead_limit / most recent non-test workspace)
    preferred = (
        db.query(Workspace)
        .filter(Workspace.name.ilike("%Sanjeev%"))
        .order_by(Workspace.created_at.desc())
        .first()
    )
    if preferred:
        return preferred

    ws = db.query(Workspace).order_by(Workspace.created_at.desc()).first()
    if not ws:
        raise RuntimeError("No workspace found in database")
    return ws


def build_score_fields(rng: random.Random, index: int):
    tier = TIERS[index % len(TIERS)]
    if tier == "hot":
        behavioral = rng.randint(42, 58)
        intent = rng.randint(30, 40)
        labels = rng.sample(["Interested", "High Priority", "Premium Lead"], k=rng.randint(1, 2))
        status = rng.choice(["active", "new", "converted"])
    elif tier == "warm":
        behavioral = rng.randint(25, 41)
        intent = rng.randint(18, 29)
        labels = rng.sample(["Interested", "Follow Up"], k=1)
        status = rng.choice(["active", "new"])
    else:
        behavioral = rng.randint(5, 22)
        intent = rng.randint(4, 16)
        labels = []
        status = rng.choice(["new", "lost"])

    total_score = min(100, behavioral + intent)
    return {
        "score": total_score,
        "behavioral_score": behavioral,
        "semantic_intent_score": intent,
        "lead_tier": tier,
        "labels": labels,
        "status": status,
    }


def seed_channel_leads(db, workspace: Workspace, per_channel: int = 50) -> dict[str, int]:
    rng = random.Random(42)
    now = datetime.now(timezone.utc)

    existing_seed_keys: set[str] = set()
    existing_emails: set[str] = set()
    existing_leads = db.query(Lead).filter(Lead.workspace_id == workspace.id).all()
    for lead in existing_leads:
        if isinstance(lead.custom_fields, dict) and lead.custom_fields.get("seed_key"):
            existing_seed_keys.add(lead.custom_fields["seed_key"])
        if lead.normalized_email:
            existing_emails.add(lead.normalized_email)

    created_counts = {ch: 0 for ch in CHANNEL_CONFIGS}

    for ch_idx, (channel_key, cfg) in enumerate(CHANNEL_CONFIGS.items()):
        for i in range(1, per_channel + 1):
            seed_key = f"{SEED_TAG}:{channel_key}:{i:03d}"
            if seed_key in existing_seed_keys:
                continue

            first = FIRST_NAMES[(i * 7 + ch_idx * 13) % len(FIRST_NAMES)]
            last = LAST_NAMES[(i * 11 + ch_idx * 5) % len(LAST_NAMES)]
            full_name = f"{first} {last}"
            company = COMPANIES[(i + ch_idx * 3) % len(COMPANIES)]

            days_ago = rng.randint(0, 45)
            hours_ago = rng.randint(0, 23)
            created_at = now - timedelta(days=days_ago, hours=hours_ago)
            last_activity_at = created_at + timedelta(minutes=rng.randint(5, 180))

            # Fictional contact fields per channel
            phone = None
            normalized_phone = None
            email = None
            normalized_email = None
            ig_username = None
            conv_external_id = None
            conv_contact_name = full_name

            if channel_key == "whatsapp":
                # Fictional 555-style test range under +91 98000xxxxx
                digits = f"91980001{i:04d}"
                phone = f"+{digits}"
                normalized_phone = digits
                if i % 3 == 0:
                    email = f"{first.lower()}.{last.lower()}.wa{i}@demo.auromind.test"
                    normalized_email = email.lower()
            elif channel_key == "instagram":
                ig_username = f"@{first.lower()}_{last.lower()}_{i:02d}"
                conv_contact_name = ig_username
                conv_external_id = f"demo_ig_handle_{first.lower()}_{last.lower()}_{i:03d}"
                # Never store Instagram IGSID or phone numbers on Instagram leads
                phone = None
                normalized_phone = None
                if i % 4 == 0:
                    email = f"{first.lower()}.{last.lower()}.ig{i}@demo.auromind.test"
                    normalized_email = email.lower()
            elif channel_key == "twilio":
                digits = f"1555011{i:04d}"
                phone = f"+{digits}"
                normalized_phone = digits
                if i % 3 == 0:
                    email = f"{first.lower()}.{last.lower()}.tw{i}@demo.auromind.test"
                    normalized_email = email.lower()
            elif channel_key == "manual":
                if i % 5 != 0:
                    digits = f"1555012{i:04d}"
                    phone = f"+{digits}"
                    normalized_phone = digits
                email = f"{first.lower()}.{last.lower()}.mn{i}@demo.auromind.test"
                normalized_email = email.lower()

            if normalized_email and normalized_email in existing_emails:
                email = f"{first.lower()}.{last.lower()}.{channel_key}{i}.{uuid.uuid4().hex[:4]}@demo.auromind.test"
                normalized_email = email.lower()
            if normalized_email:
                existing_emails.add(normalized_email)

            conv = Conversation(
                workspace_id=workspace.id,
                channel=cfg["channel_type"],
                phone=phone,
                external_id=conv_external_id,
                contact_name=conv_contact_name,
                status=ConversationStatus.OPEN,
                last_message_at=last_activity_at,
                created_at=created_at,
            )
            db.add(conv)
            db.flush()

            for msg_offset, (msg_text, direction) in enumerate(cfg["messages"]):
                msg_time = created_at + timedelta(minutes=msg_offset * 4 + 1)
                db.add(
                    Message(
                        conversation_id=conv.id,
                        sender_type=SenderType.USER if direction == "inbound" else SenderType.AI,
                        content=msg_text,
                        timestamp=msg_time,
                        status=MessageStatus.DELIVERED,
                        is_read=True,
                    )
                )

            scoring = build_score_fields(rng, i + ch_idx)
            is_converted = scoring["status"] == "converted"
            budget_min = Decimal(rng.choice([10000, 25000, 50000, 75000]))
            budget_max = budget_min + Decimal(rng.choice([15000, 25000, 50000]))

            custom_fields = {
                "seed_tag": SEED_TAG,
                "seed_key": seed_key,
                "demo": True,
                "channel": channel_key,
            }
            if ig_username:
                custom_fields["instagram_username"] = ig_username
                custom_fields["profile_name"] = full_name

            lead = Lead(
                workspace_id=workspace.id,
                conversation_id=conv.id,
                name=ig_username if channel_key == "instagram" else full_name,
                email=email,
                normalized_email=normalized_email,
                phone=phone,
                normalized_phone=normalized_phone,
                company=company,
                source=cfg["source"],
                requirement=cfg["requirement"],
                budget=f"₹{int(budget_min):,} - ₹{int(budget_max):,}",
                budget_min=budget_min,
                budget_max=budget_max,
                status=scoring["status"],
                score=scoring["score"],
                behavioral_score=scoring["behavioral_score"],
                semantic_intent_score=scoring["semantic_intent_score"],
                lead_tier=scoring["lead_tier"],
                labels=scoring["labels"],
                ai_summary=f"Demo {channel_key.title()} lead from {company} ({scoring['lead_tier']} tier).",
                is_converted=is_converted,
                conversion_amount=Decimal(rng.choice([25000, 50000, 120000])) if is_converted else None,
                converted_at=last_activity_at if is_converted else None,
                converted_product="Growth Plan" if is_converted else None,
                custom_fields=custom_fields,
                is_locked=False,
                created_at=created_at,
                last_activity_at=last_activity_at,
                updated_at=last_activity_at,
            )
            db.add(lead)
            db.flush()

            db.add(
                LeadScoreHistory(
                    lead_id=lead.id,
                    score_before=0,
                    score_after=scoring["score"],
                    reason="manual_creation" if channel_key == "manual" else "message_intent",
                    created_at=last_activity_at,
                )
            )

            created_counts[channel_key] += 1
            existing_seed_keys.add(seed_key)

    db.commit()
    return created_counts


def main():
    parser = argparse.ArgumentParser(description="Seed 200+ demo leads across 4 channels.")
    parser.add_argument("--workspace-id", type=str, default=None, help="Target workspace UUID")
    parser.add_argument("--per-channel", type=int, default=50, help="Leads to seed per channel (default: 50)")
    args = parser.parse_args()

    db = SessionLocal()
    try:
        workspace = resolve_target_workspace(db, args.workspace_id)
        print(f"Target workspace: {workspace.name} ({workspace.id})")
        created = seed_channel_leads(db, workspace, per_channel=args.per_channel)
        print("Created leads in this run:", created)

        totals = (
            db.query(Lead.source, func.count(Lead.id))
            .filter(Lead.workspace_id == workspace.id)
            .group_by(Lead.source)
            .all()
        )
        print("Workspace lead totals by source:", dict(totals))
        print("Workspace total leads:", sum(cnt for _, cnt in totals))
    finally:
        db.close()


if __name__ == "__main__":
    main()
