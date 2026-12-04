import uuid
from typing import Any
from sqlalchemy.orm import Session
from app.models.plan import Plan
from app.services.billing.gateway.base import BillingPlanConfig
from app.services.config_service import config_service
from app.core.exceptions import BillingConfigurationError


class PlanService:
    def _get_plan_config(self, db: Session, plan_key: str, billing_cycle: str = "monthly") -> BillingPlanConfig:
        if not isinstance(db, Session):
            raise ValueError("A valid SQLAlchemy Session is required.")

        key = (plan_key or "free").lower().strip()
        billing_cycle = (billing_cycle or "monthly").lower().strip()

        # 1. Query DB Plan table - Single Source of Truth
        db_plan = db.query(Plan).filter(Plan.name == key).first()
        
        if not db_plan:
            raise BillingConfigurationError(
                f"Plan '{key}' is not configured in the database. Please configure the plan in the Admin Panel."
            )
        
        label = db_plan.display_name or key.title()
        if billing_cycle == "yearly" and key != "free":
            if db_plan.yearly_price is None:
                raise BillingConfigurationError(f"Yearly pricing for plan '{key}' is not configured in the database.")
            amount = float(db_plan.yearly_price)
        else:
            if db_plan.monthly_price is None:
                raise BillingConfigurationError(f"Monthly pricing for plan '{key}' is not configured in the database.")
            amount = float(db_plan.monthly_price)
        
        description = db_plan.description or ""
        features = db_plan.features or []
        tokens = db_plan.token_limit or 0
        currency = db_plan.currency or "INR"

        provider_suffix = "_yearly" if billing_cycle == "yearly" else ""
        provider_plan_ids = {
            "razorpay": config_service.get(f"razorpay_{key}{provider_suffix}_plan_id") or (config_service.get(f"razorpay_{key}_plan_id") if key != "free" else None),
            "payu": config_service.get(f"payu_{key}{provider_suffix}_plan_id") or (config_service.get(f"payu_{key}_plan_id") if key != "free" else None),
        }

        return BillingPlanConfig(
            key=key,
            label=label,
            amount=amount,
            currency=currency,
            tokens=tokens,
            provider_plan_ids=provider_plan_ids,
            description=description,
            features=features,
        )

    def _get_or_create_plan(self, db: Session, config: BillingPlanConfig, billing_cycle: str = "monthly") -> Plan:
        if not isinstance(db, Session):
            raise ValueError("A valid SQLAlchemy Session is required.")

        billing_cycle = (billing_cycle or "monthly").lower()
        plan = db.query(Plan).filter(Plan.name == config.key).first()
        
        if plan:
            # Plan exists in DB - do NOT mutate or overwrite Admin-configured values!
            return plan

        monthly_amt = float(config.amount) if billing_cycle != "yearly" else float(config.amount / 10)
        yearly_amt = float(config.amount) if billing_cycle == "yearly" else float(config.amount * 10)

        plan = Plan(
            id=uuid.uuid4(),
            name=config.key,
            display_name=config.label,
            price=monthly_amt,
            monthly_price=monthly_amt,
            yearly_price=yearly_amt,
            token_limit=config.tokens,
            workspace_limit=1,
            billing_cycle="monthly",
            currency=config.currency,
            is_active=True,
            features=config.features,
            description=config.description,
        )
        db.add(plan)
        db.flush()
        return plan

    def _serialize_plan(self, db: Session, key: str, billing_cycle: str = "monthly") -> dict[str, Any]:
        if not isinstance(db, Session):
            raise ValueError("A valid SQLAlchemy Session is required.")
            
        config = self._get_plan_config(db, key, billing_cycle)
        db_plan = db.query(Plan).filter(Plan.name == config.key).first()
        monthly_price = float(db_plan.monthly_price) if db_plan and db_plan.monthly_price is not None else config.amount
        yearly_price = float(db_plan.yearly_price) if db_plan and db_plan.yearly_price is not None else (config.amount * 10)

        from app.services.billing.entitlement_service import EntitlementService
        ent = EntitlementService.ensure_plan_entitlement(db, db_plan) if db_plan else None
        flags = dict(ent.feature_flags or {}) if ent else {}

        return {
            "key": config.key,
            "label": config.label,
            "name": config.label,
            "display_name": config.label,
            "amount": config.amount,
            "monthly_price": monthly_price,
            "yearly_price": yearly_price,
            "currency": config.currency,
            "tokens": config.tokens,
            "token_limit": config.tokens,
            "credits": float(ent.included_ai_credits) if ent else (float(config.tokens) / 1000),
            "included_ai_credits": ent.included_ai_credits if ent else int(config.tokens / 1000),
            "included_wcc_wallet": float(ent.included_wcc_wallet) if ent else 0.0,
            "automation_limit": ent.automation_limit if ent else 0,
            "flow": ent.flow if ent else 0,
            "knowledge_base_limit": ent.knowledge_base_limit if ent else 0,
            "storage_limit_mb": ent.storage_limit_mb if ent else 0,
            "lead_limit": ent.lead_limit if ent else 0,
            "meeting_limit": ent.meeting_limit if ent else 0,
            "gmail_limit": ent.gmail_limit if ent else 0,
            "team_limit": ent.team_limit if ent else 0,
            "monthly_conversations": int(flags.get("monthly_conversations", 1000)) if ent else 1000,
            "allow_ai_topup": ent.allow_ai_topup if ent else False,
            "allow_wcc_recharge": ent.allow_wcc_recharge if ent else False,
            "allow_flow_addon": ent.allow_flow_addon if ent else False,
            "feature_flags": flags,
            "featured": bool(db_plan.is_featured) if db_plan else False,
            "is_featured": bool(db_plan.is_featured) if db_plan else False,
            "display_order": db_plan.display_order if db_plan else 0,
            "description": config.description,
            "features": config.features,
            "providers": {
                name: bool(plan_id) for name, plan_id in config.provider_plan_ids.items()
            },
            "is_upgradeable": config.key != "free",
        }
