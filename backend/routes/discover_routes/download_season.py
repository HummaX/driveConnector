"""Discover full-season pack download endpoint."""

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, HTTPException, Request

try:
    from backend.auth import get_current_user
except ImportError:
    from auth import get_current_user

from .catalog_meta import get_discover_meta
from .catalog_streams import list_discover_streams
from .downloads import download_discover_stream
from .helpers import _dep, _require_vpn_connected
from .schemas import DiscoverDownloadRequest, SeasonPackDownloadRequest

router = APIRouter()


@router.post("/api/discover/download-season")
async def download_discover_season(
    payload: SeasonPackDownloadRequest,
    request: Request,
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Queue best-quality downloads for all episodes in a TV season."""
    from backend.auth import user_has_permission

    if not user_has_permission(_user, "discover"):
        raise HTTPException(status_code=403, detail="Discover access required.")
    if not user_has_permission(_user, "downloads"):
        raise HTTPException(status_code=403, detail="Downloads permission required.")
    await _require_vpn_connected(request)
    clean_imdb = (payload.imdb_id or "").strip().split(":")[0]
    if not clean_imdb:
        raise HTTPException(status_code=400, detail="Valid series ID is required.")
    season_num = max(1, int(payload.season or 1))
    cap = max(1, min(50, int(payload.max_episodes or 24)))

    meta = await _dep("get_discover_meta", get_discover_meta)("series", clean_imdb, request, _user=_user)
    season_eps = [ep for ep in (meta.get("episodes") or []) if int(ep.get("season") or 0) == season_num][:cap]
    if not season_eps:
        raise HTTPException(status_code=404, detail=f"No episodes found for Season {season_num}.")

    queued_count = 0
    skipped_count = 0
    failed_count = 0
    results: List[Dict[str, Any]] = []
    pack_id = f"season:{clean_imdb}:s{season_num}"
    pack_title = f"{payload.series_name.strip()} · Season {season_num}"

    streams_fn = _dep("list_discover_streams", list_discover_streams)
    dl_fn = _dep("download_discover_stream", download_discover_stream)

    for ep in season_eps:
        ep_id = str(ep.get("id") or "")
        ep_num = int(ep.get("episode") or 1)
        ep_tag = f"S{season_num:02d}E{ep_num:02d}"
        ep_title = f"{payload.series_name.strip()} {ep_tag}".strip()
        try:
            st_data = await streams_fn(request, type="series", id=ep_id, addon_url=None, _user=_user)
            streams = [s for s in (st_data.get("streams") or []) if int(s.get("seeds") or 0) > 0]
            if not streams:
                failed_count += 1
                results.append({"episode_id": ep_id, "episode": ep_tag, "status": "no_sources"})
                continue
            streams.sort(
                key=lambda s: (1 if "1080" in str(s.get("quality") or "").lower() else 0, int(s.get("seeds") or 0)),
                reverse=True,
            )
            best = streams[0]
            dl_req = DiscoverDownloadRequest(
                infohash=str(best["infohash"]),
                file_idx=int(best.get("file_idx") or 0),
                title=f"{ep_title} ({best.get('quality') or 'HD'})",
                filename=(best.get("behavior_hints") or {}).get("filename") or best.get("release_title") or "",
                poster_url=payload.poster_url or meta.get("poster"),
                imdb_id=clean_imdb,
                network=meta.get("network"),
                media_type="series",
                series_name=payload.series_name.strip(),
                season_number=season_num,
                episode_number=ep_num,
                pack_id=pack_id,
                pack_title=pack_title,
                sources=list(best.get("sources") or []),
            )
            dl_res = await dl_fn(dl_req, request, _user=_user)
            if dl_res.get("already_ready") or dl_res.get("already_queued"):
                skipped_count += 1
            else:
                queued_count += 1
            results.append({"episode_id": ep_id, "episode": ep_tag, "status": dl_res.get("status", "queued")})
        except Exception as exc:
            failed_count += 1
            results.append({"episode_id": ep_id, "episode": ep_tag, "status": "failed", "error": str(exc)})

    return {
        "series_name": payload.series_name.strip(),
        "season": season_num,
        "total_episodes": len(season_eps),
        "queued_count": queued_count,
        "skipped_count": skipped_count,
        "failed_count": failed_count,
        "items": results,
    }
