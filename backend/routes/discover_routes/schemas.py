"""Pydantic schemas and torrent engine configuration constants for Discover routes."""

from typing import Any, Dict, List, Optional

from pydantic import BaseModel

MEDIA_EXTENSIONS = (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".avi", ".ts")

DEFAULT_STREAM_PROVIDER_FALLBACKS = (
    "https://torrentsdb.com",
    "https://peerflix.mov",
)

DEFAULT_PUBLIC_TRACKERS = (
    "udp://tracker.opentrackr.org:1337/announce",
    "udp://open.stealth.si:80/announce",
    "udp://tracker.torrent.eu.org:451/announce",
    "udp://open.demonii.com:1337/announce",
    "udp://exodus.desync.com:6969/announce",
    "udp://tracker.openbittorrent.com:6969/announce",
    "udp://tracker.dler.org:6969/announce",
    "udp://tracker.tiny-vps.com:6969/announce",
    "udp://explodie.org:6969/announce",
    "udp://p4p.arenabg.com:1337/announce",
    "udp://tracker.bittor.pw:1337/announce",
    "udp://tracker.therarbg.to:6969/announce",
    "udp://tracker-udp.gbitt.info:80/announce",
    "udp://opentracker.io:6969/announce",
    "udp://tracker.dump.cl:6969/announce",
    "udp://tracker.fnix.net:6969/announce",
    "udp://tracker.qu.ax:6969/announce",
    "udp://tracker.0x7c0.com:6969/announce",
    "udp://bt.ktrackers.com:6666/announce",
    "udp://isk.richardsw.club:6969/announce",
    "udp://retracker01-msk-virt.corbina.net:80/announce",
    "udp://www.torrent.eu.org:451/announce",
    "http://tracker.opentrackr.org:1337/announce",
    "http://tracker.gbitt.info:80/announce",
    "http://tracker.dler.org:6969/announce",
    "https://tracker.tamersunion.org:443/announce",
    "https://tracker.gbitt.info:443/announce",
)

ENGINE_ULTRA_FAST_SETTINGS: Dict[str, Any] = {
    "cacheSize": 10 * 1024 * 1024 * 1024,
    "btMaxConnections": 400,
    "btHandshakeTimeout": 20000,
    "btRequestTimeout": 4000,
    "btDownloadSpeedSoftLimit": 50 * 1024 * 1024,
    "btDownloadSpeedHardLimit": 200 * 1024 * 1024,
    "btMinPeersForStable": 25,
}


class HLSStartRequest(BaseModel):
    infohash: Optional[str] = None
    file_idx: int = 0
    video_id: Optional[str] = None
    start_sec: float = 0.0
    title: Optional[str] = None
    sources: Optional[List[str]] = None


class HLSSeekRequest(BaseModel):
    start: float = 0.0


class SpriteEnqueueRequest(BaseModel):
    infohash: Optional[str] = None
    file_idx: int = 0
    video_id: Optional[str] = None


class DiscoverDownloadRequest(BaseModel):
    infohash: str
    file_idx: int = 0
    title: Optional[str] = None
    filename: Optional[str] = None
    poster_url: Optional[str] = None
    imdb_id: Optional[str] = None
    media_type: Optional[str] = None
    series_name: Optional[str] = None
    season_number: Optional[int] = None
    episode_number: Optional[int] = None
    pack_id: Optional[str] = None
    pack_title: Optional[str] = None
    network: Optional[str] = None
    sources: Optional[List[str]] = None
    force: bool = False


class SeasonPackDownloadRequest(BaseModel):
    imdb_id: str
    series_name: str
    season: int = 1
    poster_url: Optional[str] = None
    max_episodes: int = 24
