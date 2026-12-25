"""Library deduplication endpoint."""

from typing import Any, Dict, List, Tuple

from fastapi import APIRouter, Depends, Query, Request

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
    from backend.metadata import validate_storage_path, visual_fingerprints_match
    from backend.routes.client_sessions import remove_videos_from_all_continue_watching
    from backend.routes.health import invalidate_storage_cache
except ImportError:
    from auth import get_current_user
    from database import get_repository
    from metadata import validate_storage_path, visual_fingerprints_match
    from routes.client_sessions import remove_videos_from_all_continue_watching  # type: ignore
    from routes.health import invalidate_storage_cache  # type: ignore

from .file_helpers import _cleanup_video_disk_artifacts
from .helpers import _assert_can_write, _get_settings

router = APIRouter()


@router.post("/deduplicate")
async def deduplicate_library(
    request: Request,
    include_hidden: bool = Query(False),
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Remove duplicate titles, identical file fingerprints, and perceptual dHash copies."""
    from backend.auth import user_has_permission

    _assert_can_write(current_user)
    effective_include_hidden = bool(include_hidden and user_has_permission(current_user, "vault"))
    try:
        from backend.routes.discover import _canonical_media_key
    except ImportError:
        from routes.discover import _canonical_media_key

    app_settings = _get_settings(request)
    repo = getattr(request.app.state, "repository", None) or get_repository()
    is_admin = current_user.get("role") == "admin" or getattr(app_settings, "DISABLE_AUTH", False)
    cur_user = str(current_user.get("username") or "").strip()
    all_items, _ = await repo.list_videos(
        skip=0,
        limit=5000,
        owner_username=None if is_admin else cur_user,
        include_unowned=is_admin,
        include_hidden=effective_include_hidden,
    )

    scoped: List[Dict[str, Any]] = []
    for item in all_items:
        owner = str(item.get("owner_username") or "").strip()
        if not is_admin and owner and cur_user and owner != cur_user:
            continue
        scoped.append(item)

    n = len(scoped)
    parent = list(range(n))

    def _find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def _union(a: int, b: int) -> None:
        ra, rb = _find(a), _find(b)
        if ra != rb:
            parent[rb] = ra

    generic_titles = {"", "web video", "external video", "untitled", "untitled video", "video"}
    by_canon: Dict[Tuple[str, str], int] = {}
    by_hash: Dict[Tuple[str, str], int] = {}
    dhash_by_owner: Dict[str, List[Tuple[int, List[str], float]]] = {}

    for idx, item in enumerate(scoped):
        owner = str(item.get("owner_username") or "").strip()
        imdb_key, title_key = _canonical_media_key(
            item.get("title"),
            imdb_id=item.get("imdb_id"),
            season=item.get("season_number"),
            episode=item.get("episode_number"),
        )
        raw_clean = str(item.get("title") or "").strip().lower()
        canon = imdb_key or ("" if raw_clean in generic_titles else title_key)
        if canon:
            k = (owner, canon)
            if k in by_canon:
                _union(by_canon[k], idx)
            else:
                by_canon[k] = idx

        c_hash = str(item.get("content_hash") or "").strip()
        if c_hash:
            hk = (owner, c_hash)
            if hk in by_hash:
                _union(by_hash[hk], idx)
            else:
                by_hash[hk] = idx

        v_fp = item.get("visual_dhash")
        if isinstance(v_fp, list) and len(v_fp) >= 2:
            dur = float(item.get("duration_seconds") or 0.0)
            prev_list = dhash_by_owner.setdefault(owner, [])
            for prev_idx, prev_fp, prev_dur in prev_list:
                if visual_fingerprints_match(v_fp, dur, prev_fp, prev_dur):
                    _union(prev_idx, idx)
                    break
            prev_list.append((idx, v_fp, dur))

    clusters: Dict[int, List[Dict[str, Any]]] = {}
    for idx, item in enumerate(scoped):
        clusters.setdefault(_find(idx), []).append(item)

    removed_ids: List[str] = []
    kept_count = 0
    for group in clusters.values():
        if len(group) <= 1:
            kept_count += len(group)
            continue
        group.sort(
            key=lambda it: (
                1 if str(it.get("status") or "").upper() in {"LOCAL_READY", "READY"} else 0,
                int(it.get("width") or 0) * int(it.get("height") or 0),
                int(it.get("file_size_bytes") or 0),
                1 if it.get("poster_url") else 0,
                float(it.get("last_position_seconds") or 0),
            ),
            reverse=True,
        )
        keeper = group[0]
        kept_count += 1
        keeper_path = str(keeper.get("local_path") or "").strip()
        for dup in group[1:]:
            dup_id = str(dup.get("video_id") or "")
            if not dup_id:
                continue
            dup_path = str(dup.get("local_path") or "").strip()
            if dup_path and dup_path != keeper_path:
                try:
                    cand = validate_storage_path(dup_path, storage_dir=app_settings.storage_dir)
                    if cand.is_file():
                        cand.unlink(missing_ok=True)
                except Exception:
                    pass
            await repo.delete_video(dup_id)
            _cleanup_video_disk_artifacts(app_settings, dup_id)
            removed_ids.append(dup_id)

    if removed_ids:
        try:
            await remove_videos_from_all_continue_watching(repo, set(removed_ids))
        except Exception:
            pass
        invalidate_storage_cache()

    return {
        "removed_count": len(removed_ids),
        "kept_count": kept_count,
        "removed_ids": removed_ids,
    }
