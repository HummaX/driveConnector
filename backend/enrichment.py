"""Filename parsing and optional TMDB metadata & artwork enrichment."""

import logging
import re
from typing import Any, Dict, List, Optional

import httpx

logger = logging.getLogger("driveconnector.enrichment")

TMDB_GENRE_MAP: Dict[int, str] = {
    28: "Action",
    12: "Adventure",
    16: "Animation",
    35: "Comedy",
    80: "Crime",
    99: "Documentary",
    18: "Drama",
    10751: "Family",
    14: "Fantasy",
    36: "History",
    27: "Horror",
    10402: "Music",
    9648: "Mystery",
    10749: "Romance",
    878: "Sci-Fi",
    10770: "TV Movie",
    53: "Thriller",
    10752: "War",
    37: "Western",
    10759: "Action & Adventure",
    10762: "Kids",
    10763: "News",
    10764: "Reality",
    10765: "Sci-Fi & Fantasy",
    10766: "Soap",
    10767: "Talk",
    10768: "War & Politics",
}

_RELEASE_TOKENS = re.compile(
    r"\b(2160p|1080p|720p|480p|4k|uhd|hdr10?|dv|bluray|bdrip|brrip|web-?dl|webrip|hdtv|"
    r"remux|x264|x265|h\.?264|h\.?265|hevc|av1|aac|ac3|eac3|dts(?:-?hd)?|truehd|atmos|"
    r"10bit|8bit|proper|repack|extended|unrated|directors?\.?cut|multi|dual)\b",
    re.IGNORECASE,
)
_TV_PATTERN = re.compile(r"\bS(\d{1,2})E(\d{1,2})\b|\b(\d{1,2})x(\d{1,2})\b", re.IGNORECASE)
_YEAR_PATTERN = re.compile(r"\b(19\d{2}|20\d{2})\b")


def parse_media_filename(filename: str) -> Dict[str, Any]:
    """Extract clean title, release year, and TV season/episode from a filename."""
    stem = re.sub(r"\.[a-zA-Z0-9]{2,5}$", "", str(filename or "").strip())
    normalized = re.sub(r"[._]+", " ", stem)

    season: Optional[int] = None
    episode: Optional[int] = None
    tv_match = _TV_PATTERN.search(normalized)
    if tv_match:
        season = int(tv_match.group(1) or tv_match.group(3))
        episode = int(tv_match.group(2) or tv_match.group(4))
        normalized = normalized[: tv_match.start()]

    release_year: Optional[int] = None
    year_match = _YEAR_PATTERN.search(normalized)
    if year_match:
        release_year = int(year_match.group(1))
        normalized = normalized[: year_match.start()]

    tok_match = _RELEASE_TOKENS.search(normalized)
    if tok_match:
        normalized = normalized[: tok_match.start()]

    clean_title = re.sub(r"[\[\]()\-]+", " ", normalized)
    clean_title = re.sub(r"\s{2,}", " ", clean_title).strip(" -")
    if not clean_title:
        clean_title = stem or "Untitled"

    return {
        "clean_title": clean_title,
        "release_year": release_year,
        "season": season,
        "episode": episode,
        "media_type": "tv" if season is not None else "movie",
    }


async def enrich_video_metadata(
    video: Dict[str, Any], api_key: Optional[str] = None
) -> Dict[str, Any]:
    """Parse filename metadata and optionally fetch TMDB artwork/synopsis."""
    parsed = parse_media_filename(video.get("title", ""))
    result: Dict[str, Any] = {
        "media_type": parsed["media_type"],
        "release_year": parsed["release_year"],
        "season": parsed["season"],
        "episode": parsed["episode"],
    }

    clean_key = (api_key or "").strip()
    if not clean_key:
        return result

    media_type = parsed["media_type"]
    search_url = f"https://api.themoviedb.org/3/search/{media_type}"
    params: Dict[str, Any] = {
        "api_key": clean_key,
        "query": parsed["clean_title"],
        "include_adult": "false",
    }
    if parsed["release_year"] and media_type == "movie":
        params["year"] = str(parsed["release_year"])

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(search_url, params=params)
            if resp.status_code != 200:
                logger.warning("TMDB search HTTP %s for %s", resp.status_code, parsed["clean_title"])
                return result
            hits = resp.json().get("results") or []
            if not hits:
                return result
            top = hits[0]

            date_str = top.get("release_date") or top.get("first_air_date") or ""
            year_val = parsed["release_year"]
            if len(date_str) >= 4 and date_str[:4].isdigit():
                year_val = int(date_str[:4])

            genres: List[str] = [
                TMDB_GENRE_MAP[gid]
                for gid in (top.get("genre_ids") or [])
                if gid in TMDB_GENRE_MAP
            ]
            vote = top.get("vote_average")

            result.update({
                "tmdb_id": top.get("id"),
                "release_year": year_val,
                "overview": top.get("overview") or None,
                "rating": round(float(vote), 1) if vote is not None else None,
                "genres": genres,
            })
            if top.get("poster_path"):
                result["poster_url"] = f"https://image.tmdb.org/t/p/w500{top['poster_path']}"
            if top.get("backdrop_path"):
                result["backdrop_url"] = f"https://image.tmdb.org/t/p/w1280{top['backdrop_path']}"
    except Exception as exc:
        logger.warning("TMDB enrichment skipped for '%s': %s", parsed["clean_title"], exc)

    return result
