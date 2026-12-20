"""Stream-engine speed tuning, BitTorrent DHT/tracker bootstrap, and stats parser."""

import logging
import time
from typing import Any, Dict, List, Optional

import httpx

from .schemas import DEFAULT_PUBLIC_TRACKERS, ENGINE_ULTRA_FAST_SETTINGS

logger = logging.getLogger(__name__)
_STREAM_ENGINE_TUNED_AT: Dict[str, float] = {}


def parse_stream_engine_stats(stats: Dict[str, Any]) -> Dict[str, Any]:
    """Normalize stream engine stats.json payload into Active Transfers telemetry."""
    downloaded = int(stats.get("downloaded") or stats.get("streamDownloaded") or 0)
    total = int(stats.get("streamLen") or stats.get("length") or stats.get("totalBytes") or 0)
    speed_bps = float(stats.get("downloadSpeed") or 0.0)
    speed_mbs = round(speed_bps / (1024 * 1024), 2) if speed_bps > 0 else 0.0
    eta_sec = int((total - downloaded) / speed_bps) if speed_bps > 0 and total > downloaded else 0

    raw_pct = stats.get("streamProgress")
    if raw_pct is None:
        raw_pct = stats.get("progress")
    if raw_pct is not None:
        try:
            pct = float(raw_pct)
            if 0.0 < pct <= 1.0 and total > 0 and (downloaded / total) > 0.02:
                pct *= 100.0
        except (TypeError, ValueError):
            pct = (downloaded / total) * 100.0 if total > 0 else 0.0
    else:
        pct = (downloaded / total) * 100.0 if total > 0 else 0.0
    pct = round(max(0.0, min(100.0, pct)), 1)

    peers_val = stats.get("peers")
    if isinstance(peers_val, (list, dict)):
        peers = len(peers_val)
    elif peers_val is not None:
        peers = int(peers_val)
    else:
        peers = int(stats.get("unchoked") or stats.get("swarmConnections") or stats.get("seeders") or 0)

    return {
        "downloaded_bytes": max(0, downloaded),
        "total_bytes": max(0, total),
        "speed_bytes_sec": int(max(0.0, speed_bps)),
        "speed_mbs": speed_mbs,
        "eta_seconds": max(0, eta_sec),
        "percentage": pct,
        "peers": max(0, peers),
    }


async def _apply_stream_engine_speed_profile(client: Any, engine_base: str) -> None:
    """Apply high-throughput BitTorrent peer/speed settings on the stream engine."""
    if not hasattr(client, "post"):
        return
    clean_base = engine_base.rstrip("/")
    now = time.monotonic()
    last = _STREAM_ENGINE_TUNED_AT.get(clean_base, 0.0)
    if last and (now - last) < 300.0:
        return
    try:
        resp = await client.post(f"{clean_base}/settings", json=ENGINE_ULTRA_FAST_SETTINGS)
        if getattr(resp, "status_code", 200) < 500:
            _STREAM_ENGINE_TUNED_AT[clean_base] = now
    except Exception:
        pass


async def _bootstrap_stream_engine(
    client: Any,
    engine_base: str,
    infohash: str,
    extra_sources: Optional[List[str]] = None,
) -> None:
    """Apply Ultra-Fast engine settings and initialize the torrent engine with DHT and trackers."""
    if not hasattr(client, "post"):
        return

    await _apply_stream_engine_speed_profile(client, engine_base)

    announce: List[str] = []
    sources: List[str] = [f"dht:{infohash}"]
    for raw in [*(extra_sources or []), *DEFAULT_PUBLIC_TRACKERS]:
        s = str(raw or "").strip()
        if not s:
            continue
        if s.startswith("dht:") and s not in sources:
            sources.append(s)
            continue
        tr = s[8:].strip() if s.startswith("tracker:") else s
        if tr and tr.startswith(("udp://", "http://", "https://", "wss://")):
            if tr not in announce:
                announce.append(tr)
            tagged = f"tracker:{tr}"
            if tagged not in sources:
                sources.append(tagged)

    payload = {
        "torrent": {"infoHash": infohash, "announce": announce},
        "peerSearch": {"min": 80, "max": 400, "sources": sources},
    }
    try:
        resp = await client.post(f"{engine_base.rstrip('/')}/{infohash}/create", json=payload)
        if getattr(resp, "status_code", 200) not in (200, 201, 204, 404, 405):
            logger.debug("Stream engine /create returned HTTP %s", getattr(resp, "status_code", "?"))
    except (httpx.ConnectError, httpx.ConnectTimeout, OSError) as exc:
        raise RuntimeError(f"Cannot reach download stream engine at {engine_base}: {exc}") from exc
    except Exception:
        pass
