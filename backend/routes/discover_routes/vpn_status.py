"""Gluetun VPN connection tracker and `/api/vpn/status` endpoint."""

import asyncio
from datetime import datetime, timezone
import os
import time
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Query, Request
import httpx

try:
    from backend.auth import get_current_user
    from backend.database import get_repository
    from backend.torrent_client import effective_torrent_client_url, is_torrent_client_available
except ImportError:
    from auth import get_current_user
    from database import get_repository
    from torrent_client import effective_torrent_client_url, is_torrent_client_available

from .helpers import _dep, _get_settings
from .vpn_geo import (
    _infer_country_code_from_profile,
    _load_wg_meta,
    _lookup_endpoint_geo,
    infer_vpn_name,
    resolve_country_info,
)
from .vpn_traffic import _get_vpn_traffic_tracker

router = APIRouter()


class VPNStatusTracker:
    """Poll Gluetun HTTP control server and track live VPN uptime, location, and egress IP."""

    def __init__(self, cache_ttl_seconds: float = 3.0):
        self.cache_ttl_seconds = cache_ttl_seconds
        self._lock = asyncio.Lock()
        self._connected_since_mono: Optional[float] = None
        self._connected_since_iso: Optional[str] = None
        self._last_ip: Optional[str] = None
        self._last_checked_mono: float = 0.0
        self._last_payload: Optional[Dict[str, Any]] = None

    def _reset_uptime(self) -> None:
        self._connected_since_mono = None
        self._connected_since_iso = None
        self._last_ip = None

    def _build_snapshot(self, base: Dict[str, Any], wg_meta: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        payload = dict(base)
        if wg_meta:
            provider_env = (os.getenv("VPN_SERVICE_PROVIDER") or "").strip()
            env_fallback = provider_env if provider_env and provider_env.lower() != "custom" else None
            resolved_vpn_name = infer_vpn_name(
                filename=wg_meta.get("source_filename") or wg_meta.get("vpn_name"),
                endpoint=wg_meta.get("original_endpoint") or wg_meta.get("resolved_endpoint"),
                organization=payload.get("organization"),
                fallback=wg_meta.get("vpn_name") or env_fallback or ("WireGuard" if payload.get("connected") else None),
            )
            if payload.get("connected") or wg_meta.get("vpn_name"):
                payload["vpn_name"] = resolved_vpn_name
        if payload.get("connected") and self._connected_since_mono is not None:
            payload["connected_seconds"] = int(max(0.0, time.monotonic() - self._connected_since_mono))
            payload["connected_since"] = self._connected_since_iso
        else:
            payload["connected_seconds"] = 0
            payload["connected_since"] = None
        return payload

    async def get_status(
        self,
        control_url: str,
        api_key: str = "",
        force: bool = False,
        wg_meta: Optional[Dict[str, Any]] = None,
        wg_configured: Optional[bool] = None,
    ) -> Dict[str, Any]:
        is_configured = wg_configured if wg_configured is not None else bool(wg_meta)
        now = time.monotonic()
        if (
            not force
            and self._last_payload is not None
            and (now - self._last_checked_mono) < self.cache_ttl_seconds
        ):
            return self._build_snapshot(self._last_payload, wg_meta=wg_meta)

        async with self._lock:
            now = time.monotonic()
            if (
                not force
                and self._last_payload is not None
                and (now - self._last_checked_mono) < self.cache_ttl_seconds
            ):
                return self._build_snapshot(self._last_payload, wg_meta=wg_meta)

            provider_env = (os.getenv("VPN_SERVICE_PROVIDER") or "").strip()
            env_fallback = provider_env if provider_env and provider_env.lower() != "custom" else None

            base_url = (control_url or "").strip().rstrip("/")
            if not base_url:
                self._reset_uptime()
                self._last_payload = {
                    "connected": False,
                    "status": "disconnected",
                    "ip": None,
                    "vpn_name": infer_vpn_name(
                        filename=(wg_meta or {}).get("source_filename"),
                        endpoint=(wg_meta or {}).get("original_endpoint"),
                        fallback=(wg_meta or {}).get("vpn_name") or env_fallback,
                    ),
                    "country": None,
                    "country_code": None,
                    "country_flag": None,
                    "city": None,
                    "region": None,
                    "organization": None,
                    "error": "GLUETUN_CONTROL_URL not configured",
                }
                self._last_checked_mono = time.monotonic()
                return self._build_snapshot(self._last_payload, wg_meta=wg_meta)

            headers: Dict[str, str] = {"Accept": "application/json"}
            if api_key:
                headers["X-API-Key"] = api_key

            status_str = "disconnected"
            connected = False
            ip_data: Dict[str, Any] = {}
            err_msg: Optional[str] = None
            httpx_mod = _dep("httpx", httpx)

            try:
                async with httpx_mod.AsyncClient(timeout=3.0, follow_redirects=True) as client:
                    vpn_resp = await client.get(f"{base_url}/v1/vpn/status", headers=headers)
                    if vpn_resp.status_code == 404:
                        vpn_resp = await client.get(f"{base_url}/v1/openvpn/status", headers=headers)
                    if vpn_resp.status_code == 200:
                        vpn_json = vpn_resp.json()
                        raw_state = str(vpn_json.get("status") or "").strip().lower()
                        status_str = raw_state or "stopped"
                        connected = raw_state == "running"
                    else:
                        err_msg = f"Gluetun HTTP {vpn_resp.status_code}"

                    if connected:
                        try:
                            ip_resp = await client.get(f"{base_url}/v1/publicip/ip", headers=headers)
                            if ip_resp.status_code == 200:
                                ip_data = ip_resp.json() or {}
                        except Exception:
                            ip_data = {}

                        if not (
                            ip_data.get("country")
                            or ip_data.get("country_code")
                            or ip_data.get("countryCode")
                        ) and wg_meta:
                            ep_geo = await _lookup_endpoint_geo(
                                client,
                                wg_meta.get("resolved_endpoint") or wg_meta.get("original_endpoint"),
                            )
                            for geo_key in ("country", "country_code", "city", "region", "organization"):
                                if not ip_data.get(geo_key) and ep_geo.get(geo_key):
                                    ip_data[geo_key] = ep_geo[geo_key]
            except Exception as exc:
                raw_err = str(exc) or "Gluetun control server unreachable"
                lower_err = raw_err.lower()
                if any(
                    tok in lower_err
                    for tok in (
                        "name resolution",
                        "name or service not known",
                        "nodename nor servname",
                        "gaierror",
                        "errno -3",
                        "errno -2",
                    )
                ):
                    err_msg = (
                        "Gluetun container is stopped/restarting — run: docker compose restart gluetun"
                        if is_configured
                        else "Upload a WireGuard .conf file, then run: docker compose restart gluetun"
                    )
                else:
                    err_msg = raw_err

            ip_addr = str(ip_data.get("public_ip") or ip_data.get("ip") or "").strip() or None

            if connected:
                if self._connected_since_mono is None or (ip_addr and self._last_ip and ip_addr != self._last_ip):
                    self._connected_since_mono = time.monotonic()
                    self._connected_since_iso = datetime.now(timezone.utc).isoformat()
                if ip_addr:
                    self._last_ip = ip_addr
                display_status = "running"
            else:
                self._reset_uptime()
                display_status = "disconnected" if status_str in ("", "stopped") else status_str
                ip_addr = None

            country_name, country_code, country_flag = (
                resolve_country_info(
                    ip_data.get("country"),
                    ip_data.get("country_code") or ip_data.get("countryCode"),
                )
                if connected
                else (None, None, None)
            )
            if connected and not country_name and wg_meta:
                inferred_cc = _infer_country_code_from_profile(
                    wg_meta.get("source_filename"),
                    wg_meta.get("original_endpoint"),
                )
                if inferred_cc:
                    country_name, country_code, country_flag = resolve_country_info(None, inferred_cc)
            city_name = (str(ip_data.get("city") or "").strip() or None) if connected else None
            region_name = (str(ip_data.get("region") or "").strip() or None) if connected else None
            org_name = (str(ip_data.get("organization") or "").strip() or None) if connected else None
            vpn_name = infer_vpn_name(
                filename=(wg_meta or {}).get("source_filename"),
                endpoint=(wg_meta or {}).get("original_endpoint") or (wg_meta or {}).get("resolved_endpoint"),
                organization=org_name,
                fallback=(wg_meta or {}).get("vpn_name") or env_fallback or ("WireGuard" if connected else None),
            )

            self._last_payload = {
                "connected": connected,
                "tunnel_verified": bool(ip_addr),
                "status": display_status,
                "ip": ip_addr,
                "vpn_name": vpn_name,
                "country": country_name,
                "country_code": country_code,
                "country_flag": country_flag,
                "city": city_name,
                "region": region_name,
                "organization": org_name,
                "error": None if connected else err_msg,
            }
            self._last_checked_mono = time.monotonic()
            return self._build_snapshot(self._last_payload, wg_meta=wg_meta)


def _get_vpn_tracker(request: Request) -> VPNStatusTracker:
    tracker = getattr(request.app.state, "vpn_tracker", None)
    if tracker is None:
        tracker_cls = _dep("VPNStatusTracker", VPNStatusTracker)
        tracker = tracker_cls()
        request.app.state.vpn_tracker = tracker
    return tracker


@router.get("/api/vpn/status")
async def get_vpn_status(
    request: Request,
    force: bool = Query(False),
    _user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return Gluetun VPN connection status, provider name, country flag, city, traffic, and engine readiness."""
    app_settings = _get_settings(request)
    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    wg_meta = await asyncio.to_thread(_load_wg_meta, app_settings.wireguard_dir)
    wg_configured = await asyncio.to_thread(lambda: (app_settings.wireguard_dir / "wg0.conf").is_file())
    tracker = _get_vpn_tracker(request)
    snapshot = await tracker.get_status(
        control_url,
        api_key=api_key,
        force=force,
        wg_meta=wg_meta,
        wg_configured=wg_configured,
    )
    torrent_url = effective_torrent_client_url(app_settings)
    avail_fn = _dep("is_torrent_client_available", is_torrent_client_available)
    engine_ready = bool(torrent_url and snapshot.get("connected") and await avail_fn(torrent_url, timeout=0.6))
    snapshot["engines"] = {"torrent_engine": engine_ready}
    repo = getattr(request.app.state, "repository", None) or get_repository()
    traffic_tracker = _get_vpn_traffic_tracker(request)
    snapshot["traffic"] = await traffic_tracker.get_traffic(
        repo,
        app_settings,
        torrent_url=torrent_url if engine_ready else "",
    )
    snapshot["public_ip"] = snapshot.get("ip")
    snapshot["provider"] = snapshot.get("vpn_name")
    return snapshot
