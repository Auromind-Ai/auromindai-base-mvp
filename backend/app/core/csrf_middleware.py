from fastapi import Request, status
from fastapi.responses import JSONResponse
from app.core.logger import logger as log
import secrets
from jose import JWTError, jwt
from app.core.config import settings

async def csrf_protection_middleware(request: Request, call_next):
    # Enforce CSRF validation for mutating methods
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        path = request.url.path
        
        # Check if the path is an external provider webhook
        is_webhook = (
            (path.endswith("/webhook") or "/webhook/" in path or path.startswith("/api/webhooks/razorpay") or path.startswith("/webhooks/razorpay"))
            and not "/admin/" in path
        )
        
        # Bypass public login, OTP registration, and external provider callbacks/webhooks
        is_public = (
            is_webhook
            or path.startswith("/auth/login")
            or path.startswith("/api/auth/login")
            or path.startswith("/auth/logout")
            or path.startswith("/api/auth/logout")
            or path.startswith("/auth/send-otp")
            or path.startswith("/api/auth/send-otp")
            or path.startswith("/auth/verify-otp")
            or path.startswith("/api/auth/verify-otp")
            or path.startswith("/auth/google")
            or path.startswith("/api/auth/google")
            or path.startswith("/twilio/webhook")
            or path.startswith("/api/twilio/webhook")
            or path.startswith("/meta/webhook")
            or path.startswith("/api/meta/webhook")
            or path.startswith("/whatsapp/webhook")
            or path == "/"
            or path == "/health"
            or path.startswith("/admin/") # admin sub-routes already use AdminConsoleMiddleware for CSRF validation
            or path.startswith("/contact/")
            or path.startswith("/api/contact/")
            or path.startswith("/admin/inquiries")
            or path == "/admin/inquiries"
            or path.startswith("/status/")
            or path.startswith("/api/status/")
            or path == "/status"
            or path == "/api/status"
        )
        
        if not is_public:
            # If the request provides an explicit Authorization: Bearer token header,
            # it is an authenticated API client (e.g. mobile app) which is immune to browser CSRF.
            auth_header = request.headers.get("authorization") or request.headers.get("Authorization")
            if auth_header and auth_header.strip().lower().startswith("bearer "):
                return await call_next(request)

            token = request.cookies.get("auth_token")
            # If the auth_token cookie is not present in the request, skip CSRF validation.
            # (No cookie to protect against CSRF hijack, request will be verified by auth headers or fail at endpoint dependencies)
            if not token:
                return await call_next(request)

            header_token = request.headers.get("x-csrf-token")
            expected_token = None
            
            try:
                payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
                expected_token = payload.get("csrf_token")
            except JWTError:
                pass
            
         
            
            if not expected_token or not header_token or not secrets.compare_digest(expected_token, header_token):
                if not expected_token:
                    log.warning(f"🛡️ CSRF Blocked: Expected token not found in JWT cookie payload. Path: {path}")
                elif not header_token:
                    log.warning(f"🛡️ CSRF Blocked: Missing X-CSRF-Token in request headers. Path: {path}")
                else:
                    log.warning(f"🛡️ CSRF Blocked: Token mismatch. JWT: {expected_token[:6]}... vs Header: {header_token[:6]}... Path: {path}")
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={
                        "success": False,
                        "message": "Session expired or security check failed. Please refresh and try again.",
                        "error_code": "FORBIDDEN",
                        "errors": [],
                        "detail": "Session expired or security check failed. Please refresh and try again.",
                    },
                )

    return await call_next(request)
