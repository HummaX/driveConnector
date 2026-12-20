"""VPN tunnel interface and torrent traffic accounting persisted to MongoDB."""

import asyncio
from datetime import datetime, timezone
import json
from pathlib import Path
import time
from typing import Any, Dict, Optional

from fastapi import Request

try:
    from backend.torrent_client import get_torrent_transfer_stats
except ImportError:
    from torrent_client import get_torrent_transfer_stats

from .helpers import _dep


class VPNTrafficTracker:
    """Track lifetime and session VPN traffic bytes, persisted in MongoDB across restarts."""

    SETTING_KEY = "vpn_traffic_totals"

    def __init__(self):
        self._lock = asyncio.Lock()
        self._hydrated = False
        self._total_rx = 0
        self._total_tx = 0
        self._last_raw_rx = 0
        self._last_raw_tx = 0
        self._interface = ""
        self._since: Optional[str] = None
        self._last_sample_mono = 0.0
        self._last_rx_rate = 0
        self._last_tx_rate = 0
        self._last_persist_mono = 0.0

    async def _hydrate(self, repo: Any) -> None:
        if self._hydrated or repo is None:
            return
        try:
            stored = await repo.get_setting(self.SETTING_KEY)
            if isinstance(stored, dict):
                self._total_rx = max(0, int(stored.get("total_rx_bytes") or 0))
                self._total_tx = max(0, int(stored.get("total_tx_bytes") or 0))
                self._last_raw_rx = max(0, int(stored.get("last_raw_rx") or 0))
                self._last_raw_tx = max(0, int(stored.get("last_raw_tx") or 0))
                self._interface = str(stored.get("interface") or "").strip()
                self._since = str(stored.get("since") or "").strip() or None
        except Exception:
            pass
        if not self._since:
            self._since = datetime.now(timezone.utc).isoformat()
        self._hydrated = True

    async def _persist(self, repo: Any, *, force: bool = False, delta_bytes: int = 0) -> None:
        if repo is None:
            return
        now = time.monotonic()
        if (
            not force
            and self._last_persist_mono > 0
            and (now - self._last_persist_mono) < 30.0
            and delta_bytes < 5 * 1024 * 1024
        ):
            return
        try:
            await repo.save_setting(
                self.SETTING_KEY,
                {
                    "total_rx_bytes": self._total_rx,
                    "total_tx_bytes": self._total_tx,
                    "last_raw_rx": self._last_raw_rx,
                    "last_raw_tx": self._last_raw_tx,
                    "interface": self._interface,
                    "since": self._since or datetime.now(timezone.utc).isoformat(),
                },
            )
            self._last_persist_mono = now
        except Exception:
            pass

    @staticmethod
    def _read_traffic_file(path: Path) -> Optional[Dict[str, Any]]:
        if not path.is_file():
            return None
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, dict) else None
        except Exception:
            return None

    async def get_traffic(
        self,
        repo: Any,
        app_settings: Any,
        torrent_url: str = "",
    ) -> Dict[str, Any]:
        async with self._lock:
            await self._hydrate(repo)
            traffic_path = app_settings.wireguard_dir.parent / "vpn_traffic.json"
            sample = await asyncio.to_thread(self._read_traffic_file, traffic_path)
            now_epoch = time.time()
            now_mono = time.monotonic()

            if sample is not None:
                updated_at = float(sample.get("updated_at") or 0.0)
                if updated_at <= 0 or abs(now_epoch - updated_at) <= 120.0:
                    raw_rx = max(0, int(sample.get("rx_bytes") or 0))
                    raw_tx = max(0, int(sample.get("tx_bytes") or 0))
                    iface = str(sample.get("interface") or "").strip() or self._interface or "tun0"
                    self._interface = iface

                    delta_rx = (raw_rx - self._last_raw_rx) if raw_rx >= self._last_raw_rx else raw_rx
                    delta_tx = (raw_tx - self._last_raw_tx) if raw_tx >= self._last_raw_tx else raw_tx
                    if delta_rx > 0:
                        self._total_rx += delta_rx
                    if delta_tx > 0:
                        self._total_tx += delta_tx
                    self._last_raw_rx = raw_rx
                    self._last_raw_tx = raw_tx

                    if self._last_sample_mono > 0:
                        dt = now_mono - self._last_sample_mono
                        if dt >= 0.5:
                            self._last_rx_rate = max(0, int(delta_rx / dt))
                            self._last_tx_rate = max(0, int(delta_tx / dt))
                    self._last_sample_mono = now_mono

                    await self._persist(
                        repo,
                        force=(self._last_persist_mono == 0.0),
                        delta_bytes=delta_rx + delta_tx,
                    )
                    return {
                        "source": "vpn_interface",
                        "interface": iface,
                        "rx_bytes": self._total_rx,
                        "tx_bytes": self._total_tx,
                        "total_bytes": self._total_rx + self._total_tx,
                        "session_rx_bytes": raw_rx,
                        "session_tx_bytes": raw_tx,
                        "session_total_bytes": raw_rx + raw_tx,
                        "rx_rate_bps": self._last_rx_rate,
                        "tx_rate_bps": self._last_tx_rate,
                        "since": self._since,
                    }

            stats_fn = _dep("get_torrent_transfer_stats", get_torrent_transfer_stats)
            t_stats = await stats_fn(torrent_url) if torrent_url else None
            if t_stats is not None:
                rx = max(self._total_rx, int(t_stats.get("alltime_dl") or 0))
                tx = max(self._total_tx, int(t_stats.get("alltime_ul") or 0))
                sess_rx = int(t_stats.get("dl_info_data") or 0)
                sess_tx = int(t_stats.get("up_info_data") or 0)
                return {
                    "source": "torrent_engine",
                    "interface": self._interface or "torrent",
                    "rx_bytes": rx,
                    "tx_bytes": tx,
                    "total_bytes": rx + tx,
                    "session_rx_bytes": sess_rx,
                    "session_tx_bytes": sess_tx,
                    "session_total_bytes": sess_rx + sess_tx,
                    "rx_rate_bps": int(t_stats.get("dl_info_speed") or 0),
                    "tx_rate_bps": int(t_stats.get("up_info_speed") or 0),
                    "since": self._since,
                }

            return {
                "source": "stored" if (self._total_rx + self._total_tx) > 0 else "unavailable",
                "interface": self._interface or "",
                "rx_bytes": self._total_rx,
                "tx_bytes": self._total_tx,
                "total_bytes": self._total_rx + self._total_tx,
                "session_rx_bytes": 0,
                "session_tx_bytes": 0,
                "session_total_bytes": 0,
                "rx_rate_bps": 0,
                "tx_rate_bps": 0,
                "since": self._since,
            }


def _get_vpn_traffic_tracker(request: Request) -> VPNTrafficTracker:
    tracker = getattr(request.app.state, "vpn_traffic_tracker", None)
    if tracker is None:
        tracker_cls = _dep("VPNTrafficTracker", VPNTrafficTracker)
        tracker = tracker_cls()
        request.app.state.vpn_traffic_tracker = tracker
    return tracker
