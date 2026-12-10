import os
import uuid
from sqlalchemy.orm import Session
from app.models.integration import Integration
from app.services.platform_settings_service import get_setting
from google_auth_oauthlib.flow import Flow
from googleapiclient.discovery import build
from datetime import datetime
from app.services.email_automation.email_monitor_service import EmailMonitor
from app.services.billing.entitlement_service import EntitlementService

# Allow scope expansion and insecure transport in local / dev environments
os.environ["OAUTHLIB_RELAX_TOKEN_SCOPE"] = "1"
os.environ["OAUTHLIB_INSECURE_TRANSPORT"] = "1"

def _to_uuid(val):
    if isinstance(val, uuid.UUID):
        return val
    if isinstance(val, str):
        try:
            return uuid.UUID(val)
        except (ValueError, AttributeError):
            return val
    return val

# Dynamic settings will be loaded at runtime

GOOGLE_SCOPES = [
    "https://www.googleapis.com/auth/calendar",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/userinfo.email",
    "openid"
]

SCOPES = {
    "calendar": [
        "https://www.googleapis.com/auth/calendar",
        "https://www.googleapis.com/auth/calendar.events",
        "https://www.googleapis.com/auth/userinfo.email",
        "openid"
    ],
    "google_calendar": [
        "https://www.googleapis.com/auth/calendar",
        "https://www.googleapis.com/auth/calendar.events",
        "https://www.googleapis.com/auth/userinfo.email",
        "openid"
    ],
    "gmail": GOOGLE_SCOPES,
    "google_gmail": GOOGLE_SCOPES
}

class IntegrationService:
    @staticmethod
    def get_google_oauth_url(db: Session, workspace_id: str, integration_type: str):
        norm_type = "calendar" if integration_type in ["calendar", "google_calendar"] else ("gmail" if integration_type in ["gmail", "google_gmail"] else integration_type)
        if norm_type not in ["calendar", "gmail"]:
            raise ValueError("Invalid integration type")

        integration_flags = {
            "gmail": get_setting(db, "enable_gmail_integration", True),
            "calendar": get_setting(db, "enable_calendar_integration", True)
        }

        if not integration_flags.get(norm_type, True):
            raise PermissionError(f"{norm_type.capitalize()} integration disabled by admin")

        ws_uuid = _to_uuid(workspace_id)
        if norm_type == "gmail":
            ent_check = EntitlementService.check_entitlement(db, ws_uuid, "gmail")
            if not ent_check["allowed"]:
                EntitlementService.raise_entitlement_exceeded(
                    db, ws_uuid, "gmail", ent_check["limit"], 5
                )

        from app.services.config_service import config_service
        google_client_id = config_service.get("google_client_id")
        google_client_secret = config_service.get("google_client_secret")
        redirect_uri = config_service.get("google_integration_redirect_uri") or config_service.get("oauth_redirect_uri")

        if not google_client_id or not google_client_secret:
            raise RuntimeError("Google OAuth not configured. Please add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET")
        
        flow = Flow.from_client_config(
            {
                "web": {
                    "client_id": google_client_id,
                    "client_secret": google_client_secret,
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": "https://oauth2.googleapis.com/token",
                    "redirect_uris": [redirect_uri]
                }
            },
            scopes=SCOPES[norm_type],
            autogenerate_code_verifier=False
        )
        
        flow.redirect_uri = redirect_uri
        
        authorization_url, state = flow.authorization_url(
            access_type='offline',
            include_granted_scopes='true',
            prompt='consent',
            state=f"{norm_type}:{workspace_id}"
        )
        
        return authorization_url

    @staticmethod
    def handle_google_oauth_callback(db: Session, code: str, state: str):
        raw_type, workspace_id = state.split(":", 1)
        integration_type = "calendar" if raw_type in ["calendar", "google_calendar"] else ("gmail" if raw_type in ["gmail", "google_gmail"] else raw_type)
        ws_uuid = _to_uuid(workspace_id)
        
        from app.services.config_service import config_service
        google_client_id = config_service.get("google_client_id")
        google_client_secret = config_service.get("google_client_secret")
        redirect_uri = config_service.get("google_integration_redirect_uri") or config_service.get("oauth_redirect_uri")

        flow = Flow.from_client_config(
            {
                "web": {
                    "client_id": google_client_id,
                    "client_secret": google_client_secret,
                    "auth_uri": "https://accounts.google.com/o/oauth2/auth",
                    "token_uri": "https://oauth2.googleapis.com/token",
                    "redirect_uris": [redirect_uri]
                }
            },
            scopes=SCOPES[integration_type]
        )
        flow.redirect_uri = redirect_uri
        flow.fetch_token(code=code)
        
        credentials = flow.credentials
        
        if integration_type == "calendar":
            service = build('calendar', 'v3', credentials=credentials)
            profile = service.calendarList().get(calendarId='primary').execute()
            email = profile.get('id')
            
            existing = db.query(Integration).filter(
                Integration.workspace_id == ws_uuid,
                Integration.integration_type == "google_calendar"
            ).first()
            
            if existing:
                existing.access_token = credentials.token
                existing.refresh_token = credentials.refresh_token or existing.refresh_token
                existing.token_expiry = credentials.expiry
                existing.connected_email = email
                existing.is_active = True
                existing.updated_at = datetime.utcnow()
            else:
                integration = Integration(
                    workspace_id=ws_uuid,
                    integration_type="google_calendar",
                    access_token=credentials.token,
                    refresh_token=credentials.refresh_token,
                    token_expiry=credentials.expiry,
                    connected_email=email,
                    is_active=True
                )
                db.add(integration)
        else:
            service = build('gmail', 'v1', credentials=credentials)
            profile = service.users().getProfile(userId='me').execute()
            email = profile.get('emailAddress')
            
            existing = db.query(Integration).filter(
                Integration.workspace_id == ws_uuid,
                Integration.integration_type == "google_gmail",
                Integration.connected_email == email
            ).first()
            
            if existing:
                existing.access_token = credentials.token
                existing.refresh_token = credentials.refresh_token or existing.refresh_token
                existing.token_expiry = credentials.expiry
                existing.connected_email = email
                existing.is_active = True
                existing.updated_at = datetime.utcnow()
            else:
                # Check quota entitlement before creating an additional Gmail mailbox
                ent_check = EntitlementService.check_entitlement(db, ws_uuid, "gmail")
                if not ent_check["allowed"]:
                    EntitlementService.raise_entitlement_exceeded(
                        db, ws_uuid, "gmail", ent_check["limit"], 5
                    )
                integration = Integration(
                    workspace_id=ws_uuid,
                    integration_type="google_gmail",
                    access_token=credentials.token,
                    refresh_token=credentials.refresh_token,
                    token_expiry=credentials.expiry,
                    connected_email=email,
                    is_active=True
                )
                db.add(integration)
        
        db.commit()
        
        if integration_type == "gmail":
            monitor = EmailMonitor()
            monitor.run_cycle(db)
        
        return integration_type

    @staticmethod
    def get_integration_status(db: Session, workspace_id: str):
        ws_uuid = _to_uuid(workspace_id)
        integrations = db.query(Integration).filter(
            Integration.workspace_id == ws_uuid
        ).all()
        
        status = {
            "calendar": {"connected": False, "email": None},
            "gmail": {"connected": False, "email": None, "accounts": [], "used": 0, "limit": 1},
            "zoho": {"connected": False, "account": None},
            "razorpay": {"connected": False, "key_id_masked": None, "webhook_configured": False},
            "whatsapp": {"connected": False, "phone": None},
            "instagram": {"connected": False, "username": None},
            "twilio": {"connected": False, "phone": None}
        }
        
        gmail_integrations = []
        for integration in integrations:
            if integration.integration_type == "google_calendar":
                status["calendar"] = {
                    "connected": integration.is_active,
                    "email": integration.connected_email
                }
            elif integration.integration_type == "google_gmail":
                gmail_integrations.append(integration)
            elif integration.integration_type == "zoho_crm":
                status["zoho"] = {
                    "connected": integration.is_active,
                    "account": integration.connected_account_id
                }
            elif integration.integration_type == "razorpay":
                from app.services.integrations.razorpay_link_service import mask_key_id
                is_conn = bool(integration.is_active and integration.connected_account_id and integration.access_token)
                status["razorpay"] = {
                    "connected": is_conn,
                    "key_id_masked": mask_key_id(integration.connected_account_id) if is_conn else None,
                    "webhook_configured": bool(integration.refresh_token) if is_conn else False,
                }
        
        entitlement = EntitlementService.get_workspace_entitlement(db, ws_uuid)
        gmail_limit = getattr(entitlement, "gmail_limit", 1) if entitlement else 1
        active_gmail = [g for g in gmail_integrations if g.is_active]
        gmail_accounts = [
            {
                "id": str(g.id),
                "email": g.connected_email,
                "is_active": g.is_active,
                "created_at": g.created_at.isoformat() if g.created_at else None,
                "updated_at": g.updated_at.isoformat() if g.updated_at else None,
            }
            for g in gmail_integrations
        ]
        
        status["gmail"] = {
            "connected": len(active_gmail) > 0,
            "email": active_gmail[0].connected_email if active_gmail else None,
            "accounts": gmail_accounts,
            "used": len(active_gmail),
            "limit": gmail_limit,
        }
        
        from app.models.workspace import Workspace
        ws = db.query(Workspace).filter(Workspace.id == ws_uuid).first()
        if ws:
            status["whatsapp"] = {
                "connected": bool(ws.meta_access_token and ws.meta_phone_number_id),
                "phone": ws.meta_display_phone,
                "phone_number_id": ws.meta_phone_number_id,
                "waba_id": ws.meta_waba_id
            }
            status["instagram"] = {
                "connected": bool(ws.meta_ig_id),
                "username": ws.meta_ig_id
            }
            status["twilio"] = {
                "connected": bool(ws.twilio_account_sid and ws.twilio_phone_number),
                "phone": ws.twilio_phone_number
            }
        
        return status

    @staticmethod
    def get_gmail_accounts(db: Session, workspace_id: str):
        ws_uuid = _to_uuid(workspace_id)
        entitlement = EntitlementService.get_workspace_entitlement(db, ws_uuid)
        gmail_limit = getattr(entitlement, "gmail_limit", 1) if entitlement else 1
        integrations = db.query(Integration).filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == "google_gmail"
        ).all()
        
        active_count = sum(1 for i in integrations if i.is_active)
        accounts = [
            {
                "id": str(i.id),
                "email": i.connected_email,
                "is_active": i.is_active,
                "created_at": i.created_at.isoformat() if i.created_at else None,
                "updated_at": i.updated_at.isoformat() if i.updated_at else None,
            }
            for i in integrations
        ]
        return {
            "accounts": accounts,
            "used": active_count,
            "limit": gmail_limit,
            "can_add_more": (gmail_limit == -1 or active_count < gmail_limit)
        }

    @staticmethod
    def disconnect_gmail_account(db: Session, workspace_id: str, account_id: str | None = None, email: str | None = None):
        ws_uuid = _to_uuid(workspace_id)
        query = db.query(Integration).filter(
            Integration.workspace_id == ws_uuid,
            Integration.integration_type == "google_gmail"
        )
        if account_id:
            query = query.filter(Integration.id == _to_uuid(account_id))
        elif email:
            query = query.filter(Integration.connected_email == email)
            
        integrations = query.all()
        if not integrations:
            return False
            
        for item in integrations:
            db.delete(item)
        db.commit()
        return True

    @staticmethod
    def disconnect_integration(db: Session, workspace_id: str, integration_type: str):
        from app.models.workspace import Workspace
        ws_uuid = _to_uuid(workspace_id)
        norm_type = integration_type.lower()
        
        if norm_type in ["whatsapp", "google_whatsapp"]:
            ws = db.query(Workspace).filter(Workspace.id == ws_uuid).first()
            if ws:
                ws.meta_access_token = None
                ws.meta_business_id = None
                ws.meta_waba_id = None
                ws.meta_phone_number_id = None
                ws.meta_display_phone = None
                ws.meta_tier_limit = None
                ws.meta_2fa_enabled = False
                ws.meta_business_verification_status = "not_verified"
                ws.meta_onboarding_completed_at = None
                db.commit()
                return True
            return False
            
        elif norm_type in ["instagram", "google_instagram"]:
            ws = db.query(Workspace).filter(Workspace.id == ws_uuid).first()
            if ws:
                ws.meta_ig_id = None
                db.commit()
                return True
            return False
            
        elif norm_type in ["twilio", "google_twilio"]:
            ws = db.query(Workspace).filter(Workspace.id == ws_uuid).first()
            if ws:
                ws.twilio_account_sid = None
                ws.twilio_auth_token = None
                ws.twilio_phone_number = None
                ws.twilio_messaging_service_sid = None
                db.commit()
                return True
            return False
            
        elif norm_type == "razorpay":
            from app.services.integrations.razorpay_link_service import disconnect_razorpay
            return disconnect_razorpay(db, ws_uuid)

        else:
            if norm_type in ["gmail", "google_gmail"]:
                db_types = ["google_gmail", "gmail"]
            elif norm_type in ["calendar", "google_calendar"]:
                db_types = ["google_calendar", "calendar"]
            elif norm_type in ["zoho", "zoho_crm"]:
                db_types = ["zoho_crm", "zoho"]
            else:
                db_types = [integration_type, norm_type]
                
            integrations = db.query(Integration).filter(
                Integration.workspace_id == ws_uuid,
                Integration.integration_type.in_(db_types)
            ).all()
            
            if integrations:
                for item in integrations:
                    db.delete(item)
                db.commit()
                return True
            return False
