"""Filename parsing, TMDB/Cinemeta scored matching, and 1-click OpenSubtitles lookup."""

import logging
import re
from typing import Any, Dict, List, Optional
from urllib.parse import quote

import httpx

try:
    from backend.downloader import validate_external_url
except ImportError:  # pragma: no cover
    from downloader import validate_external_url  # type: ignore

logger = logging.getLogger("driveconnector.enrichment")

_EXT_RE = re.compile(r"\.(?:mp4|mkv|webm|mov|avi|m4v|ts)$", re.IGNORECASE)
_TV_PATTERNS = (
    re.compile(r"(?i)^(?P<show>.+?)[.\s_-]+[Ss](?P<season>\d{1,2})[.\s_-]*[Ee](?P<episode>\d{1,3})\b"),
    re.compile(r"(?i)^(?P<show>.+?)[.\s_-]+(?P<season>\d{1,2})x(?P<episode>\d{1,3})\b"),
    re.compile(
        r"(?i)^(?P<show>.+?)[.\s_-]+Season[.\s_-]*(?P<season>\d{1,2})[.\s_-]+Episode[.\s_-]*(?P<episode>\d{1,3})\b"
    ),
)
_YEAR_RE = re.compile(r"\b(19\d{2}|20\d{2})\b")
_PAREN_RELEASE_RE = re.compile(
    r"\([^)]*(?:2160p|1080p|720p|480p|4k|uhd|hdr\d*\+?|dv|dolby|bluray|blu-ray|bdrip|brrip|web-?dl|web-?rip|hdtv|remux|x264|x265|h\.?26[45]|hevc|aac|ac3|eac3|dts|atmos)[^)]*\)",
    re.IGNORECASE,
)
_RELEASE_NOISE_RE = re.compile(
    r"(?i)\b(?:2160p|1080p|720p|480p|4k|uhd|hdr10\+?|hdr|dv|blu-?ray|bdrip|brrip|web-?dl|webdl|web-?rip|hdtv|"
    r"dvdrip|remux|x264|x265|h\.?264|h\.?265|hevc|av1|xvid|aac|ac3|eac3|ddp?5\.?1|ddp?7\.?1|dts(?:-hd)?|truehd|"
    r"atmos|5\.1|7\.1|10bit|proper|repack|extended|unrated|directors\.?cut|yts|yify|rarbg|sparks)\b.*$"
)
_HEX_OR_CAMERA_RE = re.compile(
    r"^(?:media[\s·._-]+)?(?:[a-f0-9]{6,}|vid[._-]?\d+|img[._-]?\d+|pxl[._-]?\d+|dsc[._-]?\d+|clip\d+|video\d+|screen.?recording.*)$",
    re.IGNORECASE,
)


def _humanize(raw: str) -> str:
    cleaned = re.sub(r"\[[^\]]*\]", " ", str(raw or ""))
    cleaned = _PAREN_RELEASE_RE.sub(" ", cleaned)
    cleaned = cleaned.replace("\u00b7", " ")
    cleaned = re.sub(r"[._]+", " ", cleaned)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" -_")
    return cleaned


def _is_opaque_title(title: str) -> bool:
    clean = str(title or "").strip()
    if not clean or clean.lower() == "untitled":
        return True
    if _HEX_OR_CAMERA_RE.match(clean):
        return True
    alpha_tokens = re.findall(r"[A-Za-z]{2,}", clean)
    if not alpha_tokens:
        return True
    if len(alpha_tokens) == 1 and re.fullmatch(r"[a-f0-9]{6,}", clean.replace(" ", ""), re.IGNORECASE):
        return True
    return False


def parse_media_filename(raw_title: str) -> Dict[str, Any]:
    """Extract clean title, movie vs. TV series, season/episode numbers, and release year."""
    stem = _EXT_RE.sub("", str(raw_title or "").strip())
    if not stem:
        return {
            "media_type": "movie",
            "clean_title": "Untitled",
            "series_name": None,
            "season_number": None,
            "episode_number": None,
            "release_year": None,
        }

    # Strip release parentheses early while retaining year parens like "(1992)"
    stem = _PAREN_RELEASE_RE.sub(" ", stem).replace("\u00b7", " ").strip()

    for pat in _TV_PATTERNS:
        m = pat.search(stem)
        if m:
            raw_show = m.group("show")
            year_match = _YEAR_RE.search(raw_show)
            release_year = int(year_match.group(1)) if year_match else None
            show_wo_year = _YEAR_RE.sub("", raw_show).strip(" ()-_.")
            show_name = _humanize(show_wo_year) or _humanize(raw_show) or stem
            season = int(m.group("season"))
            episode = int(m.group("episode"))
            return {
                "media_type": "series",
                "clean_title": show_name,
                "series_name": show_name,
                "season_number": season,
                "episode_number": episode,
                "release_year": release_year,
            }

    trimmed = _RELEASE_NOISE_RE.sub("", stem).strip(" ()-_.")
    year_match = _YEAR_RE.search(trimmed or stem)
    release_year: Optional[int] = None
    if year_match:
        release_year = int(year_match.group(1))
        idx = trimmed.find(year_match.group(0)) if trimmed else -1
        if idx > 0:
            trimmed = trimmed[:idx].strip(" ()-_.")
    clean_title = _humanize(trimmed) or _humanize(stem) or stem
    return {
        "media_type": "movie",
        "clean_title": clean_title,
        "series_name": None,
        "season_number": None,
        "episode_number": None,
        "release_year": release_year,
    }


def _normalize_match_text(text: str) -> str:
    low = re.sub(r"[^a-z0-9\s]", " ", str(text or "").lower())
    return re.sub(r"\s+", " ", low).strip()


def _strip_article(norm: str) -> str:
    return re.sub(r"^(?:the|a|an)\s+", "", norm).strip()


def _score_candidate(
    query: str,
    release_year: Optional[int],
    cand_name: str,
    cand_year: Optional[int],
    has_poster: bool,
    rating: Optional[str] = None,
) -> float:
    nq = _normalize_match_text(query)
    nc = _normalize_match_text(cand_name)
    if not nq or not nc:
        return 0.0

    score = 0.0
    if nq == nc:
        score += 100.0
    elif _strip_article(nq) == _strip_article(nc):
        score += 90.0
    else:
        qt = set(nq.split())
        ct = set(nc.split())
        union = qt | ct
        overlap = len(qt & ct) / max(1, len(union))
        score += overlap * 60.0
        if len(nq) >= 4 and (nq in nc or nc in nq):
            score += 18.0

    if release_year and cand_year:
        diff = abs(int(release_year) - int(cand_year))
        if diff == 0:
            score += 65.0
        elif diff == 1:
            score += 20.0
        elif diff >= 3:
            score -= 45.0
    elif cand_year:
        score += 5.0

    if has_poster:
        score += 10.0
    try:
        if rating:
            score += min(5.0, float(rating) * 0.5)
    except (TypeError, ValueError):
        pass
    return round(score, 2)


async def _lookup_cinemeta_candidates(
    query: str,
    media_type: str,
    release_year: Optional[int],
    cinemeta_url: str,
    limit: int = 8,
) -> List[Dict[str, Any]]:
    target_type = "series" if media_type == "series" else "movie"
    url = f"{cinemeta_url.rstrip('/')}/catalog/{target_type}/top/search={quote(query)}.json"
    async with httpx.AsyncClient(timeout=5.0, follow_redirects=True) as client:
        resp = await client.get(url, headers={"Accept": "application/json"})
        resp.raise_for_status()
        metas = resp.json().get("metas") or []

    out: List[Dict[str, Any]] = []
    for m in metas[:20]:
        name = str(m.get("name") or "").strip()
        if not name:
            continue
        rel = str(m.get("releaseInfo") or "").strip()
        ym = _YEAR_RE.search(rel)
        cand_year = int(ym.group(1)) if ym else None
        poster = m.get("poster") or None
        rating = str(m.get("imdbRating") or "").strip() or None
        sc = _score_candidate(query, release_year, name, cand_year, bool(poster), rating)
        out.append({
            "clean_title": name,
            "poster_url": poster,
            "imdb_id": m.get("imdb_id") or m.get("id") or None,
            "tmdb_id": None,
            "imdb_rating": rating,
            "release_year": cand_year,
            "genres": [str(g) for g in (m.get("genres") or [])[:4]],
            "overview": str(m.get("description") or "").strip() or None,
            "media_type": target_type,
            "score": sc,
        })
    out.sort(key=lambda c: float(c.get("score") or 0.0), reverse=True)
    return out[:limit]


async def _lookup_tmdb_candidates(
    query: str,
    media_type: str,
    release_year: Optional[int],
    tmdb_api_key: str,
    limit: int = 8,
) -> List[Dict[str, Any]]:
    kind = "tv" if media_type == "series" else "movie"
    params: Dict[str, Any] = {"api_key": tmdb_api_key, "query": query, "include_adult": "false"}
    if release_year:
        params["first_air_date_year" if kind == "tv" else "year"] = release_year
    async with httpx.AsyncClient(timeout=5.0, follow_redirects=True) as client:
        resp = await client.get(f"https://api.themoviedb.org/3/search/{kind}", params=params)
        resp.raise_for_status()
        results = resp.json().get("results") or []

        candidates: List[Dict[str, Any]] = []
        for item in results[: min(10, max(limit, 5))]:
            name = str(item.get("name") or item.get("title") or "").strip()
            if not name:
                continue
            poster_path = item.get("poster_path")
            poster = f"https://image.tmdb.org/t/p/w500{poster_path}" if poster_path else None
            date_str = str(item.get("first_air_date") or item.get("release_date") or "")
            ym = _YEAR_RE.search(date_str)
            cand_year = int(ym.group(1)) if ym else None
            vote = item.get("vote_average")
            rating = f"{float(vote):.1f}" if vote else None
            tmdb_id = item.get("id")
            sc = _score_candidate(query, release_year, name, cand_year, bool(poster), rating)
            candidates.append({
                "clean_title": name,
                "poster_url": poster,
                "tmdb_id": str(tmdb_id) if tmdb_id else None,
                "imdb_id": None,
                "imdb_rating": rating,
                "release_year": cand_year,
                "genres": [],
                "overview": str(item.get("overview") or "").strip() or None,
                "media_type": "series" if kind == "tv" else "movie",
                "score": sc,
            })

        candidates.sort(key=lambda c: float(c.get("score") or 0.0), reverse=True)
        top = candidates[:limit]
        if top and top[0].get("tmdb_id"):
            try:
                ext = await client.get(
                    f"https://api.themoviedb.org/3/{kind}/{top[0]['tmdb_id']}/external_ids",
                    params={"api_key": tmdb_api_key},
                )
                if ext.status_code == 200:
                    top[0]["imdb_id"] = ext.json().get("imdb_id")
            except Exception:
                pass
        return top


async def _lookup_cinemeta(
    query: str,
    media_type: str,
    cinemeta_url: str,
    release_year: Optional[int] = None,
) -> Dict[str, Any]:
    candidates = await _lookup_cinemeta_candidates(query, media_type, release_year, cinemeta_url, limit=5)
    if not candidates:
        return {}
    best = candidates[0]
    floor = 55.0 if release_year else 65.0
    return best if float(best.get("score") or 0.0) >= floor else {}


async def _lookup_tmdb(
    query: str,
    media_type: str,
    release_year: Optional[int],
    tmdb_api_key: str,
) -> Dict[str, Any]:
    candidates = await _lookup_tmdb_candidates(query, media_type, release_year, tmdb_api_key, limit=5)
    if not candidates:
        return {}
    best = candidates[0]
    floor = 55.0 if release_year else 65.0
    return best if float(best.get("score") or 0.0) >= floor else {}


async def search_metadata_candidates(
    query: str,
    media_type: str = "movie",
    release_year: Optional[int] = None,
    tmdb_api_key: str = "",
    cinemeta_url: str = "https://v3-cinemeta.strem.io",
    limit: int = 8,
) -> List[Dict[str, Any]]:
    """Return scored poster & metadata candidates for manual Fix Match selection."""
    clean_q = str(query or "").strip()
    if not clean_q:
        return []
    target_type = "series" if media_type == "series" else "movie"
    if tmdb_api_key.strip():
        try:
            cands = await _lookup_tmdb_candidates(clean_q, target_type, release_year, tmdb_api_key.strip(), limit=limit)
            if cands:
                return cands
        except Exception as exc:
            logger.debug("TMDB candidate search notice for '%s': %s", clean_q, exc)
    try:
        return await _lookup_cinemeta_candidates(clean_q, target_type, release_year, cinemeta_url, limit=limit)
    except Exception as exc:
        logger.debug("Cinemeta candidate search notice for '%s': %s", clean_q, exc)
        return []


async def fetch_enriched_metadata(
    parsed: Dict[str, Any],
    tmdb_api_key: str = "",
    cinemeta_url: str = "https://v3-cinemeta.strem.io",
) -> Dict[str, Any]:
    """Fetch poster, IMDb/TMDB IDs, rating, and overview cleanly with confidence gating."""
    query = str(parsed.get("series_name") or parsed.get("clean_title") or "").strip()
    if _is_opaque_title(query):
        return {}
    media_type = str(parsed.get("media_type") or "movie")
    release_year = parsed.get("release_year")
    if tmdb_api_key.strip():
        try:
            data = await _lookup_tmdb(query, media_type, release_year, tmdb_api_key.strip())
            if data:
                return data
        except Exception as exc:
            logger.debug("TMDB lookup skipped for '%s': %s", query, exc)
    try:
        return await _lookup_cinemeta(query, media_type, cinemeta_url, release_year=release_year)
    except Exception as exc:
        logger.debug("Cinemeta lookup skipped for '%s': %s", query, exc)
        return {}


async def enrich_video_record(
    repo: Any,
    video: Dict[str, Any],
    app_settings: Any,
    *,
    force: bool = False,
    override_query: Optional[str] = None,
    override_year: Optional[int] = None,
    override_media_type: Optional[str] = None,
    explicit_candidate: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Parse messy filenames and enrich or apply explicit match metadata to a stored video."""
    parsed = parse_media_filename(video.get("title") or video.get("video_id") or "")
    if override_query and override_query.strip():
        parsed["clean_title"] = override_query.strip()
        if (override_media_type or parsed["media_type"]) == "series":
            parsed["series_name"] = override_query.strip()
    if override_year:
        parsed["release_year"] = int(override_year)
    if override_media_type in ("movie", "series"):
        parsed["media_type"] = override_media_type

    updates: Dict[str, Any] = {
        "media_type": parsed["media_type"],
        "series_name": parsed["series_name"],
        "season_number": parsed["season_number"],
        "episode_number": parsed["episode_number"],
    }
    if parsed.get("release_year") and (force or not video.get("release_year")):
        updates["release_year"] = parsed["release_year"]

    fetched = explicit_candidate or await fetch_enriched_metadata(
        parsed,
        tmdb_api_key=getattr(app_settings, "TMDB_API_KEY", ""),
        cinemeta_url=getattr(app_settings, "STREMIO_CATALOG_URL", "https://v3-cinemeta.strem.io"),
    )
    if fetched:
        if fetched.get("media_type") in ("movie", "series"):
            updates["media_type"] = fetched["media_type"]
        if fetched.get("clean_title") and (updates.get("media_type") == "series"):
            updates["series_name"] = fetched["clean_title"]
        cur_poster = str(video.get("poster_url") or "")
        is_local_frame = cur_poster.startswith("/metadata/")
        if fetched.get("poster_url") and (force or explicit_candidate is not None or not cur_poster or is_local_frame):
            updates["poster_url"] = fetched["poster_url"]
        for key in ("imdb_id", "tmdb_id", "imdb_rating", "release_year", "overview", "genres"):
            val = fetched.get(key)
            if val and (force or explicit_candidate is not None or not video.get(key)):
                updates[key] = val

    updated = await repo.update_video(video["video_id"], updates)
    return updated or {**video, **updates}


def srt_to_webvtt(raw_text: str) -> str:
    """Convert .srt subtitles into browser-ready WEBVTT text."""
    text = str(raw_text or "").replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    if text.lstrip().upper().startswith("WEBVTT"):
        return text
    converted = re.sub(r"(\d{2}:\d{2}:\d{2}),(\d{3})", r"\1.\2", text)
    return f"WEBVTT\n\n{converted.strip()}\n"


async def search_external_subtitles(
    video: Dict[str, Any],
    query: str = "",
    language: str = "eng",
    opensubtitles_api_key: str = "",
    addon_url: str = "https://opensubtitles-v3.strem.io",
    cinemeta_url: str = "https://v3-cinemeta.strem.io",
) -> List[Dict[str, Any]]:
    """Search OpenSubtitles v3 addon / REST API for 1-click subtitle loading."""
    parsed = parse_media_filename(video.get("title") or "")
    search_title = (query or parsed.get("series_name") or parsed.get("clean_title") or "").strip()
    media_type = "series" if (video.get("media_type") or parsed.get("media_type")) == "series" else "movie"
    season = video.get("season_number") or parsed.get("season_number")
    episode = video.get("episode_number") or parsed.get("episode_number")
    lang_clean = (language or "eng").strip().lower()

    results: List[Dict[str, Any]] = []

    if opensubtitles_api_key.strip() and search_title:
        try:
            params: Dict[str, Any] = {"query": search_title, "languages": lang_clean[:2] or "en"}
            if media_type == "series" and season and episode:
                params["season_number"] = int(season)
                params["episode_number"] = int(episode)
            async with httpx.AsyncClient(timeout=6.0, follow_redirects=True) as client:
                resp = await client.get(
                    "https://api.opensubtitles.com/api/v1/subtitles",
                    params=params,
                    headers={"Api-Key": opensubtitles_api_key.strip(), "User-Agent": "CloudCinema v2.1"},
                )
                if resp.status_code == 200:
                    for item in (resp.json().get("data") or [])[:12]:
                        attrs = item.get("attributes") or {}
                        files = attrs.get("files") or []
                        url = attrs.get("url") or (files[0].get("file_name") if files else None)
                        if url and str(url).startswith("https://"):
                            results.append({
                                "id": str(item.get("id") or len(results)),
                                "label": attrs.get("release") or search_title,
                                "language": attrs.get("language") or lang_clean,
                                "url": str(url),
                                "provider": "OpenSubtitles",
                            })
        except Exception as exc:
            logger.debug("OpenSubtitles REST search notice: %s", exc)

    imdb_id = (video.get("imdb_id") or "").strip()
    if not imdb_id and search_title:
        try:
            meta = await _lookup_cinemeta(search_title, media_type, cinemeta_url)
            imdb_id = str(meta.get("imdb_id") or "").strip()
        except Exception:
            imdb_id = ""

    if imdb_id:
        sub_id = (
            f"{imdb_id}:{int(season)}:{int(episode)}"
            if media_type == "series" and season and episode
            else imdb_id
        )
        try:
            addon_endpoint = f"{addon_url.rstrip('/')}/subtitles/{media_type}/{quote(sub_id, safe=':')}.json"
            async with httpx.AsyncClient(timeout=6.0, follow_redirects=True) as client:
                resp = await client.get(addon_endpoint, headers={"Accept": "application/json"})
                if resp.status_code == 200:
                    for sub in (resp.json().get("subtitles") or []):
                        sub_url = str(sub.get("url") or "").strip()
                        sub_lang = str(sub.get("lang") or "").lower()
                        if not sub_url.startswith("https://"):
                            continue
                        if lang_clean and lang_clean != "all" and sub_lang and lang_clean[:2] not in sub_lang:
                            continue
                        results.append({
                            "id": str(sub.get("id") or len(results)),
                            "label": str(sub.get("lang") or "Subtitles").upper(),
                            "language": sub_lang or lang_clean,
                            "url": sub_url,
                            "provider": "OpenSubtitles v3",
                        })
        except Exception as exc:
            logger.debug("OpenSubtitles addon search notice: %s", exc)

    return results[:15]


def validate_subtitle_url(raw_url: str) -> str:
    """Validate user-selected external subtitle URL against SSRF rules."""
    return validate_external_url(raw_url)
