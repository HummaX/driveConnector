"""WireGuard `.conf` parsing, sanitization, address normalization, and DNS resolution."""

import ipaddress
from pathlib import Path
import re
import socket
from typing import Any, Dict, List, Optional

from fastapi import HTTPException

from .helpers import _dep

_WG_SAFE_INTERFACE_KEYS = {"PrivateKey": "PrivateKey", "Address": "Address", "DNS": "DNS", "MTU": "MTU"}
_WG_SAFE_PEER_KEYS = {
    "PublicKey": "PublicKey",
    "PresharedKey": "PresharedKey",
    "Endpoint": "Endpoint",
    "AllowedIPs": "AllowedIPs",
    "PersistentKeepalive": "PersistentKeepalive",
}
_WG_ENDPOINT_RE = re.compile(r"^(?:\[[^\]]+\]|[^:\s]+):\d{1,5}$")


def _extract_wg_fields(raw_text: str) -> tuple[Dict[str, str], Dict[str, str]]:
    section = ""
    iface: Dict[str, str] = {}
    peer: Dict[str, str] = {}
    iface_lookup = {k.lower(): v for k, v in _WG_SAFE_INTERFACE_KEYS.items()}
    peer_lookup = {k.lower(): v for k, v in _WG_SAFE_PEER_KEYS.items()}

    clean_text = (raw_text or "").lstrip("\ufeff")
    for raw_line in clean_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith(";"):
            continue
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1].strip().lower()
            continue
        if "=" not in line:
            continue
        key, val = line.split("=", 1)
        clean_key = key.strip().lower()
        clean_val = re.split(r"\s+[#;]", val.strip(), maxsplit=1)[0].strip()
        if section == "interface" and clean_key in iface_lookup and clean_val:
            iface[iface_lookup[clean_key]] = clean_val
        elif section == "peer" and clean_key in peer_lookup and clean_val:
            peer[peer_lookup[clean_key]] = clean_val
    return iface, peer


def _resolve_endpoint_for_gluetun(
    endpoint: str,
    source_filename: Optional[str] = None,
) -> tuple[str, bool]:
    """Resolve hostname WireGuard endpoints to an IP literal matching the specific NordVPN server when known."""
    if endpoint.startswith("[") and "]:" in endpoint:
        host, port = endpoint[1:].split("]:", 1)
    else:
        host, port = endpoint.rsplit(":", 1)

    try:
        ipaddress.ip_address(host)
        return endpoint, False
    except ValueError:
        pass

    lookup_hosts: List[str] = []
    if source_filename and host.lower().endswith((".nordhold.net", ".nordvpn.com")):
        stem = Path(source_filename).stem.strip()
        m = re.match(r"^([a-z]{2}\d+)(?:[-_.]|$)", stem, re.IGNORECASE)
        if m:
            specific_host = f"{m.group(1).lower()}.nordvpn.com"
            if specific_host.lower() != host.lower():
                lookup_hosts.append(specific_host)
    lookup_hosts.append(host)

    socket_mod = _dep("socket", socket)
    for cand_host in lookup_hosts:
        try:
            infos = socket_mod.getaddrinfo(cand_host, int(port), socket.AF_INET, socket.SOCK_DGRAM)
            if not infos:
                infos = socket_mod.getaddrinfo(cand_host, int(port), socket.AF_UNSPEC, socket.SOCK_DGRAM)
            if not infos:
                continue
            resolved_ip = infos[0][4][0]
            if ":" in resolved_ip:
                return f"[{resolved_ip}]:{port}", True
            return f"{resolved_ip}:{port}", True
        except OSError:
            continue
    return endpoint, False


def _normalize_wg_addresses(raw_addr: str) -> str:
    """Ensure every WireGuard [Interface] Address includes a CIDR prefix for Gluetun's netip parser."""
    parts: List[str] = []
    for token in (raw_addr or "").split(","):
        addr = token.strip()
        if not addr:
            continue
        if "/" not in addr:
            try:
                ip_obj = ipaddress.ip_address(addr)
                addr = f"{addr}/128" if ip_obj.version == 6 else f"{addr}/32"
            except ValueError:
                pass
        parts.append(addr)
    return ", ".join(parts)


def _render_sanitized_wg_conf(iface: Dict[str, str], peer: Dict[str, str]) -> str:
    # Omit DNS from wg0.conf so Gluetun's internal DNS/DoT manager does not conflict on startup
    lines = ["[Interface]"]
    for key in ("PrivateKey", "Address", "MTU"):
        if key in iface:
            lines.append(f"{key} = {iface[key]}")
    lines.append("")
    lines.append("[Peer]")
    for key in ("PublicKey", "PresharedKey", "Endpoint", "AllowedIPs", "PersistentKeepalive"):
        if key in peer:
            lines.append(f"{key} = {peer[key]}")
    lines.append("")
    return "\n".join(lines)


def parse_and_sanitize_wireguard_conf(
    raw_text: str,
    resolve_hostname: bool = False,
    source_filename: Optional[str] = None,
) -> Dict[str, Any]:
    """Validate and normalize a WireGuard .conf into safe Gluetun wg0.conf text."""
    iface, peer = _extract_wg_fields(raw_text)
    if not iface.get("PrivateKey"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Interface] PrivateKey.")
    if not iface.get("Address"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Interface] Address.")
    iface["Address"] = _normalize_wg_addresses(iface["Address"])
    if not peer.get("PublicKey"):
        raise HTTPException(status_code=400, detail="WireGuard config is missing [Peer] PublicKey.")
    original_endpoint = peer.get("Endpoint", "")
    if not original_endpoint or not _WG_ENDPOINT_RE.match(original_endpoint):
        raise HTTPException(status_code=400, detail="WireGuard config has missing or invalid [Peer] Endpoint (host:port).")

    effective_endpoint = original_endpoint
    endpoint_resolved = False
    if resolve_hostname:
        effective_endpoint, endpoint_resolved = _resolve_endpoint_for_gluetun(
            original_endpoint,
            source_filename=source_filename,
        )
        peer["Endpoint"] = effective_endpoint

    peer.setdefault("AllowedIPs", "0.0.0.0/0, ::/0")

    return {
        "sanitized_conf": _render_sanitized_wg_conf(iface, peer),
        "endpoint": effective_endpoint,
        "original_endpoint": original_endpoint,
        "endpoint_resolved": endpoint_resolved,
        "address": iface["Address"],
        "dns": iface.get("DNS"),
    }
