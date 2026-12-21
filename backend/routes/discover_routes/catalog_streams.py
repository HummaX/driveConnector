"""Discover stream parser and `/api/discover/streams` lookup route."""

import asyncio
import re
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urljoin

from fastapi import APIRouter, Depends, HTTPException, Query, Request
import httpx

try:
    from backend.auth import get_current_user
    from backend.downloader import validate_external_url
    from backend.permissions import require_feature
    from backend.torrent_parser import parse_torrent_filename
except ImportError:
    from auth import get_current_user
    from downloader import validate_external_url
    from permissions import require_feature
    from torrent_parser import parse_torrent_filename

from .helpers import _dep, _get_settings, _normalize_addon_base, _require_vpn_connected, _safe_int
from .schemas import DEFAULT_STREAM_PROVIDER_FALLBACKS

router = APIRouter()

_PROVIDER_SEED_LEECH_PAIR_RE = re.compile(r"(?:👤|👥)\s*(\d+)\s*/\s*(\d+)")
_PROVIDER_SEEDS_RE = re.compile(r"(?:👤|👥|\bseeds?(?:ers)?\s*[:=]?|\bs\s*:)\s*(\d+)", re.IGNORECASE)
_PROVIDER_LEECHERS_RE = re.compile(r"(?:\bleech(?:ers?)?\s*[:=]?|\bl\s*:|⬇️|⬇)\s*(\d+)", re.IGNORECASE)
_PROVIDER_SIZE_RE = re.compile(r"(?:💾\s*)?(\d+(?:\.\d+)?\s*(?:TB|GB|MB))", re.IGNORECASE)
_PROVIDER_TRACKER_RE = re.compile(r"(?:⚙️|🌐)\s*([^\n\r]+)")
_PROVIDER_QUALITY_RE = re.compile(r"(2160p|4K|1080p|720p|480p|REMUX|HDR10\+?|DV|BluRay|WEB-DL|WEBRip)", re.IGNORECASE)


def parse_provider_stream(item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Extract clean release title, quality, seeders, file size, and tracker from stream provider JSON."""
    ih = (item.get("infoHash") or item.get("infohash") or "").strip().lower()
    if not ih:
        return None
    f_idx = max(0, _safe_int(item.get("fileIdx"), 0))
    raw_name = str(item.get("name") or "HD Stream").strip()
    raw_title = str(item.get("title") or item.get("description") or raw_name or ih).strip()
    combined = f"{raw_name}\n{raw_title}"

    first_line = next((ln.strip() for ln in raw_title.splitlines() if ln.strip()), raw_name)
    pair_match = _PROVIDER_SEED_LEECH_PAIR_RE.search(combined)
    if pair_match:
        seeds = max(0, int(pair_match.group(1)))
        leechers = max(0, int(pair_match.group(2)))
    else:
        seeds_match = _PROVIDER_SEEDS_RE.search(combined)
        if seeds_match:
            seeds = max(0, int(seeds_match.group(1)))
        else:
            try:
                seeds = max(0, int(item.get("seed") if item.get("seed") is not None else (item.get("seeds") or 0)))
            except (TypeError, ValueError):
                seeds = 0

        leech_match = _PROVIDER_LEECHERS_RE.search(combined)
        if leech_match:
            leechers = max(0, int(leech_match.group(1)))
        else:
            raw_leech = item.get("leechers") if item.get("leechers") is not None else item.get("leech")
            if raw_leech is not None:
                try:
                    leechers = max(0, int(raw_leech))
                except (TypeError, ValueError):
                    leechers = 0
            elif item.get("peers") is not None:
                try:
                    peers_num = int(item["peers"])
                    leechers = max(0, peers_num - seeds) if peers_num >= seeds else max(0, peers_num)
                except (TypeError, ValueError):
                    leechers = 0
            else:
                leechers = 0
    size_match = _PROVIDER_SIZE_RE.search(combined)
    size = size_match.group(1).upper() if size_match else ""
    prov_match = _PROVIDER_TRACKER_RE.search(combined)
    provider = prov_match.group(1).strip() if prov_match else ""

    behavior_hints = item.get("behaviorHints") or {}
    hint_filename = str(behavior_hints.get("filename") or "").strip()
    parser_fn = _dep("parse_torrent_filename", parse_torrent_filename)
    parsed_meta = parser_fn(hint_filename or first_line)
    if not parsed_meta.get("format") and not parsed_meta.get("video_codec") and hint_filename:
        parsed_meta = parser_fn(first_line)

    q_tags = []
    for m in _PROVIDER_QUALITY_RE.finditer(combined):
        tok = m.group(1)
        norm = "4K" if tok.lower() in ("4k", "2160p") else tok
        if norm.lower() not in {x.lower() for x in q_tags}:
            q_tags.append(norm)
        if len(q_tags) >= 3:
            break
    if not q_tags:
        for fallback_tok in (parsed_meta.get("resolution"), parsed_meta.get("format")):
            if fallback_tok:
                q_tags.append(fallback_tok)
    quality = " · ".join(q_tags)

    return {
        "infohash": ih,
        "file_idx": f_idx,
        "name": raw_name,
        "title": raw_title,
        "release_title": first_line,
        "clean_name": parsed_meta["clean_name"],
        "quality": quality,
        "format": parsed_meta["format"],
        "video_codec": parsed_meta["video_codec"],
        "audio": parsed_meta["audio"],
        "hdr": parsed_meta["hdr"],
        "group": parsed_meta["group"],
        "parsed": parsed_meta,
        "seeds": seeds,
        "leechers": leechers,
        "size": size,
        "provider": provider,
        "behavior_hints": behavior_hints,
        "sources": list(item.get("sources") or [])[:30],
    }


@router.get("/api/discover/streams")
async def list_discover_streams(
    request: Request,
    type: str = Query(..., pattern="^(movie|series)$"),
    id: str = Query(..., min_length=1, max_length=128),
    addon_url: Optional[str] = Query(None),
    _user: Dict[str, Any] = Depends(require_feature("discover")),
) -> Dict[str, Any]:
    """Fetch torrent stream candidates (infohash, seeds, size, quality) with automatic failover."""
    await _require_vpn_connected(request)
    app_settings = _get_settings(request)
    stream_path = f"/stream/{type}/{quote(id.strip(), safe=':')}.json"

    candidates: List[str] = []
    if addon_url and addon_url.strip():
        addon_base = _normalize_addon_base(addon_url)
        try:
            await asyncio.to_thread(validate_external_url, addon_base)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Blocked unsafe provider URL: {exc}") from exc
        candidates.append(addon_base)
    else:
        raw_configured = (
            getattr(app_settings, "STREAM_PROVIDER_URL", "")
            or getattr(app_settings, "STREMIO_ADDON_URL", "")
            or "https://torrentio.strem.fun"
        ).strip()
        raw_parts = [p.strip() for p in raw_configured.split(",") if p.strip()] or ["https://torrentio.strem.fun"]
        for raw_entry in [*raw_parts, *DEFAULT_STREAM_PROVIDER_FALLBACKS]:
            base = _normalize_addon_base(raw_entry)
            if base not in candidates:
                candidates.append(base)

    any_ok = False
    last_error = "No stream sources available"
    parser_fn = _dep("parse_provider_stream", parse_provider_stream)
    httpx_mod = _dep("httpx", httpx)

    async with httpx_mod.AsyncClient(
        timeout=12.0,
        follow_redirects=False,
        headers={"Accept": "application/json", "User-Agent": "CloudCinema/2.1"},
    ) as client:
        for candidate_base in candidates:
            target_url = f"{candidate_base}{stream_path}"
            resp = None
            try:
                cur_url = target_url
                for _hop in range(4):
                    resp = await client.get(cur_url)
                    if resp.status_code in (301, 302, 303, 307, 308) and resp.headers.get("location"):
                        next_url = urljoin(cur_url, resp.headers["location"])
                        await asyncio.to_thread(validate_external_url, next_url)
                        cur_url = next_url
                        continue
                    break
            except Exception as exc:
                last_error = f"Failed to query {candidate_base}: {exc}"
                continue

            if resp is None or resp.status_code != 200:
                last_error = f"Stream provider ({candidate_base}) returned HTTP {resp.status_code if resp is not None else 'ERR'}"
                continue

            try:
                data = resp.json() or {}
            except Exception as exc:
                last_error = f"Invalid JSON from {candidate_base}: {exc}"
                continue

            any_ok = True
            seen_keys: set[tuple[str, int]] = set()
            normalized: List[Dict[str, Any]] = []
            for item in data.get("streams") or []:
                parsed = parser_fn(item)
                if parsed is None:
                    continue
                dedup_key = (parsed["infohash"], parsed["file_idx"])
                if dedup_key in seen_keys:
                    continue
                seen_keys.add(dedup_key)
                normalized.append(parsed)

            if normalized:
                normalized.sort(key=lambda s: s.get("seeds", 0), reverse=True)
                return {
                    "addon_configured": True,
                    "addon_source": candidate_base,
                    "count": len(normalized),
                    "streams": normalized,
                }

    if any_ok:
        return {"addon_configured": True, "addon_source": candidates[0], "count": 0, "streams": []}
    raise HTTPException(status_code=502, detail=last_error)
