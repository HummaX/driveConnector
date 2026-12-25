"""Admin Google Colab AI Account & GPU routes + Subtitle Generation & Transcript API."""

from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel

try:
    from backend.auth import create_signed_media_params, get_current_user, get_current_user_flexible
    from backend.colab_ai_accounts import (
        check_colab_cli_status,
        complete_colab_oauth_session,
        delete_ai_account,
        list_ai_accounts_and_settings,
        refresh_ai_account,
        start_colab_oauth_session,
        update_ai_settings,
    )
    from backend.config import settings
    from backend.database import get_repository
    from backend.permissions import user_has_permission
    from backend.routes.media import _resolve_local_media_path
    from backend.subtitle_queue import (
        delete_subtitle_track,
        get_cu_usage_summary,
        get_subtitle_track_by_id,
        list_tracks_for_source,
        parse_subtitles_to_cues,
        subtitle_queue_manager,
    )
except ImportError:  # pragma: no cover
    from auth import create_signed_media_params, get_current_user, get_current_user_flexible  # type: ignore
    from colab_ai_accounts import (  # type: ignore
        check_colab_cli_status,
        complete_colab_oauth_session,
        delete_ai_account,
        list_ai_accounts_and_settings,
        refresh_ai_account,
        start_colab_oauth_session,
        update_ai_settings,
    )
    from config import settings  # type: ignore
    from database import get_repository  # type: ignore
    from permissions import user_has_permission  # type: ignore
    from routes.media import _resolve_local_media_path  # type: ignore
    from subtitle_queue import (  # type: ignore
        delete_subtitle_track,
        get_cu_usage_summary,
        get_subtitle_track_by_id,
        list_tracks_for_source,
        parse_subtitles_to_cues,
        subtitle_queue_manager,
    )

admin_ai_router = APIRouter(prefix="/api/admin/ai-accounts", tags=["admin-ai"])
subtitles_router = APIRouter(prefix="/api/subtitles", tags=["subtitles"])


def _is_admin(user: Dict[str, Any], request: Request) -> bool:
    cfg = getattr(request.app.state, "settings", None) or settings
    return bool(user.get("role") == "admin" or user.get("username") == getattr(cfg, "ADMIN_USERNAME", "admin"))


def _require_admin(user: Dict[str, Any], request: Request) -> None:
    if not _is_admin(user, request):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Admin access required.")


def _assert_source_permission(user: Dict[str, Any], source_type: str) -> None:
    st = (source_type or "").strip().lower()
    if st == "drive" and not user_has_permission(user, "drive"):
        raise HTTPException(status_code=403, detail="Google Drive access required.")
    if st == "vault" and not user_has_permission(user, "vault"):
        raise HTTPException(status_code=403, detail="Private Vault access required.")
    if st == "local" and not user_has_permission(user, "library"):
        raise HTTPException(status_code=403, detail="Library access required.")
    if st not in ("drive", "vault", "local"):
        raise HTTPException(status_code=400, detail="Invalid source_type. Must be 'drive', 'vault', or 'local'.")


class OAuthCompleteRequest(BaseModel):
    session_id: str
    auth_code: str
    label: Optional[str] = ""


class UpdateAiSettingsRequest(BaseModel):
    gpu_preference: Optional[str] = None
    active_account_id: Optional[str] = None
    auto_fallback: Optional[bool] = None


class GenerateSubtitleRequest(BaseModel):
    source_type: str  # "drive" | "vault" | "local"
    source_id: str    # drive file_id or local/vault video_id
    account_id: Optional[str] = ""  # required for drive
    title: Optional[str] = ""
    language: str = "en"            # "en", "auto", or ISO code ("ja", "es", etc.)
    task: str = "transcribe"        # "transcribe" | "translate"
    engine: str = "auto"            # "auto" | "cohere" | "parakeet" | "whisperx"
    force: bool = False             # if False, return existing track when files exist on disk


def _track_files_exist(track: Dict[str, Any]) -> bool:
    for key in ("vtt_path", "srt_path"):
        raw = str(track.get(key) or "").strip()
        if raw:
            p = Path(raw)
            try:
                if p.is_file() and p.stat().st_size > 0:
                    return True
            except OSError:
                pass
    return False


# ====================================================================
# ADMIN GOOGLE COLAB AI ACCOUNTS & GPU SETTINGS
# ====================================================================


@admin_ai_router.get("/status")
async def get_colab_cli_readiness(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    st = await check_colab_cli_status()
    st["circuit_breaker"] = subtitle_queue_manager.get_circuit_breaker_status()
    return st


@admin_ai_router.post("/circuit-reset")
async def reset_colab_circuit_breaker(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    subtitle_queue_manager.reset_circuit_breaker()
    return {"reset": True, "circuit_breaker": subtitle_queue_manager.get_circuit_breaker_status()}


@admin_ai_router.get("")
async def get_admin_ai_accounts(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await list_ai_accounts_and_settings(repo)


@admin_ai_router.get("/usage")
async def get_admin_ai_usage(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    return await get_cu_usage_summary(repo)


@admin_ai_router.post("/oauth/start")
async def start_admin_ai_oauth(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    try:
        return await start_colab_oauth_session()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.post("/oauth/complete")
async def complete_admin_ai_oauth(
    payload: OAuthCompleteRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        account = await complete_colab_oauth_session(
            repo,
            payload.session_id,
            payload.auth_code,
            label=payload.label or "",
        )
        return {"account": account}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.post("/{account_id}/refresh")
async def refresh_admin_ai_account(
    account_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        account = await refresh_ai_account(repo, account_id)
        return {"account": account}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.patch("/settings")
async def patch_admin_ai_settings(
    payload: UpdateAiSettingsRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        return await update_ai_settings(
            repo,
            gpu_preference=payload.gpu_preference,
            active_account_id=payload.active_account_id,
            auto_fallback=payload.auto_fallback,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@admin_ai_router.delete("/{account_id}")
async def remove_admin_ai_account(
    account_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    _require_admin(current_user, request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    try:
        return await delete_ai_account(
            repo,
            account_id,
            active_job_account_ids=subtitle_queue_manager.active_account_ids(),
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


# ====================================================================
# SUBTITLE GENERATION & INTERACTIVE TRANSCRIPT ENDPOINTS
# ====================================================================


def _attach_signed_track_urls(track: Dict[str, Any], username: str) -> Dict[str, Any]:
    tid = str(track["track_id"])
    sig = create_signed_media_params(tid, username, scope="media", ttl_seconds=7200)
    qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
    copy = {k: v for k, v in track.items() if k not in ("srt_path", "vtt_path")}
    copy["vtt_url"] = f"/api/subtitles/{quote(tid, safe='')}/content?format=vtt&{qs}"
    copy["srt_url"] = f"/api/subtitles/{quote(tid, safe='')}/content?format=srt&{qs}"
    copy["json_url"] = f"/api/subtitles/{quote(tid, safe='')}/content?format=json&{qs}"
    return copy


@subtitles_router.post("/generate")
async def generate_subtitles_job(
    payload: GenerateSubtitleRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Queue a GPU subtitle generation job for a Drive, Vault, or Local video."""
    st = (payload.source_type or "").strip().lower()
    _assert_source_permission(current_user, st)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    app_settings = getattr(request.app.state, "settings", None) or settings
    username = current_user["username"]
    is_admin = _is_admin(current_user, request)

    local_path = ""
    title = (payload.title or "").strip()

    if st in ("local", "vault"):
        video = await repo.get_by_id(payload.source_id)
        if not video:
            raise HTTPException(status_code=404, detail="Video not found.")
        owner = str(video.get("owner_username") or "").strip()
        if not is_admin and (not owner or owner != username):
            raise HTTPException(status_code=404, detail="Video not found.")
        if video.get("is_hidden") and not user_has_permission(current_user, "vault"):
            raise HTTPException(status_code=403, detail="Private Vault access required.")
        st = "vault" if video.get("is_hidden") else "local"
        resolved = _resolve_local_media_path(video, app_settings)
        if resolved is None or not resolved.is_file():
            raise HTTPException(status_code=400, detail="Video file is not downloaded locally on the server.")
        local_path = str(resolved)
        title = title or str(video.get("title") or payload.source_id)
    else:
        title = title or payload.source_id

    req_lang = (payload.language or "en").strip().lower()
    req_task = "translate" if str(payload.task or "").strip().lower() == "translate" else "transcribe"
    clean_source_id = payload.source_id.strip()

    # Skip re-generation if a matching subtitle track already exists on disk (unless force=True)
    existing_tracks = await list_tracks_for_source(
        repo,
        source_type=st,
        source_id=clean_source_id,
        owner_username=username,
        is_admin=is_admin,
    )
    for tr in existing_tracks:
        tr_task = str(tr.get("task") or "transcribe").strip().lower()
        tr_lang = str(tr.get("language") or "en").strip().lower()
        same_target = (tr_task == req_task) and (
            tr_lang == req_lang or req_lang == "auto" or (req_task == "translate" and tr_lang == "en")
        )
        if not same_target:
            continue
        if not _track_files_exist(tr):
            # Missing on disk -> remove stale index entry so we cleanly regenerate
            await delete_subtitle_track(repo, str(tr.get("track_id") or ""))
            continue
        if not payload.force:
            return {
                "status": "already_exists",
                "already_exists": True,
                "track": _attach_signed_track_urls(tr, username),
                "job": None,
            }

    try:
        job = await subtitle_queue_manager.enqueue_job(
            app=request.app,
            repo=repo,
            username=username,
            source_type=st,
            source_id=clean_source_id,
            account_id=(payload.account_id or "primary").strip(),
            local_path=local_path,
            title=title,
            language=req_lang,
            task=req_task,
            engine=payload.engine,
        )
        return {"status": "queued", "already_exists": False, "job": job}
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@subtitles_router.get("/{track_id}/content")
async def get_subtitle_track_content(
    track_id: str,
    request: Request,
    format: str = Query("vtt"),
    current_user: Dict[str, Any] = Depends(get_current_user_flexible),
) -> Any:
    """Serve subtitle content as WebVTT (.vtt), SubRip (.srt), or JSON cues [{start_ms, end_ms, text}]."""
    repo = getattr(request.app.state, "repository", None) or get_repository()
    track = await get_subtitle_track_by_id(repo, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Subtitle track not found.")

    _assert_source_permission(current_user, str(track.get("source_type") or "local"))
    track_owner = str(track.get("owner_username") or "").strip()
    if not _is_admin(current_user, request) and (not track_owner or track_owner != current_user["username"]):
        raise HTTPException(status_code=404, detail="Subtitle track not found.")

    fmt = (format or "vtt").strip().lower()
    vtt_p = Path(track.get("vtt_path") or "")
    srt_p = Path(track.get("srt_path") or "")

    if fmt == "json":
        src_p = vtt_p if vtt_p.is_file() else srt_p
        if not src_p.is_file():
            raise HTTPException(status_code=404, detail="Subtitle file missing on server.")
        cues = parse_subtitles_to_cues(src_p.read_text(encoding="utf-8", errors="replace"))
        return {
            "track_id": track_id,
            "language": track.get("language"),
            "task": track.get("task"),
            "gpu_tier": track.get("gpu_tier"),
            "engine": track.get("engine"),
            "cues": cues,
        }

    if fmt == "srt":
        if not srt_p.is_file():
            raise HTTPException(status_code=404, detail="SRT file missing on server.")
        return Response(
            content=srt_p.read_bytes(),
            media_type="application/x-subrip; charset=utf-8",
            headers={"Cache-Control": "private, max-age=3600"},
        )

    if not vtt_p.is_file():
        raise HTTPException(status_code=404, detail="VTT file missing on server.")
    return Response(
        content=vtt_p.read_bytes(),
        media_type="text/vtt; charset=utf-8",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@subtitles_router.get("/{source_type}/{source_id:path}")
async def list_subtitles_for_video(
    source_type: str,
    source_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """List saved subtitle tracks & any active generation job for a Drive, Vault, or Local video."""
    st = (source_type or "").strip().lower()
    _assert_source_permission(current_user, st)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    username = current_user["username"]
    is_admin = _is_admin(current_user, request)

    tracks = await list_tracks_for_source(
        repo,
        source_type=st,
        source_id=source_id.strip(),
        owner_username=username,
        is_admin=is_admin,
    )
    # Only surface tracks whose subtitle files still exist on disk
    valid_tracks = [t for t in tracks if _track_files_exist(t)]
    signed_tracks = [_attach_signed_track_urls(t, username) for t in valid_tracks]
    jobs = subtitle_queue_manager.list_jobs_for_source(
        st,
        source_id.strip(),
        owner_username=username,
        is_admin=is_admin,
    )
    active_job = next((j for j in jobs if j.get("status") in ("QUEUED", "DOWNLOADING", "PROCESSING")), None)
    return {"tracks": signed_tracks, "active_job": active_job}


@subtitles_router.delete("/{track_id}")
async def remove_subtitle_track(
    track_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    repo = getattr(request.app.state, "repository", None) or get_repository()
    track = await get_subtitle_track_by_id(repo, track_id)
    if not track:
        raise HTTPException(status_code=404, detail="Subtitle track not found.")
    _assert_source_permission(current_user, str(track.get("source_type") or "local"))
    track_owner = str(track.get("owner_username") or "").strip()
    if not _is_admin(current_user, request) and (not track_owner or track_owner != current_user["username"]):
        raise HTTPException(status_code=404, detail="Subtitle track not found.")
    deleted = await delete_subtitle_track(repo, track_id)
    return {"deleted": deleted, "track_id": track_id}


@subtitles_router.post("/jobs/{job_id}/cancel")
async def cancel_subtitle_job(
    job_id: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    try:
        job = subtitle_queue_manager.cancel_job(
            request.app,
            job_id,
            current_user["username"],
            is_admin=_is_admin(current_user, request),
        )
        return {"cancelled": True, "job": job}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
