"""WireGuard configuration status, upload, and Gluetun reload endpoints."""

import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Any, Dict

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
import httpx

try:
    from backend.auth import require_admin
except ImportError:
    from auth import require_admin

from .helpers import _dep, _get_settings
from .vpn_geo import _load_wg_meta, infer_vpn_name
from .vpn_status import _get_vpn_tracker
from .wireguard_parser import _extract_wg_fields, parse_and_sanitize_wireguard_conf

router = APIRouter()


async def _reload_gluetun_vpn(control_url: str, api_key: str = "") -> bool:
    base_url = (control_url or "").strip().rstrip("/")
    if not base_url:
        return False
    headers: Dict[str, str] = {"Content-Type": "application/json", "Accept": "application/json"}
    if api_key:
        headers["X-API-Key"] = api_key
    httpx_mod = _dep("httpx", httpx)
    try:
        async with httpx_mod.AsyncClient(timeout=4.0, follow_redirects=True) as client:
            await client.put(f"{base_url}/v1/vpn/status", headers=headers, json={"status": "stopped"})
            resp = await client.put(f"{base_url}/v1/vpn/status", headers=headers, json={"status": "running"})
            return resp.status_code == 200
    except Exception:
        return False


@router.get("/api/vpn/wireguard")
async def get_wireguard_config_status(
    request: Request,
    _user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Return non-secret WireGuard wg0.conf configuration summary."""
    app_settings = _get_settings(request)
    wg_dir = app_settings.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    if not wg_path.is_file():
        return {
            "configured": False,
            "vpn_name": None,
            "source_filename": None,
            "endpoint": None,
            "original_endpoint": None,
            "address": None,
            "updated_at": None,
        }
    try:
        raw = await asyncio.to_thread(wg_path.read_text, encoding="utf-8")
        meta = await asyncio.to_thread(_load_wg_meta, wg_dir)
        iface, peer = _extract_wg_fields(raw)
        mtime = datetime.fromtimestamp(wg_path.stat().st_mtime, tz=timezone.utc).isoformat()
        original_endpoint = meta.get("original_endpoint") or peer.get("Endpoint")
        vpn_name = infer_vpn_name(
            filename=meta.get("source_filename") or meta.get("vpn_name"),
            endpoint=original_endpoint or peer.get("Endpoint"),
            fallback=meta.get("vpn_name") or "WireGuard",
        )
        return {
            "configured": bool(iface.get("PrivateKey") and peer.get("PublicKey")),
            "vpn_name": vpn_name,
            "source_filename": meta.get("source_filename"),
            "endpoint": peer.get("Endpoint"),
            "original_endpoint": original_endpoint,
            "address": iface.get("Address"),
            "updated_at": meta.get("updated_at") or mtime,
        }
    except Exception:
        return {
            "configured": False,
            "vpn_name": None,
            "source_filename": None,
            "endpoint": None,
            "original_endpoint": None,
            "address": None,
            "updated_at": None,
        }


@router.post("/api/vpn/wireguard")
async def upload_wireguard_config(
    request: Request,
    file: UploadFile = File(...),
    _user: Dict[str, Any] = Depends(require_admin),
) -> Dict[str, Any]:
    """Upload, sanitize, resolve hostname endpoints, save wg0.conf for Gluetun, and reload VPN."""
    raw_bytes = await file.read(65 * 1024)
    if len(raw_bytes) > 64 * 1024:
        raise HTTPException(status_code=413, detail="WireGuard config file exceeds 64 KB limit.")
    try:
        raw_text = raw_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="WireGuard config must be valid UTF-8 text.") from exc

    source_filename = Path(file.filename or "wg0.conf").name or "wg0.conf"
    parsed = await asyncio.to_thread(parse_and_sanitize_wireguard_conf, raw_text, True, source_filename)
    vpn_name = infer_vpn_name(
        filename=source_filename,
        endpoint=parsed["original_endpoint"],
        fallback="WireGuard",
    )
    updated_at = datetime.now(timezone.utc).isoformat()

    app_settings = _get_settings(request)
    wg_dir = app_settings.wireguard_dir
    wg_path = wg_dir / "wg0.conf"
    tmp_path = wg_dir / "wg0.conf.tmp"
    meta_path = wg_dir / "wg0.meta.json"
    meta_tmp_path = wg_dir / "wg0.meta.json.tmp"
    meta_payload = {
        "vpn_name": vpn_name,
        "source_filename": source_filename,
        "original_endpoint": parsed["original_endpoint"],
        "resolved_endpoint": parsed["endpoint"],
        "endpoint_resolved": bool(parsed["endpoint_resolved"]),
        "address": parsed["address"],
        "updated_at": updated_at,
    }

    def _write_conf() -> None:
        wg_dir.mkdir(parents=True, exist_ok=True)
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
        fd = os.open(str(tmp_path), flags, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(parsed["sanitized_conf"])
        if os.name == "posix":
            os.chmod(tmp_path, 0o600)
        tmp_path.replace(wg_path)
        mfd = os.open(str(meta_tmp_path), flags, 0o600)
        with os.fdopen(mfd, "w", encoding="utf-8") as mfh:
            mfh.write(json.dumps(meta_payload, indent=2))
        if os.name == "posix":
            os.chmod(meta_tmp_path, 0o600)
        meta_tmp_path.replace(meta_path)

    await asyncio.to_thread(_write_conf)

    tracker = _get_vpn_tracker(request)
    async with tracker._lock:
        tracker._reset_uptime()
        tracker._last_checked_mono = 0.0
        tracker._last_payload = None

    control_url = getattr(app_settings, "GLUETUN_CONTROL_URL", "http://127.0.0.1:8001")
    api_key = getattr(app_settings, "GLUETUN_API_KEY", "") or ""
    reloaded = await _reload_gluetun_vpn(control_url, api_key=api_key)

    return {
        "saved": True,
        "reloaded": reloaded,
        "filename": "wg0.conf",
        "source_filename": source_filename,
        "vpn_name": vpn_name,
        "endpoint": parsed["endpoint"],
        "original_endpoint": parsed["original_endpoint"],
        "endpoint_resolved": bool(parsed["endpoint_resolved"]),
        "address": parsed["address"],
        "message": (
            f"{vpn_name} config saved and Gluetun reload requested."
            if reloaded
            else f"{vpn_name} config saved to wg0.conf (start/restart Gluetun to apply)."
        ),
    }
