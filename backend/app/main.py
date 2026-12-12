from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Core
from app.core.middleware import MetricsMiddleware
from app.core.websockets import manager
from app.core.logger import logger
from app.core.metrics import setup_system_metrics, start_system_metrics_updater, stop_system_metrics_updater
from app.core.request_logger import RequestLoggingMiddleware
from app.core.exception_handlers import register_exception_handlers
from app.core.rate_limit import RateLimitMiddleware
from app.core.uuid_validation import UUIDValidationMiddleware
from app.core.admin_middleware import AdminConsoleMiddleware
from app.core.csrf_middleware import csrf_protection_middleware
from app.core.startup import (
    init_llm_router,
    init_pubsub, shutdown_pubsub,
    init_metrics, shutdown_metrics,
    init_rag,
)

# Routers
from app.routers import (
    auth, brain, dashboard, chat,
    integrations, gmail, email, automation, admin,
    public, billing, upload, preferences, security,
    notifications, wcc, flow_packs
)
from app.routers.feedback import router as feedback_router
from app.routers.template import router as template_router
from app.routers.lead_scoring import router as lead_scoring_router
from app.routers.inbox_chennal import meta_what, conversations, instagram, twilio_webhook
from app.routers.realtime import router as realtime_router
from app.routers.two_factor import router as two_factor_router
from app.routers.account import router as account_router
from app.routers.user_feedback import router as user_feedback_router
from app.routers.calendar import router as calendar_router
from app.routers.contact import router as contact_inquiry_router
from app.routers.campaigns import router as campaigns_router
from app.routers.workspace import router as workspace_router
from app.routers.onboarding import router as onboarding_router
from app.routers.ai_agents import router as ai_agents_router
from app.routers.status import router as status_router
from app.routers.razorpay_webhook import (
    router as razorpay_webhook_router,
    alias_router as razorpay_webhook_alias_router,
)

#Lifespan 
@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Orbionagents Production System Starting...")
    
    # Ensure all missing database tables (like user_feedback) are created
    from app.database import SessionLocal, Base, engine
    import app.models as _app_models
    try:
        Base.metadata.create_all(bind=engine, checkfirst=True)
        # Ensure columns added to existing tables are present even if alembic wasn't run manually
        from sqlalchemy import inspect, text
        inspector = inspect(engine)
        if "ai_agents" in inspector.get_table_names():
            agent_cols = {c["name"] for c in inspector.get_columns("ai_agents")}
            if "enable_razorpay_links" not in agent_cols:
                default_val = "0" if engine.dialect.name == "sqlite" else "false"
                with engine.begin() as conn:
                    conn.execute(
                        text(
                            f"ALTER TABLE ai_agents ADD COLUMN enable_razorpay_links BOOLEAN NOT NULL DEFAULT {default_val}"
                        )
                    )
                logger.info("Added missing ai_agents.enable_razorpay_links column at startup.")
    except Exception as e:
        logger.warning(f"Metadata table auto-creation check notice: {e}")

    from app.services.platform_settings_service import seed_settings_from_env, migrate_sensitive_settings
    from app.services.model_config_service import ModelConfigService
    db = SessionLocal()
    try:
        seed_settings_from_env(db)
        migrate_sensitive_settings(db)
        # Seed model configs
        config_service = ModelConfigService(db)
        config_service.seed_default_configs()
        logger.info("Model configurations seeded successfully.")
    except Exception as e:
        logger.error(f"Failed to seed or migrate settings: {e}")
    finally:
        db.close()

    # Load dynamic allowed origins at startup and update CORSMiddleware options
    try:
        from app.services.config_service import config_service
        db_origins = config_service.get("allowed_origins")
        if db_origins:
            new_origins = [o.strip() for o in db_origins.split(",") if o.strip()]
            for middleware in app.user_middleware:
                if middleware.cls == CORSMiddleware:
                    origins_list = middleware.kwargs.get("allow_origins", [])
                    for origin in new_origins:
                        if origin not in origins_list:
                            origins_list.append(origin)
                    break
    except Exception as e:
        logger.error(f"Failed to load dynamic CORS allowed origins: {e}")

    init_rag(app)
    await init_llm_router(app)
    await init_pubsub(app)
    await init_metrics(app)              # async Redis for metrics
    setup_system_metrics(app)
    await start_system_metrics_updater(app)

    # Automated 1-minute System Status Monitor Background Loop
    import asyncio
    async def _status_monitor_loop():
        from app.database import SessionLocal
        from app.services.status_page_service import StatusPageService
        await asyncio.sleep(5)

        while True:
            try:
                db = SessionLocal()
                try:
                    await StatusPageService.run_all_health_checks(db)
                finally:
                    db.close()
            except asyncio.CancelledError:
                break
            except Exception as monitor_err:
                logger.error(f"[STATUS MONITOR LOOP] Error during periodic health check: {monitor_err}")
            await asyncio.sleep(60)

    status_monitor_task = asyncio.create_task(_status_monitor_loop())

    yield

    status_monitor_task.cancel()
    try:
        await status_monitor_task
    except (asyncio.CancelledError, Exception):
        pass

    await stop_system_metrics_updater(app)
    await shutdown_pubsub(app)
    await shutdown_metrics(app)          # close metrics Redis client
    logger.info("Orbionagents Production System Stopped")


# App
app = FastAPI(
    title="Orbionagents API",
    description="AI-Powered Business Assistant Platform (Production)",
    version="2.0.0",
    lifespan=lifespan,
    redirect_slashes=False, 
)

register_exception_handlers(app)

# Middleware
allowed_origins = []
fallback_origins = [
    "https://orbionagents.com",
    "http://orbionagents.com",
    "https://www.orbionagents.com",
    "http://www.orbionagents.com",
    "https://app.orbionagents.com",
    "http://app.orbionagents.com",
    "https://api.orbionagents.com",
    "http://api.orbionagents.com",
    
    # Local development
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "http://localhost:8081",
    "http://127.0.0.1:8081",
    "http://192.168.0.6:8081",
    "http://192.168.0.6:3000",
    "http://192.168.0.6:8000",
    "http://192.168.0.7:8081",
    "http://192.168.0.7:3000",
    "http://192.168.0.7:8000",
]
for origin in fallback_origins:
    if origin not in allowed_origins:
        allowed_origins.append(origin)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://([a-zA-Z0-9-]+\.)*(orbionagents\.com|vercel\.app)",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(MetricsMiddleware)
app.add_middleware(RequestLoggingMiddleware)
app.add_middleware(UUIDValidationMiddleware)
app.add_middleware(AdminConsoleMiddleware)
app.middleware("http")(csrf_protection_middleware)


# Health 
@app.get("/")
async def root():
    return {"message": "Orbionagents API", "version": "2.0.0", "status": "running"}

@app.get("/health")
async def health_check():
    return {"status": "healthy"}

                                      
app.include_router(preferences.router, prefix="/users", tags=["preferences"])
app.include_router(security.router, prefix="/user", tags=["security"])
app.include_router(notifications.router)
app.include_router(notifications.router, prefix="/api")
app.include_router(auth.router, prefix="/auth", tags=["auth"])
app.include_router(auth.router, prefix="/api/auth", tags=["auth"])
app.include_router(account_router, prefix="/account", tags=["account"])
app.include_router(two_factor_router, prefix="/2fa", tags=["2fa"])                                         


# Mount webhook and channel routers under root and /api prefix for compatibility
app.include_router(conversations.router)
app.include_router(twilio_webhook.router)
app.include_router(meta_what.router)
app.include_router(instagram.router)

app.include_router(conversations.router, prefix="/api")
app.include_router(twilio_webhook.router, prefix="/api")
app.include_router(meta_what.router, prefix="/api")
app.include_router(instagram.router, prefix="/api")
app.include_router(brain.router, tags=["brain"])
app.include_router(chat.router)
app.include_router(dashboard.router,    prefix="/dashboard", tags=["dashboard"])
app.include_router(integrations.router)
app.include_router(integrations.router, prefix="/api")
app.include_router(gmail.router)
app.include_router(email.router)
app.include_router(automation.router)
app.include_router(template_router)
app.include_router(template_router, prefix="/api")
app.include_router(feedback_router)
app.include_router(user_feedback_router)
app.include_router(user_feedback_router, prefix="/api")
app.include_router(admin.router, tags=["admin"])
app.include_router(admin.router, prefix="/api", tags=["admin"])
app.include_router(public.router)
app.include_router(billing.router, tags=["billing"])
app.include_router(wcc.router)
app.include_router(flow_packs.router)
app.include_router(flow_packs.admin_router)
app.include_router(upload.router,tags=["upload"])
app.include_router(lead_scoring_router, tags=["lead-scoring"])
app.include_router(realtime_router)
app.include_router(realtime_router, prefix="/api")
app.include_router(calendar_router)
app.include_router(calendar_router, prefix="/api")
app.include_router(contact_inquiry_router)
app.include_router(campaigns_router)
app.include_router(campaigns_router, prefix="/api")
app.include_router(workspace_router)
app.include_router(workspace_router, prefix="/api")
app.include_router(onboarding_router)
app.include_router(onboarding_router, prefix="/api")
app.include_router(ai_agents_router)
app.include_router(ai_agents_router, prefix="/api")
app.include_router(status_router)
app.include_router(status_router, prefix="/api")
app.include_router(razorpay_webhook_router)
app.include_router(razorpay_webhook_alias_router)

# Static files for temp_uploads
from fastapi.staticfiles import StaticFiles
from pathlib import Path
_temp_uploads_dir = Path(__file__).resolve().parents[1] / "temp_uploads"
_temp_uploads_dir.mkdir(parents=True, exist_ok=True)
app.mount("/temp_uploads", StaticFiles(directory=str(_temp_uploads_dir)), name="temp_uploads")


