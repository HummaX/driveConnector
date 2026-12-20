"""Weekly auto-updating ad/tracker domain feed stored in MongoDB for mobile native Ad Shield."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
import hashlib
import logging
import re
from typing import Any, Dict, List, Optional, Set, Tuple

import httpx

logger = logging.getLogger("driveconnector")

FEED_SETTING_KEY = "adblock_remote_feed"
FEED_REFRESH_INTERVAL = timedelta(days=7)
FAILURE_COOLDOWN = timedelta(minutes=15)
MAX_REMOTE_DOMAINS = 25000

ADBLOCK_FEED_SOURCES: List[Tuple[str, str]] = [
    (
        "peter-lowe",
        "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=nohtml&showintro=0&mimetype=plaintext",
    ),
    (
        "hagezi-light",
        "https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists@latest/domains/light.txt",
    ),
    (
        "oisd-small",
        "https://small.oisd.nl/domainswild2",
    ),
]

_SAFE_ALLOWLIST: Set[str] = {
    "localhost",
    "driveconnector.site",
    "redgifs.com",
    "api.redgifs.com",
    "media.redgifs.com",
    "thumbs2.redgifs.com",
    "thumbs3.redgifs.com",
    "thumbs4.redgifs.com",
    "youtube.com",
    "youtu.be",
    "googlevideo.com",
    "ytimg.com",
    "google.com",
    "googleapis.com",
    "duckduckgo.com",
    "github.com",
    "githubusercontent.com",
    "cloudflare.com",
    "jsdelivr.net",
}

_DOMAIN_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$")
_refresh_lock = asyncio.Lock()
_refresh_task: Optional[asyncio.Task[Any]] = None
_last_failed_at: Optional[datetime] = None


def parse_adblock_domains_text(raw_text: str, limit: int = MAX_REMOTE_DOMAINS) -> List[str]:
    """Parse plain-domain, wildcard (`*.host`), adblock (`||host^`), or hosts-file lines."""
    out: List[str] = []
    seen: Set[str] = set()
    for raw_line in (raw_text or "").splitlines():
        line = raw_line.strip()
        if not line or line.startswith(("#", "!", "//", ";")):
            continue
        if "#" in line:
            line = line.split("#", 1)[0].strip()
        parts = line.split()
        if not parts:
            continue
        candidate = parts[1] if len(parts) >= 2 and parts[0] in ("0.0.0.0", "127.0.0.1", "::", "::1") else parts[0]
        candidate = candidate.lower().strip()
        if candidate.startswith("||"):
            candidate = candidate[2:]
        if candidate.startswith("*."):
            candidate = candidate[2:]
        candidate = candidate.split("^", 1)[0].split("/", 1)[0].split(":", 1)[0].strip(".")
        if candidate.startswith("www."):
            candidate = candidate[4:]
        if not candidate or len(candidate) > 120 or candidate in seen:
            continue
        if candidate in _SAFE_ALLOWLIST or any(candidate.endswith("." + s) for s in _SAFE_ALLOWLIST):
            continue
        if not _DOMAIN_RE.match(candidate):
            continue
        seen.add(candidate)
        out.append(candidate)
        if len(out) >= limit:
            break
    return out


def compute_feed_version(domains: List[str]) -> str:
    """Short deterministic hash of sorted domains for fast client delta checks."""
    h = hashlib.sha256()
    for d in domains:
        h.update(d.encode("ascii", errors="ignore"))
        h.update(b"\n")
    return h.hexdigest()[:16]


def _is_feed_stale(doc: Optional[Dict[str, Any]]) -> bool:
    if not doc or not isinstance(doc.get("domains"), list) or len(doc["domains"]) == 0:
        return True
    raw_ts = doc.get("refreshed_at")
    if not raw_ts:
        return True
    try:
        dt = datetime.fromisoformat(str(raw_ts).replace("Z", "+00:00")).replace(tzinfo=None)
        return datetime.utcnow() - dt >= FEED_REFRESH_INTERVAL
    except Exception:
        return True


def _in_failure_cooldown() -> bool:
    return _last_failed_at is not None and (datetime.utcnow() - _last_failed_at) < FAILURE_COOLDOWN


async def fetch_remote_adblock_domains(timeout_sec: float = 12.0) -> Tuple[List[str], List[str]]:
    """Download and proportionally merge fresh ad/tracker domains off the event loop."""
    merged: List[str] = []
    seen: Set[str] = set()
    sources_ok: List[str] = []
    headers = {"User-Agent": "Lumio-AdblockFeed/1.0"}
    per_source_cap = max(5000, MAX_REMOTE_DOMAINS // max(1, len(ADBLOCK_FEED_SOURCES)) + 2000)

    async with httpx.AsyncClient(timeout=timeout_sec, follow_redirects=True, headers=headers) as client:
        for name, url in ADBLOCK_FEED_SOURCES:
            try:
                resp = await client.get(url)
                if resp.status_code != 200 or not resp.text:
                    continue
                parsed = await asyncio.to_thread(parse_adblock_domains_text, resp.text, per_source_cap)
                if parsed:
                    sources_ok.append(name)
                    for dom in parsed:
                        if dom not in seen:
                            seen.add(dom)
                            merged.append(dom)
                            if len(merged) >= MAX_REMOTE_DOMAINS:
                                break
            except Exception as exc:
                logger.info("Adblock feed source %s skipped: %s", name, exc)
            if len(merged) >= MAX_REMOTE_DOMAINS:
                break

    merged.sort()
    return merged, sources_ok


async def refresh_adblock_feed(repo: Any, force: bool = False) -> Dict[str, Any]:
    """Single-flight refresh with double-checked staleness and failure cooldown."""
    global _last_failed_at
    async with _refresh_lock:
        existing = await repo.get_setting(FEED_SETTING_KEY)
        if not force and existing and not _is_feed_stale(existing):
            return existing
        if not force and _in_failure_cooldown():
            return existing or {
                "version": "",
                "refreshed_at": datetime.utcnow().isoformat() + "Z",
                "sources": [],
                "count": 0,
                "domains": [],
            }
        domains, sources_ok = await fetch_remote_adblock_domains()
        if not domains:
            _last_failed_at = datetime.utcnow()
            if existing and isinstance(existing.get("domains"), list):
                return existing
            return {
                "version": "",
                "refreshed_at": datetime.utcnow().isoformat() + "Z",
                "sources": [],
                "count": 0,
                "domains": [],
            }
        _last_failed_at = None
        doc = {
            "version": compute_feed_version(domains),
            "refreshed_at": datetime.utcnow().isoformat() + "Z",
            "sources": sources_ok,
            "count": len(domains),
            "domains": domains,
        }
        await repo.save_setting(FEED_SETTING_KEY, doc)
        logger.info("Refreshed remote adblock feed: %d domains from %s", len(domains), ",".join(sources_ok))
        return doc


def _schedule_bg_refresh(repo: Any) -> None:
    global _refresh_task
    if _refresh_task is not None and not _refresh_task.done():
        return
    if _in_failure_cooldown():
        return

    async def _runner() -> None:
        try:
            await refresh_adblock_feed(repo, force=False)
        except Exception as exc:
            logger.warning("Background adblock feed refresh error: %s", exc)

    task = asyncio.create_task(_runner())
    _refresh_task = task

    def _on_done(_t: asyncio.Task[Any]) -> None:
        global _refresh_task
        if _refresh_task is _t:
            _refresh_task = None

    task.add_done_callback(_on_done)


async def get_adblock_feed(repo: Any, since_version: str = "", force: bool = False) -> Dict[str, Any]:
    """Return cached MongoDB feed; trigger weekly single-flight refresh if stale or forced."""
    doc = await repo.get_setting(FEED_SETTING_KEY)
    if force:
        doc = await refresh_adblock_feed(repo, force=True)
    elif _is_feed_stale(doc):
        if doc:
            _schedule_bg_refresh(repo)
        else:
            doc = await refresh_adblock_feed(repo, force=False)

    domains = doc.get("domains") if isinstance(doc, dict) and isinstance(doc.get("domains"), list) else []
    version = str((doc or {}).get("version") or "")
    refreshed_at = str((doc or {}).get("refreshed_at") or "")
    sources = list((doc or {}).get("sources") or [])

    if since_version and version and since_version == version:
        return {
            "up_to_date": True,
            "version": version,
            "refreshed_at": refreshed_at,
            "sources": sources,
            "count": len(domains),
            "domains": [],
        }

    return {
        "up_to_date": False,
        "version": version,
        "refreshed_at": refreshed_at,
        "sources": sources,
        "count": len(domains),
        "domains": domains,
    }
