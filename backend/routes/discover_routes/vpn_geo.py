"""Country/provider resolution and WireGuard endpoint geo lookup helpers."""

import ipaddress
import json
from pathlib import Path
import re
import time
from typing import Any, Dict, Optional

_ISO2_TO_COUNTRY: Dict[str, str] = {
    "AD": "Andorra", "AE": "United Arab Emirates", "AF": "Afghanistan", "AG": "Antigua and Barbuda",
    "AL": "Albania", "AM": "Armenia", "AO": "Angola", "AR": "Argentina", "AT": "Austria",
    "AU": "Australia", "AZ": "Azerbaijan", "BA": "Bosnia and Herzegovina", "BB": "Barbados",
    "BD": "Bangladesh", "BE": "Belgium", "BF": "Burkina Faso", "BG": "Bulgaria", "BH": "Bahrain",
    "BI": "Burundi", "BJ": "Benin", "BN": "Brunei", "BO": "Bolivia", "BR": "Brazil",
    "BS": "Bahamas", "BT": "Bhutan", "BW": "Botswana", "BY": "Belarus", "BZ": "Belize",
    "CA": "Canada", "CD": "DR Congo", "CF": "Central African Republic", "CG": "Republic of the Congo",
    "CH": "Switzerland", "CI": "Ivory Coast", "CL": "Chile", "CM": "Cameroon", "CN": "China",
    "CO": "Colombia", "CR": "Costa Rica", "CU": "Cuba", "CV": "Cape Verde", "CY": "Cyprus",
    "CZ": "Czechia", "DE": "Germany", "DJ": "Djibouti", "DK": "Denmark", "DM": "Dominica",
    "DO": "Dominican Republic", "DZ": "Algeria", "EC": "Ecuador", "EE": "Estonia", "EG": "Egypt",
    "ER": "Eritrea", "ES": "Spain", "ET": "Ethiopia", "FI": "Finland", "FJ": "Fiji",
    "FR": "France", "GA": "Gabon", "GB": "United Kingdom", "GD": "Grenada", "GE": "Georgia",
    "GH": "Ghana", "GM": "Gambia", "GN": "Guinea", "GQ": "Equatorial Guinea", "GR": "Greece",
    "GT": "Guatemala", "GW": "Guinea-Bissau", "GY": "Guyana", "HK": "Hong Kong", "HN": "Honduras",
    "HR": "Croatia", "HT": "Haiti", "HU": "Hungary", "ID": "Indonesia", "IE": "Ireland",
    "IL": "Israel", "IN": "India", "IQ": "Iraq", "IR": "Iran", "IS": "Iceland",
    "IT": "Italy", "JM": "Jamaica", "JO": "Jordan", "JP": "Japan", "KE": "Kenya",
    "KG": "Kyrgyzstan", "KH": "Cambodia", "KI": "Kiribati", "KM": "Comoros", "KN": "Saint Kitts and Nevis",
    "KP": "North Korea", "KR": "South Korea", "KW": "Kuwait", "KZ": "Kazakhstan", "LA": "Laos",
    "LB": "Lebanon", "LC": "Saint Lucia", "LI": "Liechtenstein", "LK": "Sri Lanka", "LR": "Liberia",
    "LS": "Lesotho", "LT": "Lithuania", "LU": "Luxembourg", "LV": "Latvia", "LY": "Libya",
    "MA": "Morocco", "MC": "Monaco", "MD": "Moldova", "ME": "Montenegro", "MG": "Madagascar",
    "MH": "Marshall Islands", "MK": "North Macedonia", "ML": "Mali", "MM": "Myanmar", "MN": "Mongolia",
    "MO": "Macau", "MR": "Mauritania", "MT": "Malta", "MU": "Mauritius", "MV": "Maldives",
    "MW": "Malawi", "MX": "Mexico", "MY": "Malaysia", "MZ": "Mozambique", "NA": "Namibia",
    "NE": "Niger", "NG": "Nigeria", "NI": "Nicaragua", "NL": "Netherlands", "NO": "Norway",
    "NP": "Nepal", "NR": "Nauru", "NZ": "New Zealand", "OM": "Oman", "PA": "Panama",
    "PE": "Peru", "PG": "Papua New Guinea", "PH": "Philippines", "PK": "Pakistan", "PL": "Poland",
    "PR": "Puerto Rico", "PS": "Palestine", "PT": "Portugal", "PW": "Palau", "PY": "Paraguay",
    "QA": "Qatar", "RO": "Romania", "RS": "Serbia", "RU": "Russia", "RW": "Rwanda",
    "SA": "Saudi Arabia", "SB": "Solomon Islands", "SC": "Seychelles", "SD": "Sudan", "SE": "Sweden",
    "SG": "Singapore", "SI": "Slovenia", "SK": "Slovakia", "SL": "Sierra Leone", "SM": "San Marino",
    "SN": "Senegal", "SO": "Somalia", "SR": "Suriname", "SS": "South Sudan", "ST": "Sao Tome and Principe",
    "SV": "El Salvador", "SY": "Syria", "SZ": "Eswatini", "TD": "Chad", "TG": "Togo",
    "TH": "Thailand", "TJ": "Tajikistan", "TL": "Timor-Leste", "TM": "Turkmenistan", "TN": "Tunisia",
    "TO": "Tonga", "TR": "Turkey", "TT": "Trinidad and Tobago", "TV": "Tuvalu", "TW": "Taiwan",
    "TZ": "Tanzania", "UA": "Ukraine", "UG": "Uganda", "US": "United States", "UY": "Uruguay",
    "UZ": "Uzbekistan", "VA": "Vatican City", "VC": "Saint Vincent and the Grenadines", "VE": "Venezuela",
    "VN": "Vietnam", "VU": "Vanuatu", "WS": "Samoa", "YE": "Yemen", "ZA": "South Africa",
    "ZM": "Zambia", "ZW": "Zimbabwe",
}

_COUNTRY_NAME_TO_ISO2: Dict[str, str] = {
    **{name.lower(): code for code, name in _ISO2_TO_COUNTRY.items()},
    "the netherlands": "NL", "holland": "NL", "usa": "US", "u.s.": "US", "u.s.a.": "US",
    "united states of america": "US", "uk": "GB", "u.k.": "GB", "great britain": "GB",
    "england": "GB", "scotland": "GB", "wales": "GB", "czech republic": "CZ",
    "korea, republic of": "KR", "republic of korea": "KR", "türkiye": "TR", "turkiye": "TR",
    "uae": "AE", "russian federation": "RU", "viet nam": "VN", "moldova, republic of": "MD",
    "taiwan, province of china": "TW", "hong kong sar": "HK", "iran, islamic republic of": "IR",
    "syrian arab republic": "SY", "venezuela, bolivarian republic of": "VE",
    "bolivia, plurinational state of": "BO", "tanzania, united republic of": "TZ",
    "democratic republic of the congo": "CD", "cote d'ivoire": "CI", "côte d'ivoire": "CI",
}

_KNOWN_VPN_PROVIDERS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"nordvpn|nordhold|nordsec", re.IGNORECASE), "NordVPN"),
    (re.compile(r"proton\s*vpn|proton\s*ag|\bproton\b", re.IGNORECASE), "ProtonVPN"),
    (re.compile(r"mullvad", re.IGNORECASE), "Mullvad"),
    (re.compile(r"surfshark", re.IGNORECASE), "Surfshark"),
    (re.compile(r"windscribe", re.IGNORECASE), "Windscribe"),
    (re.compile(r"cyberghost", re.IGNORECASE), "CyberGhost"),
    (re.compile(r"private\s*internet\s*access|(?:^|[-_.])pia(?:[-_.\d]|$)", re.IGNORECASE), "Private Internet Access"),
    (re.compile(r"expressvpn", re.IGNORECASE), "ExpressVPN"),
    (re.compile(r"\bivpn\b", re.IGNORECASE), "IVPN"),
    (re.compile(r"airvpn", re.IGNORECASE), "AirVPN"),
    (re.compile(r"azirevpn", re.IGNORECASE), "AzireVPN"),
    (re.compile(r"mozilla", re.IGNORECASE), "Mozilla VPN"),
    (re.compile(r"vyprvpn", re.IGNORECASE), "VyprVPN"),
    (re.compile(r"torguard", re.IGNORECASE), "TorGuard"),
    (re.compile(r"tailscale", re.IGNORECASE), "Tailscale"),
    (re.compile(r"cloudflare|\bwarp\b", re.IGNORECASE), "Cloudflare WARP"),
)

_ENDPOINT_GEO_CACHE: Dict[str, tuple[float, Dict[str, Any]]] = {}
_ENDPOINT_GEO_CACHE_TTL = 3600.0


def iso2_to_flag_emoji(code: Optional[str]) -> Optional[str]:
    clean = (code or "").strip().upper()
    if len(clean) != 2 or not ("AA" <= clean <= "ZZ" and clean.isascii() and clean.isalpha()):
        return None
    base = 0x1F1E6 - ord("A")
    return chr(base + ord(clean[0])) + chr(base + ord(clean[1]))


def resolve_country_info(
    raw_country: Optional[str],
    raw_code: Optional[str] = None,
) -> tuple[Optional[str], Optional[str], Optional[str]]:
    """Resolve full country name, uppercase ISO-2 code, and flag emoji from Gluetun geo data."""
    country_str = (raw_country or "").strip()
    code_str = (raw_code or "").strip().upper()
    if len(code_str) != 2 or not (code_str.isascii() and code_str.isalpha()):
        code_str = ""

    if not code_str and country_str:
        if len(country_str) == 2 and country_str.isascii() and country_str.isalpha():
            code_str = country_str.upper()
            country_str = _ISO2_TO_COUNTRY.get(code_str, country_str.upper())
        else:
            code_str = _COUNTRY_NAME_TO_ISO2.get(country_str.lower(), "")

    if not country_str and code_str:
        country_str = _ISO2_TO_COUNTRY.get(code_str, code_str)

    if not country_str:
        return None, None, None
    return country_str, (code_str or None), iso2_to_flag_emoji(code_str)


def _clean_org_name(organization: Optional[str]) -> Optional[str]:
    raw = (organization or "").strip()
    if not raw:
        return None
    cleaned = re.sub(r"^AS\d+\s+", "", raw, flags=re.IGNORECASE).strip()
    return cleaned or raw


def infer_vpn_name(
    filename: Optional[str] = None,
    endpoint: Optional[str] = None,
    organization: Optional[str] = None,
    fallback: Optional[str] = None,
) -> Optional[str]:
    """Infer user-facing VPN provider name (preferring profile filename/endpoint over datacenter ASN)."""
    for candidate in (filename, endpoint, organization):
        text = (candidate or "").strip()
        if not text:
            continue
        for pat, brand in _KNOWN_VPN_PROVIDERS:
            if pat.search(text):
                return brand

    if fallback and fallback.strip() and fallback.strip().lower() not in ("custom", "wireguard"):
        return fallback.strip()

    cleaned_org = _clean_org_name(organization)
    if cleaned_org:
        return cleaned_org

    return fallback.strip() if fallback and fallback.strip() else None


def _load_wg_meta(wg_dir: Path) -> Dict[str, Any]:
    meta_path = wg_dir / "wg0.meta.json"
    if not meta_path.is_file():
        return {}
    try:
        data = json.loads(meta_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _extract_endpoint_host(endpoint: Optional[str]) -> Optional[str]:
    ep = (endpoint or "").strip()
    if not ep:
        return None
    if ep.startswith("[") and "]:" in ep:
        return ep[1:].split("]:", 1)[0].strip()
    if ep.count(":") == 1:
        return ep.rsplit(":", 1)[0].strip()
    return ep


def _infer_country_code_from_profile(
    filename: Optional[str] = None,
    endpoint: Optional[str] = None,
) -> Optional[str]:
    """Infer ISO-2 country code from WireGuard profile filename or endpoint hostname."""
    if filename:
        stem = Path(filename).stem.strip()
        m = re.match(r"^([a-z]{2})\d+(?:[-_.]|$)", stem, re.IGNORECASE)
        if m:
            code = m.group(1).upper()
            if code in _ISO2_TO_COUNTRY:
                return code
    if endpoint:
        m = re.search(r"(?:^|\.)([a-z]{2})\.(?:wg|nordhold|nordvpn|vpn)\b", endpoint.strip(), re.IGNORECASE)
        if m:
            code = m.group(1).upper()
            if code in _ISO2_TO_COUNTRY:
                return code
    return None


async def _lookup_endpoint_geo(client: Any, endpoint: Optional[str]) -> Dict[str, Any]:
    """Look up public WireGuard endpoint geolocation when Gluetun's /v1/publicip/ip returns empty geo."""
    host = _extract_endpoint_host(endpoint)
    if not host:
        return {}
    try:
        ip_obj = ipaddress.ip_address(host)
    except ValueError:
        return {}
    if not ip_obj.is_global:
        return {}

    now = time.monotonic()
    cached = _ENDPOINT_GEO_CACHE.get(host)
    if cached and (now - cached[0]) < _ENDPOINT_GEO_CACHE_TTL:
        return dict(cached[1])

    try:
        resp = await client.get(
            f"http://ip-api.com/json/{host}?fields=status,country,countryCode,city,regionName,org",
            headers={"Accept": "application/json"},
        )
        if getattr(resp, "status_code", 0) != 200:
            return {}
        data = resp.json() or {}
        if str(data.get("status") or "").lower() != "success":
            return {}
        geo = {
            "country": (data.get("country") or "").strip() or None,
            "country_code": (data.get("countryCode") or "").strip().upper() or None,
            "city": (data.get("city") or "").strip() or None,
            "region": (data.get("regionName") or "").strip() or None,
            "organization": (data.get("org") or "").strip() or None,
        }
        if len(_ENDPOINT_GEO_CACHE) >= 64:
            _ENDPOINT_GEO_CACHE.clear()
        _ENDPOINT_GEO_CACHE[host] = (now, geo)
        return dict(geo)
    except Exception:
        return {}
