"""Metadata enrichment and external subtitle search/fetch endpoints."""

import asyncio
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
import httpx

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
    from backend.media_enrichment import (
        enrich_video_record,
        parse_media_filename,
        search_external_subtitles,
        search_metadata_candidates,
        srt_to_webvtt,
        validate_subtitle_url,
    )
    from backend.metadata import resolve_metadata_asset, validate_video_id
except ImportError:
    from auth import get_current_user
    from database import get_repository
    from media_enrichment import (  # type: ignore
        enrich_video_record,
        parse_media_filename,
        search_external_subtitles,
        search_metadata_candidates,
        srt_to_webvtt,
        validate_subtitle_url,
    )
    from metadata import resolve_metadata_asset, validate_video_id

from .helpers import _assert_can_write, _dep, _get_settings, _is_admin_user, _video_belongs_to_user
from .schemas import MetadataEnrichRequest, SubtitleFetchRequest

router = APIRouter()


@router.post("/enrich-library")
async def enrich_user_library(
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Parse messy movie/TV filenames and enrich missing posters, ratings, and series tags."""
    _assert_can_write(current_user)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = _is_admin_user(current_user, app_settings)
    items, _ = await repo.list_videos(
        skip=0,
        limit=200,
        owner_username=None if is_admin else current_user["username"],
        include_unowned=is_admin,
    )
    candidates = [
        v
        for v in items
        if (
            not v.get("imdb_id")
            or not v.get("poster_url")
            or str(v.get("poster_url") or "").startswith("/metadata/")
            or not v.get("media_type")
        )
    ][:40]
    sem = asyncio.Semaphore(4)

    async def _worker(vid: Dict[str, Any]) -> bool:
        async with sem:
            try:
                await enrich_video_record(repo, vid, app_settings)
                return True
            except Exception:
                return False

    results = await asyncio.gather(*[_worker(v) for v in candidates])
    return {"checked": len(candidates), "enriched": sum(1 for ok in results if ok)}


@router.get("/{video_id}/metadata-search")
async def search_video_metadata_candidates(
    video_id: str,
    request: Request,
    q: Optional[str] = Query(None),
    media_type: str = Query("movie"),
    year: Optional[int] = Query(None),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Search TMDB/catalog candidates so users can fix wrong poster matches cleanly."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    parsed = parse_media_filename(video.get("title") or clean_id)
    query_str = (q or parsed.get("series_name") or parsed.get("clean_title") or "").strip()
    kind = media_type if media_type in ("movie", "series") else str(parsed.get("media_type") or "movie")
    candidates = await search_metadata_candidates(
        query_str,
        media_type=kind,
        release_year=year or parsed.get("release_year"),
        tmdb_api_key=getattr(app_settings, "TMDB_API_KEY", ""),
        catalog_url=getattr(app_settings, "CATALOG_PROVIDER_URL", "https://v3-cinemeta.strem.io"),
        limit=8,
    )
    return {"candidates": candidates}


@router.post("/{video_id}/metadata-enrich")
async def enrich_single_video(
    video_id: str,
    request: Request,
    payload: Optional[MetadataEnrichRequest] = None,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Parse title and fetch or apply poster/rating/episode metadata for a single video."""
    _assert_can_write(current_user)
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    explicit: Optional[Dict[str, Any]] = None
    if payload and (payload.clean_title or payload.poster_url or payload.imdb_id):
        safe_poster = None
        if payload.poster_url:
            raw_p = str(payload.poster_url).strip()
            if raw_p.startswith(("https://", "http://", "/metadata/")):
                safe_poster = raw_p
        explicit = {
            "clean_title": payload.clean_title,
            "poster_url": safe_poster,
            "imdb_id": payload.imdb_id,
            "tmdb_id": payload.tmdb_id,
            "imdb_rating": payload.imdb_rating,
            "release_year": payload.release_year,
            "overview": payload.overview,
            "genres": payload.genres or [],
            "media_type": payload.media_type,
        }
    return await enrich_video_record(
        repo,
        video,
        app_settings,
        force=bool(payload.force) if payload else False,
        override_query=payload.query if payload else None,
        override_year=payload.year if payload else None,
        override_media_type=payload.media_type if payload else None,
        explicit_candidate=explicit,
    )


@router.get("/{video_id}/subtitles/search")
async def search_subtitles_for_video(
    video_id: str,
    request: Request,
    q: Optional[str] = Query(None),
    lang: str = Query("eng"),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Search OpenSubtitles for matching subtitle files for this video."""
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    subs = await search_external_subtitles(
        video,
        query=(q or "").strip(),
        language=lang,
        opensubtitles_api_key=getattr(app_settings, "OPENSUBTITLES_API_KEY", ""),
        addon_url=getattr(app_settings, "OPENSUBTITLES_ADDON_URL", "https://opensubtitles-v3.strem.io"),
        catalog_url=getattr(app_settings, "CATALOG_PROVIDER_URL", "https://v3-cinemeta.strem.io"),
    )
    return {"subtitles": subs}


@router.post("/{video_id}/subtitles/fetch")
async def fetch_external_subtitle_to_video(
    video_id: str,
    payload: SubtitleFetchRequest,
    request: Request,
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Download an external .srt/.vtt subtitle, convert to WebVTT, and attach to the video."""
    _assert_can_write(current_user)
    clean_id = validate_video_id(video_id)
    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    video = await repo.get_by_id(clean_id)
    if not video or not _video_belongs_to_user(video, current_user, app_settings):
        raise HTTPException(status_code=404, detail=f"Video '{clean_id}' not found.")

    sub_validator = _dep("validate_subtitle_url", validate_subtitle_url)
    try:
        safe_url = await asyncio.to_thread(sub_validator, payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    max_bytes = 5 * 1024 * 1024
    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=10.0, follow_redirects=False) as client:
            cur_url = safe_url
            raw_text = ""
            for _ in range(4):
                async with client.stream("GET", cur_url) as resp:
                    if 300 <= resp.status_code < 400 and resp.headers.get("location"):
                        resp_url = getattr(resp, "url", None)
                        next_url = (
                            str(resp_url.join(resp.headers["location"]))
                            if hasattr(resp_url, "join")
                            else resp.headers["location"]
                        )
                        cur_url = await asyncio.to_thread(sub_validator, next_url)
                        continue
                    resp.raise_for_status()
                    cl_hdr = resp.headers.get("content-length") if getattr(resp, "headers", None) is not None else None
                    if cl_hdr:
                        try:
                            if int(cl_hdr) > max_bytes:
                                raise HTTPException(status_code=400, detail="Subtitle file exceeds 5 MB limit.")
                        except ValueError:
                            pass
                    buf = bytearray()
                    async for chunk in resp.aiter_bytes(chunk_size=65536):
                        buf.extend(chunk)
                        if len(buf) > max_bytes:
                            raise HTTPException(status_code=400, detail="Subtitle file exceeds 5 MB limit.")
                    raw_text = buf.decode("utf-8", errors="replace")
                    break
            else:
                raise HTTPException(status_code=502, detail="Too many redirects downloading subtitle.")
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Could not download subtitle: {exc}") from exc

    vtt_text = srt_to_webvtt(raw_text)
    existing_tracks = list(video.get("subtitle_tracks") or [])
    used_indices = [
        int(t.get("track_index") if t.get("track_index") is not None else t.get("index", -1))
        for t in existing_tracks
        if isinstance(t, dict)
    ]
    next_idx = max([99, *used_indices]) + 1

    target_path = resolve_metadata_asset(clean_id, f"sub_track_{next_idx}.vtt", storage_dir=app_settings.storage_dir)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    await asyncio.to_thread(target_path.write_text, vtt_text, encoding="utf-8")

    track_obj = {
        "index": next_idx,
        "track_index": next_idx,
        "language": (payload.language or "eng").strip() or "eng",
        "title": (payload.label or "External Subtitles").strip()[:80],
    }
    existing_tracks.append(track_obj)
    updated = await repo.update_video(clean_id, {"subtitle_tracks": existing_tracks})
    return {
        "track": track_obj,
        "subtitle_url": f"/api/media/{clean_id}/subtitles/{next_idx}",
        "video": updated or {**video, "subtitle_tracks": existing_tracks},
    }
