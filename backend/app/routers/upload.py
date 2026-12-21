import uuid
import logging
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, UploadFile, File, Depends, HTTPException, status
from app.schemas.upload import UploadResponse
from sqlalchemy.orm import Session
from app.database import get_db
from app.models.media import MediaFile
from app.routers.auth import get_current_user, CurrentUser
from app.services.billing.entitlement_service import EntitlementService
from app.services.storage.service import get_storage
from app.core.security import verify_workspace_access

router = APIRouter()
logger = logging.getLogger(__name__)

def _compress_image_bytes(file_bytes: bytes, mime_type: str) -> tuple[bytes, str]:
    if len(file_bytes) <= 2 * 1024 * 1024:
        return file_bytes, mime_type
    try:
        from PIL import Image
        import io
        img = Image.open(io.BytesIO(file_bytes))
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        max_dim = 2048
        if max(img.width, img.height) > max_dim:
            img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
        out_buf = io.BytesIO()
        img.save(out_buf, format="JPEG", quality=85, optimize=True)
        compressed = out_buf.getvalue()
        if len(compressed) < len(file_bytes):
            logger.info(f"Auto-compressed image from {len(file_bytes)} to {len(compressed)} bytes")
            return compressed, "image/jpeg"
    except Exception as e:
        logger.warning(f"Image auto-compression failed in upload: {e}")
    return file_bytes, mime_type

MAX_FILE_SIZE = 50 * 1024 * 1024  # 50MB
ALLOWED_TYPES = {
    "image": ["image/jpeg", "image/png", "image/jpg", "image/webp", "image/gif"],
    "video": ["video/mp4", "video/webm", "video/quicktime"],
    "audio": ["audio/mpeg", "audio/ogg", "audio/wav", "audio/mp4", "audio/aac", "audio/x-m4a", "audio/webm"],
    "document": [
        "application/pdf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "text/plain",
        "text/csv",
        "application/rtf",
        "application/zip",
        "application/x-zip-compressed",
    ]
}


_MAGIC_SIGNATURES: dict[str, list[tuple[int, bytes]]] = {
    "image/jpeg": [(0, b"\xff\xd8\xff")],
    "image/png":  [(0, b"\x89PNG\r\n\x1a\n")],
    "image/webp": [(0, b"RIFF")],
    "image/gif":  [(0, b"GIF87a"), (0, b"GIF89a")],
    "video/mp4":  [(4, b"ftyp"), (4, b"free"), (4, b"mdat"), (4, b"moov")],
    "video/webm": [(0, b"\x1a\x45\xdf\xa3")],
    "video/quicktime": [(4, b"moov"), (4, b"mdat"), (4, b"wide"), (4, b"ftypqt  ")],
    "audio/mpeg": [(0, b"\xff\xfb"), (0, b"\xff\xf3"), (0, b"\xff\xf2"), (0, b"ID3")],
    "audio/ogg":  [(0, b"OggS")],
    "audio/wav":  [(0, b"RIFF")],
    "application/pdf": [(0, b"%PDF")],
    "application/rtf": [(0, b"{\\rtf")],
    "application/zip": [(0, b"PK\x03\x04")],
    "application/x-zip-compressed": [(0, b"PK\x03\x04")],
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [(0, b"PK\x03\x04")],
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [(0, b"PK\x03\x04")],
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": [(0, b"PK\x03\x04")],
    "application/msword": [(0, b"\xd0\xcf\x11\xe0")],
    "application/vnd.ms-excel": [(0, b"\xd0\xcf\x11\xe0")],
    "application/vnd.ms-powerpoint": [(0, b"\xd0\xcf\x11\xe0")],
}


def _detect_mime_from_bytes(data: bytes) -> Optional[str]:
   
    for mime, sigs in _MAGIC_SIGNATURES.items():
        for offset, prefix in sigs:
            if len(data) >= offset + len(prefix) and data[offset: offset + len(prefix)] == prefix:
                return mime
    return None


def _validate_mime(file_content: bytes, header_mime: Optional[str] = None) -> str:
    
    real_mime = _detect_mime_from_bytes(file_content)

    if header_mime:
        cleaned_header = header_mime.split(";")[0].strip().lower()
        allowed_flat = [m for mimes in ALLOWED_TYPES.values() for m in mimes]
        # For ZIP-based formats (.docx, .xlsx, .pptx) or OLE-based formats (.doc, .xls, .ppt),
        # header_mime disambiguates the specific document type:
        if real_mime in {"application/zip", "application/x-zip-compressed"} and cleaned_header in allowed_flat:
            real_mime = cleaned_header
        elif real_mime in {"application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint"} and cleaned_header in allowed_flat:
            real_mime = cleaned_header
        elif real_mime == "video/webm" and cleaned_header == "audio/webm":
            real_mime = "audio/webm"
        elif real_mime is None and cleaned_header in allowed_flat:
            real_mime = cleaned_header

    if real_mime is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File type could not be determined. Allowed formats: Images, Videos, Audio, and Documents (PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, TXT, CSV, RTF, ZIP).",
        )

    allowed_flat = [m for mimes in ALLOWED_TYPES.values() for m in mimes]
    if real_mime not in allowed_flat:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Detected file type '{real_mime}' is not allowed.",
        )

    return real_mime


def get_file_type(mime_type: str) -> Optional[str]:
    for file_type, mime_types in ALLOWED_TYPES.items():
        if mime_type in mime_types:
            return file_type
    return None


MIME_EXTENSION_MAP = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
    "video/quicktime": ".mov",
    "audio/mpeg": ".mp3",
    "audio/ogg": ".ogg",
    "audio/wav": ".wav",
    "audio/mp4": ".m4a",
    "audio/aac": ".aac",
    "audio/x-m4a": ".m4a",
    "audio/webm": ".webm",
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "text/plain": ".txt",
    "text/csv": ".csv",
    "application/rtf": ".rtf",
    "application/zip": ".zip",
    "application/x-zip-compressed": ".zip",
}


import os
import logging

logger = logging.getLogger(__name__)

@router.post("/upload", response_model=UploadResponse)
async def upload_file(
    file: UploadFile = File(...),
    workspace_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user)
):
    if not file.filename or not file.filename.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Filename cannot be empty."
        )

    clean_filename = os.path.basename(file.filename.strip())

    file_content = await file.read()
    if len(file_content) == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty."
        )

    if len(file_content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="File too large. Maximum size is 50MB."
        )

    real_mime = _validate_mime(file_content, file.content_type)
    file_type = get_file_type(real_mime)

    if file_type == "image":
        file_content, real_mime = _compress_image_bytes(file_content, real_mime)

    verified_workspace_id = verify_workspace_access(current_user, db, workspace_id, required_permission=('inbox.conversations', 'brain.manage', 'templates.manage', 'marketing.campaigns', 'ai.chat'))
    ws_uuid = uuid.UUID(verified_workspace_id) if isinstance(verified_workspace_id, str) else verified_workspace_id

    upload_size_mb = max(1, (len(file_content) + 1024 * 1024 - 1) // (1024 * 1024))
    ent_check = EntitlementService.check_entitlement(db, ws_uuid, "storage", value=upload_size_mb)
    if not ent_check.get("allowed", True):
        EntitlementService.raise_entitlement_exceeded(db, ws_uuid, "storage", ent_check.get("limit", 100))

    file_extension = MIME_EXTENSION_MAP.get(real_mime, "")
    if not file_extension and "." in clean_filename:
        file_extension = f".{clean_filename.rsplit('.', 1)[-1].lower()}"
    unique_filename = f"{uuid.uuid4()}{file_extension}"
    relative_path = f"{ws_uuid}/{file_type}/{unique_filename}"

    storage = get_storage()
    try:
        public_url = await storage.save_file(relative_path, file_content, real_mime)
    except Exception as exc:
        logger.error(f"File upload storage failure: {exc}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="File upload storage operation failed. Please try again."
        )

    db_file = MediaFile(
        workspace_id=ws_uuid,
        file_path=relative_path,
        file_type=file_type,
        original_filename=clean_filename,
        file_size=len(file_content),
        mime_type=real_mime
    )
    db.add(db_file)
    db.commit()
    db.refresh(db_file)

    return UploadResponse(
        id=str(db_file.id),
        url=public_url,
        filename=clean_filename,
        file_size=len(file_content),
        file_type=file_type,
        mime_type=real_mime
    )