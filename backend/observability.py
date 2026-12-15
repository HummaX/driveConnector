"""Structured JSON logging, Prometheus text metrics, and optional Sentry wiring."""

from collections import defaultdict
from datetime import datetime, timezone
import json
import logging
import os
import threading
from typing import Any, Dict, List, Optional


class JsonLogFormatter(logging.Formatter):
    """Render log records as single-line structured JSON objects."""

    def format(self, record: logging.LogRecord) -> str:
        payload: Dict[str, Any] = {
            "timestamp": datetime.fromtimestamp(record.created, tz=timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        for key in (
            "request_id",
            "method",
            "path",
            "status_code",
            "duration_ms",
            "username",
            "client_ip",
            "event",
        ):
            val = getattr(record, key, None)
            if val is not None:
                payload[key] = val
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str, separators=(",", ":"))


def configure_logging(log_level: str = "INFO", log_format: str = "text") -> None:
    """Configure root logger for either concise text or structured JSON output."""
    root = logging.getLogger()
    level = getattr(logging, (log_level or "INFO").upper(), logging.INFO)
    root.setLevel(level)

    fmt_mode = (log_format or os.getenv("LOG_FORMAT") or "text").strip().lower()
    if not root.handlers:
        handler = logging.StreamHandler()
        root.addHandler(handler)

    for handler in root.handlers:
        if fmt_mode == "json":
            handler.setFormatter(JsonLogFormatter())
        else:
            handler.setFormatter(
                logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s")
            )


def init_sentry_if_configured(dsn: str = "", environment: str = "production") -> bool:
    """Optionally initialize Sentry SDK when a DSN is configured and package is available."""
    clean_dsn = (dsn or "").strip()
    if not clean_dsn:
        return False
    try:
        import sentry_sdk  # type: ignore

        sentry_sdk.init(dsn=clean_dsn, environment=environment, traces_sample_rate=0.1)
        return True
    except Exception:
        return False


class MetricsRegistry:
    """Thread-safe in-process Prometheus metrics collector (zero external dependencies)."""

    LATENCY_BUCKETS: List[float] = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0]

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._http_requests: Dict[tuple, int] = defaultdict(int)
        self._latency_buckets: Dict[float, int] = {b: 0 for b in self.LATENCY_BUCKETS}
        self._latency_inf: int = 0
        self._latency_sum: float = 0.0
        self._latency_count: int = 0
        self._drive_rate_limits: int = 0
        self._active_transfers: int = 0
        self._active_hls_sessions: int = 0

    @staticmethod
    def _normalize_path(path: str) -> str:
        raw_path = path or "/"
        # Collapse secret vault slug paths so the vault slug is never exposed on /api/metrics
        if raw_path == "/v" or raw_path.startswith("/v/"):
            return "/v/:slug"
        # Collapse dynamic UUID/hex/account/discover segments so label cardinality stays bounded
        parts = []
        for seg in raw_path.split("/"):
            if not seg:
                parts.append(seg)
            elif seg.startswith(("discover-", "acct_")) or (len(seg) > 36):
                parts.append(":id")
            elif len(seg) >= 16 and all(c in "0123456789abcdefABCDEF-_" for c in seg):
                parts.append(":id")
            else:
                parts.append(seg)
        normalized = "/".join(parts) or "/"
        return normalized

    def record_http_request(self, method: str, path: str, status_code: int, duration_seconds: float) -> None:
        clean_path = self._normalize_path(path)
        dur = max(0.0, float(duration_seconds or 0.0))
        key = (method.upper(), clean_path, str(status_code))
        with self._lock:
            if key not in self._http_requests and len(self._http_requests) >= 500:
                key = (method.upper(), "/:other", str(status_code))
            self._http_requests[key] += 1
            self._latency_count += 1
            self._latency_sum += dur
            self._latency_inf += 1
            for bucket in self.LATENCY_BUCKETS:
                if dur <= bucket:
                    self._latency_buckets[bucket] += 1

    def inc_drive_rate_limit(self) -> None:
        with self._lock:
            self._drive_rate_limits += 1

    def set_gauges(self, active_transfers: Optional[int] = None, active_hls: Optional[int] = None) -> None:
        with self._lock:
            if active_transfers is not None:
                self._active_transfers = max(0, int(active_transfers))
            if active_hls is not None:
                self._active_hls_sessions = max(0, int(active_hls))

    def render_prometheus(self) -> str:
        lines: List[str] = [
            "# HELP http_requests_total Total HTTP requests handled.",
            "# TYPE http_requests_total counter",
        ]
        with self._lock:
            for (method, path, code), count in sorted(self._http_requests.items()):
                safe_path = (
                    path.replace("\\", "\\\\")
                    .replace('"', '\\"')
                    .replace("\n", "\\n")
                    .replace("\r", "")
                )
                lines.append(
                    f'http_requests_total{{method="{method}",path="{safe_path}",status="{code}"}} {count}'
                )

            lines.extend([
                "# HELP http_request_duration_seconds HTTP request latency histogram.",
                "# TYPE http_request_duration_seconds histogram",
            ])
            for bucket in self.LATENCY_BUCKETS:
                lines.append(f'http_request_duration_seconds_bucket{{le="{bucket}"}} {self._latency_buckets[bucket]}')
            lines.append(f'http_request_duration_seconds_bucket{{le="+Inf"}} {self._latency_inf}')
            lines.append(f"http_request_duration_seconds_sum {self._latency_sum:.6f}")
            lines.append(f"http_request_duration_seconds_count {self._latency_count}")

            lines.extend([
                "# HELP drive_rate_limit_events_total Total upstream Google Drive rate-limit events.",
                "# TYPE drive_rate_limit_events_total counter",
                f"drive_rate_limit_events_total {self._drive_rate_limits}",
                "# HELP active_transfers_gauge Current number of in-flight transfers.",
                "# TYPE active_transfers_gauge gauge",
                f"active_transfers_gauge {self._active_transfers}",
                "# HELP active_hls_sessions_gauge Current number of active HLS transcoding sessions.",
                "# TYPE active_hls_sessions_gauge gauge",
                f"active_hls_sessions_gauge {self._active_hls_sessions}",
            ])

        return "\n".join(lines) + "\n"


metrics_registry = MetricsRegistry()
