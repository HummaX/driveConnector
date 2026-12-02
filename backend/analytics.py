"""In-memory playback health telemetry & bandwidth analytics for Cloud Cinema."""

from collections import deque
from datetime import datetime, timezone
import threading
from typing import Any, Deque, Dict, List, Optional


class PlaybackAnalyticsStore:
    """Thread-safe ring buffer recording startup latency, rebuffers, and playback errors."""

    def __init__(self, max_events: int = 500) -> None:
        self._events: Deque[Dict[str, Any]] = deque(maxlen=max_events)
        self._lock = threading.Lock()

    def record_event(
        self,
        *,
        username: str,
        video_id: str,
        startup_ms: Optional[float] = None,
        rebuffer_count: int = 0,
        error_message: Optional[str] = None,
        quality: str = "auto",
        platform: str = "web",
    ) -> Dict[str, Any]:
        entry: Dict[str, Any] = {
            "username": str(username or "anonymous"),
            "video_id": str(video_id or ""),
            "startup_ms": max(0, int(startup_ms)) if startup_ms is not None else None,
            "rebuffer_count": max(0, int(rebuffer_count or 0)),
            "error_message": str(error_message or "").strip()[:200] or None,
            "quality": str(quality or "auto").strip()[:24],
            "platform": "android" if str(platform).lower() == "android" else "web",
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        with self._lock:
            self._events.append(entry)
        return entry

    def summary(
        self,
        *,
        active_hls_streams: int = 0,
        transfers: Optional[Dict[str, Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        with self._lock:
            events: List[Dict[str, Any]] = list(self._events)

        startups = sorted(
            int(e["startup_ms"])
            for e in events
            if isinstance(e.get("startup_ms"), (int, float)) and e["startup_ms"] > 0
        )
        avg_startup = round(sum(startups) / len(startups)) if startups else 0
        p95_idx = int(len(startups) * 0.95) - 1 if startups else 0
        p95_startup = startups[max(0, min(len(startups) - 1, p95_idx))] if startups else 0

        total_rebuffers = sum(int(e.get("rebuffer_count") or 0) for e in events)
        total_errors = sum(1 for e in events if e.get("error_message"))

        active_dl = 0
        bandwidth_mbs = 0.0
        for t in (transfers or {}).values():
            if t.get("status") in {"DOWNLOADING", "PROCESSING", "UPLOADING"}:
                active_dl += 1
                bandwidth_mbs += float(t.get("speed_mbs") or 0.0)

        return {
            "total_plays": len(events),
            "avg_startup_ms": avg_startup,
            "p95_startup_ms": p95_startup,
            "total_rebuffers": total_rebuffers,
            "total_errors": total_errors,
            "active_hls_streams": max(0, int(active_hls_streams)),
            "active_transfers": active_dl,
            "bandwidth_mbs": round(bandwidth_mbs, 2),
            "recent_events": list(reversed(events[-20:])),
        }

    def clear(self) -> None:
        with self._lock:
            self._events.clear()


playback_analytics = PlaybackAnalyticsStore()
