"""Pydantic request/response schemas for `/api/media` routes."""

from typing import Any, Dict, List, Optional

from pydantic import BaseModel, Field


class IngestUrlRequest(BaseModel):
    url: str
    title: Optional[str] = None
    headers: Optional[Dict[str, str]] = None
    is_hidden: bool = False
    folder_path: Optional[str] = None


class WatchProgressRequest(BaseModel):
    position_seconds: float
    duration_seconds: Optional[float] = None
    watched: Optional[bool] = None


class BulkActionRequest(BaseModel):
    action: str
    video_ids: List[str]


class MediaFlagsRequest(BaseModel):
    is_favorite: Optional[bool] = None
    watch_later: Optional[bool] = None
    watched: Optional[bool] = None
    folder_path: Optional[str] = None
    is_hidden: Optional[bool] = None


class PrivacyPrefsPayload(BaseModel):
    lock_enabled: bool = False
    pin_hash: str = ""
    biometric_enabled: bool = False
    recents_blackout: bool = False
    panic_enabled: bool = True


class RgFavoritesPayload(BaseModel):
    items: List[Dict[str, Any]] = Field(default_factory=list)


class RgFavoriteItemPayload(BaseModel):
    item: Dict[str, Any] = Field(default_factory=dict)


class BrowserDataPayload(BaseModel):
    bookmarks: Optional[List[Dict[str, Any]]] = None
    history: Optional[List[Dict[str, Any]]] = None
    speed_dials: Optional[List[Dict[str, Any]]] = None
    prefs: Optional[Dict[str, Any]] = None
    lifetime_blocked: Optional[int] = None
    custom_ad_rules: Optional[Dict[str, Any]] = None


class AppPrefsPayload(BaseModel):
    rg_trans_focus: Optional[bool] = None
    web_view_mode: Optional[str] = None
    web_autoplay_next: Optional[bool] = None
    web_theme: Optional[str] = None
    dismissed_update_commit: Optional[str] = None


class UploadToDriveRequest(BaseModel):
    folder_id: Optional[str] = None
    account_id: Optional[str] = None
    delete_local: bool = False


class FollowedCreatorsPayload(BaseModel):
    creators: List[Dict[str, Any]] = Field(default_factory=list)


class SubtitleFetchRequest(BaseModel):
    url: str
    language: str = "eng"
    label: str = "Subtitles"


class LocalHlsStartRequest(BaseModel):
    start_seconds: float = 0.0
    quality: str = "source"
    audio_track: Optional[int] = None


class PlaybackTelemetryRequest(BaseModel):
    video_id: str
    startup_ms: Optional[float] = None
    rebuffer_count: int = 0
    error_message: Optional[str] = None
    quality: str = "auto"
    platform: str = "web"


class MetadataEnrichRequest(BaseModel):
    query: Optional[str] = None
    year: Optional[int] = None
    media_type: Optional[str] = None
    force: bool = False
    clean_title: Optional[str] = None
    poster_url: Optional[str] = None
    imdb_id: Optional[str] = None
    tmdb_id: Optional[str] = None
    imdb_rating: Optional[str] = None
    release_year: Optional[int] = None
    overview: Optional[str] = None
    genres: Optional[List[str]] = None
