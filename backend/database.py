"""Clean Repository Pattern and Database Layer for driveConnector.

Supports both Motor/MongoDB for production and pure in-memory repository
for instant zero-dependency testing.
"""

from abc import ABC, abstractmethod
import asyncio
from datetime import datetime
from pathlib import Path
import re
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import unquote, urlparse
import uuid

from motor.motor_asyncio import (
    AsyncIOMotorClient,
    AsyncIOMotorCollection,
    AsyncIOMotorDatabase,
)
from pydantic import BaseModel, Field

from backend.config import settings

# Global MongoDB references
client: Optional[AsyncIOMotorClient] = None
db: Optional[AsyncIOMotorDatabase] = None


class VideoModel(BaseModel):
    """Pydantic model representing a video catalog item."""
    video_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    title: str
    source: str = "GDRIVE"  # "GDRIVE", "LOCAL", or "URL"
    drive_file_id: Optional[str] = None
    drive_account_email: Optional[str] = None
    drive_account_id: Optional[str] = None
    url: Optional[str] = None
    file_size_bytes: int = 0
    local_path: Optional[str] = None
    status: str = "REMOTE_ONLY"  # "REMOTE_ONLY", "DOWNLOADING", "PROCESSING", "LOCAL_READY", "READY", "FAILED"
    duration_seconds: float = 0.0
    width: Optional[int] = None
    height: Optional[int] = None
    resolution_tag: Optional[str] = None
    poster_url: Optional[str] = None
    preview_url: Optional[str] = None
    vtt_url: Optional[str] = None
    subtitles_url: Optional[str] = None
    codec: Optional[str] = None
    audio_codec: Optional[str] = None
    media_type: Optional[str] = None  # "movie" or "series"
    series_name: Optional[str] = None
    season_number: Optional[int] = None
    episode_number: Optional[int] = None
    release_year: Optional[int] = None
    imdb_id: Optional[str] = None
    tmdb_id: Optional[str] = None
    imdb_rating: Optional[str] = None
    network: Optional[str] = None
    genres: List[str] = Field(default_factory=list)
    overview: Optional[str] = None
    renditions: Dict[str, Any] = Field(default_factory=dict)
    audio_tracks: List[Dict[str, Any]] = Field(default_factory=list)
    subtitle_tracks: List[Dict[str, Any]] = Field(default_factory=list)
    processing_info: Optional[Dict[str, Any]] = None
    last_position_seconds: float = 0.0
    watched: bool = False
    folder_path: str = ""
    owner_username: str = ""
    is_favorite: bool = False
    watch_later: bool = False
    is_hidden: bool = False
    content_hash: Optional[str] = None
    visual_dhash: List[str] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)


# =====================================================================
# Abstract Repository Interface
# =====================================================================
class AbstractMediaRepository(ABC):
    """Abstract interface defining the media data access contract."""

    @abstractmethod
    async def get_by_id(self, video_id: str) -> Optional[Dict[str, Any]]:
        """Retrieve video document by its unique video_id."""
        ...

    @abstractmethod
    async def get_by_drive_id(
        self, drive_file_id: str, owner_username: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        """Retrieve video document by its Google Drive file ID."""
        ...

    @abstractmethod
    async def list_videos(
        self,
        skip: int = 0,
        limit: int = 50,
        status: Optional[str] = None,
        search: Optional[str] = None,
        owner_username: Optional[str] = None,
        include_unowned: bool = False,
        include_hidden: bool = False,
        only_hidden: bool = False,
        exclude_source: Optional[str] = None,
    ) -> Tuple[List[Dict[str, Any]], int]:
        """List videos with pagination and search filter, returning (items, total_count)."""
        ...

    @abstractmethod
    async def upsert_drive_video(
        self,
        drive_file_id: str,
        title: str,
        file_size_bytes: int,
        poster_url: Optional[str] = None,
        assigned_video_id: Optional[str] = None,
        folder_path: Optional[str] = None,
        owner_username: Optional[str] = None,
        drive_account_email: Optional[str] = None,
        drive_account_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Atomically upsert a video from Google Drive."""
        ...

    @abstractmethod
    async def create_video(self, doc: Dict[str, Any]) -> Dict[str, Any]:
        """Insert a new video record."""
        ...

    @abstractmethod
    async def update_video(
        self, video_id: str, updates: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        """Update existing video record."""
        ...

    @abstractmethod
    async def delete_video(self, video_id: str) -> bool:
        """Delete a video record by video_id."""
        ...

    @abstractmethod
    async def get_user_by_username(self, username: str) -> Optional[Dict[str, Any]]:
        """Fetch user by username."""
        ...

    @abstractmethod
    async def save_user(self, user_doc: Dict[str, Any]) -> Dict[str, Any]:
        """Insert or replace a user document."""
        ...

    @abstractmethod
    async def list_users(self) -> List[Dict[str, Any]]:
        """List all persisted user documents."""
        ...

    @abstractmethod
    async def delete_user(self, username: str) -> bool:
        """Delete a user document by username."""
        ...

    @abstractmethod
    async def get_setting(self, key: str) -> Optional[Dict[str, Any]]:
        """Fetch setting document by key."""
        ...

    @abstractmethod
    async def save_setting(self, key: str, value: Dict[str, Any]) -> Dict[str, Any]:
        """Save setting document by key."""
        ...

    async def update_setting_fields(
        self,
        key: str,
        set_fields: Optional[Dict[str, Any]] = None,
        unset_fields: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """Atomically patch individual fields on a setting document."""
        current = dict((await self.get_setting(key)) or {})
        if set_fields:
            for k, v in set_fields.items():
                if "." in k:
                    root_k, sub_k = k.split(".", 1)
                    nested = dict(current.get(root_k) or {}) if isinstance(current.get(root_k), dict) else {}
                    nested[sub_k] = v
                    current[root_k] = nested
                else:
                    current[k] = v
        if unset_fields:
            for k in unset_fields:
                if "." in k:
                    root_k, sub_k = k.split(".", 1)
                    if isinstance(current.get(root_k), dict):
                        nested = dict(current[root_k])
                        nested.pop(sub_k, None)
                        current[root_k] = nested
                else:
                    current.pop(k, None)
        return await self.save_setting(key, current)


# =====================================================================
# In-Memory Repository (Default for Testing & Zero-Dep Deployments)
# =====================================================================
class InMemoryMediaRepository(AbstractMediaRepository):
    """Pure in-memory repository for tests and lightweight local operation."""

    def __init__(self):
        self._videos: Dict[str, Dict[str, Any]] = {}
        self._drive_index: Dict[str, str] = {}  # drive_file_id -> video_id
        self._users: Dict[str, Dict[str, Any]] = {}
        self._settings: Dict[str, Dict[str, Any]] = {}
        self._lock = asyncio.Lock()

    async def get_by_id(self, video_id: str) -> Optional[Dict[str, Any]]:
        async with self._lock:
            doc = self._videos.get(video_id)
            return dict(doc) if doc else None

    async def get_by_drive_id(
        self, drive_file_id: str, owner_username: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        async with self._lock:
            vid = self._drive_index.get(f"{owner_username or ''}:{drive_file_id}")
            if not vid and owner_username is None:
                vid = self._drive_index.get(drive_file_id)
            if not vid and owner_username == settings.ADMIN_USERNAME:
                legacy_vid = self._drive_index.get(f":{drive_file_id}") or self._drive_index.get(drive_file_id)
                if legacy_vid and legacy_vid in self._videos:
                    legacy_doc = self._videos[legacy_vid]
                    if not (legacy_doc.get("owner_username") or ""):
                        vid = legacy_vid
            if vid and vid in self._videos:
                return dict(self._videos[vid])
            return None

    async def list_videos(
        self,
        skip: int = 0,
        limit: int = 50,
        status: Optional[str] = None,
        search: Optional[str] = None,
        owner_username: Optional[str] = None,
        include_unowned: bool = False,
        include_hidden: bool = False,
        only_hidden: bool = False,
        exclude_source: Optional[str] = None,
    ) -> Tuple[List[Dict[str, Any]], int]:
        async with self._lock:
            items = list(self._videos.values())

            if owner_username is not None:
                items = [
                    v
                    for v in items
                    if (v.get("owner_username") or "") == owner_username
                    or (include_unowned and not (v.get("owner_username") or ""))
                ]

            if only_hidden:
                items = [v for v in items if bool(v.get("is_hidden"))]
            elif not include_hidden:
                items = [v for v in items if not bool(v.get("is_hidden"))]

            if exclude_source:
                ex_src = exclude_source.strip().upper()
                items = [v for v in items if str(v.get("source") or "").upper() != ex_src]

            # Filter by status
            if status:
                items = [v for v in items if v.get("status") == status]

            # Filter by search
            if search:
                pattern = re.compile(re.escape(search), re.IGNORECASE)
                items = [v for v in items if pattern.search(v.get("title", ""))]

            # Sort by created_at descending (normalize datetime vs ISO string)
            def _created_sort_key(x: Dict[str, Any]) -> str:
                val = x.get("created_at")
                if isinstance(val, datetime):
                    return val.isoformat()
                return str(val or "").replace(" ", "T", 1)

            items.sort(key=_created_sort_key, reverse=True)

            total = len(items)
            sliced = items[skip : skip + limit]
            return [dict(x) for x in sliced], total

    async def upsert_drive_video(
        self,
        drive_file_id: str,
        title: str,
        file_size_bytes: int,
        poster_url: Optional[str] = None,
        assigned_video_id: Optional[str] = None,
        folder_path: Optional[str] = None,
        owner_username: Optional[str] = None,
        drive_account_email: Optional[str] = None,
        drive_account_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        async with self._lock:
            now = datetime.utcnow()
            idx_key = f"{owner_username or ''}:{drive_file_id}"
            vid = self._drive_index.get(idx_key) or (
                self._drive_index.get(drive_file_id) if owner_username is None else None
            )
            if not vid and owner_username == settings.ADMIN_USERNAME:
                legacy_vid = self._drive_index.get(f":{drive_file_id}") or self._drive_index.get(drive_file_id)
                if legacy_vid and legacy_vid in self._videos and not (self._videos[legacy_vid].get("owner_username") or ""):
                    vid = legacy_vid
            if vid and vid in self._videos:
                doc = self._videos[vid]
                doc["title"] = title
                doc["file_size_bytes"] = file_size_bytes
                doc["source"] = doc.get("source") or "GDRIVE"
                doc["updated_at"] = now
                if owner_username and not (doc.get("owner_username") or ""):
                    doc["owner_username"] = owner_username
                    self._drive_index[idx_key] = vid
                if doc.get("status") == "FAILED" and not doc.get("local_path"):
                    doc["status"] = "REMOTE_ONLY"
                if poster_url:
                    doc["poster_url"] = poster_url
                if folder_path is not None:
                    doc["folder_path"] = folder_path
                if drive_account_email is not None:
                    doc["drive_account_email"] = drive_account_email
                if drive_account_id is not None:
                    doc["drive_account_id"] = drive_account_id
                return dict(doc)

            new_vid = assigned_video_id or str(uuid.uuid4())
            new_doc: Dict[str, Any] = {
                "video_id": new_vid,
                "title": title,
                "source": "GDRIVE",
                "drive_file_id": drive_file_id,
                "drive_account_email": drive_account_email,
                "drive_account_id": drive_account_id,
                "owner_username": owner_username or "",
                "file_size_bytes": file_size_bytes,
                "status": "REMOTE_ONLY",
                "duration_seconds": 0.0,
                "last_position_seconds": 0.0,
                "watched": False,
                "folder_path": folder_path or "",
                "is_favorite": False,
                "watch_later": False,
                "is_hidden": True,
                "poster_url": poster_url,
                "preview_url": None,
                "audio_tracks": [],
                "subtitle_tracks": [],
                "created_at": now,
                "updated_at": now,
            }
            self._videos[new_vid] = new_doc
            self._drive_index[idx_key] = new_vid
            return dict(new_doc)

    async def create_video(self, doc: Dict[str, Any]) -> Dict[str, Any]:
        async with self._lock:
            doc_copy = dict(doc)
            if "video_id" not in doc_copy:
                doc_copy["video_id"] = str(uuid.uuid4())
            vid = doc_copy["video_id"]
            if "created_at" not in doc_copy:
                doc_copy["created_at"] = datetime.utcnow()
            if "updated_at" not in doc_copy:
                doc_copy["updated_at"] = datetime.utcnow()

            self._videos[vid] = doc_copy
            if doc_copy.get("drive_file_id"):
                idx_key = f"{doc_copy.get('owner_username') or ''}:{doc_copy['drive_file_id']}"
                self._drive_index[idx_key] = vid
            return dict(doc_copy)

    async def update_video(
        self, video_id: str, updates: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        async with self._lock:
            if video_id not in self._videos:
                return None
            doc = self._videos[video_id]
            doc.update(updates)
            doc["updated_at"] = datetime.utcnow()
            return dict(doc)

    async def delete_video(self, video_id: str) -> bool:
        async with self._lock:
            if video_id in self._videos:
                doc = self._videos.pop(video_id)
                did = doc.get("drive_file_id")
                if did:
                    self._drive_index.pop(f"{doc.get('owner_username') or ''}:{did}", None)
                    self._drive_index.pop(did, None)
                return True
            return False

    async def get_user_by_username(self, username: str) -> Optional[Dict[str, Any]]:
        async with self._lock:
            user = self._users.get(username)
            return dict(user) if user else None

    async def save_user(self, user_doc: Dict[str, Any]) -> Dict[str, Any]:
        async with self._lock:
            doc = dict(user_doc)
            username = doc["username"]
            self._users[username] = doc
            return dict(doc)

    async def list_users(self) -> List[Dict[str, Any]]:
        async with self._lock:
            return [
                dict(u)
                for u in sorted(self._users.values(), key=lambda x: str(x.get("username") or "").lower())
            ]

    async def delete_user(self, username: str) -> bool:
        async with self._lock:
            return self._users.pop(username, None) is not None

    async def get_setting(self, key: str) -> Optional[Dict[str, Any]]:
        async with self._lock:
            val = self._settings.get(key)
            return dict(val) if val else None

    async def save_setting(self, key: str, value: Dict[str, Any]) -> Dict[str, Any]:
        async with self._lock:
            val = dict(value)
            val["_id"] = key
            val["updated_at"] = datetime.utcnow()
            self._settings[key] = val
            return dict(val)


# =====================================================================
# MongoDB / Motor Repository Implementation
# =====================================================================
class MongoMediaRepository(AbstractMediaRepository):
    """Production repository implementation using MongoDB and Motor."""

    def __init__(self, database: AsyncIOMotorDatabase):
        self.db = database

    @property
    def videos_col(self) -> AsyncIOMotorCollection:
        return self.db["videos"]

    @property
    def users_col(self) -> AsyncIOMotorCollection:
        return self.db["users"]

    @property
    def settings_col(self) -> AsyncIOMotorCollection:
        return self.db["settings"]

    async def get_by_id(self, video_id: str) -> Optional[Dict[str, Any]]:
        return await self.videos_col.find_one({"video_id": video_id}, {"_id": 0})

    async def get_by_drive_id(
        self, drive_file_id: str, owner_username: Optional[str] = None
    ) -> Optional[Dict[str, Any]]:
        query: Dict[str, Any] = {"drive_file_id": drive_file_id}
        if owner_username is not None:
            query["owner_username"] = owner_username
        doc = await self.videos_col.find_one(query, {"_id": 0})
        if doc is None and owner_username == settings.ADMIN_USERNAME:
            doc = await self.videos_col.find_one(
                {
                    "drive_file_id": drive_file_id,
                    "$or": [
                        {"owner_username": ""},
                        {"owner_username": None},
                        {"owner_username": {"$exists": False}},
                    ],
                },
                {"_id": 0},
            )
        return doc

    async def list_videos(
        self,
        skip: int = 0,
        limit: int = 50,
        status: Optional[str] = None,
        search: Optional[str] = None,
        owner_username: Optional[str] = None,
        include_unowned: bool = False,
        include_hidden: bool = False,
        only_hidden: bool = False,
        exclude_source: Optional[str] = None,
    ) -> Tuple[List[Dict[str, Any]], int]:
        clauses: List[Dict[str, Any]] = []
        if owner_username is not None:
            if include_unowned:
                clauses.append(
                    {
                        "$or": [
                            {"owner_username": owner_username},
                            {"owner_username": {"$in": ["", None]}},
                            {"owner_username": {"$exists": False}},
                        ]
                    }
                )
            else:
                clauses.append({"owner_username": owner_username})
        if only_hidden:
            clauses.append({"is_hidden": True})
        elif not include_hidden:
            clauses.append({"is_hidden": {"$ne": True}})
        if exclude_source:
            clauses.append({"source": {"$ne": exclude_source.strip().upper()}})
        if status:
            clauses.append({"status": status})
        if search:
            safe_search = re.escape(search.strip())
            clauses.append({"title": {"$regex": safe_search, "$options": "i"}})

        query: Dict[str, Any] = (
            clauses[0]
            if len(clauses) == 1
            else ({"$and": clauses} if len(clauses) > 1 else {})
        )

        total = await self.videos_col.count_documents(query)
        cursor = self.videos_col.find(query, {"_id": 0}).sort("created_at", -1).skip(skip).limit(limit)
        items = await cursor.to_list(length=limit)
        return items, total

    async def upsert_drive_video(
        self,
        drive_file_id: str,
        title: str,
        file_size_bytes: int,
        poster_url: Optional[str] = None,
        assigned_video_id: Optional[str] = None,
        folder_path: Optional[str] = None,
        owner_username: Optional[str] = None,
        drive_account_email: Optional[str] = None,
        drive_account_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        now = datetime.utcnow()
        video_id = assigned_video_id or str(uuid.uuid4())
        set_fields: Dict[str, Any] = {
            "title": title,
            "file_size_bytes": file_size_bytes,
            "updated_at": now,
        }
        if poster_url:
            set_fields["poster_url"] = poster_url
        if folder_path is not None:
            set_fields["folder_path"] = folder_path
        if drive_account_email is not None:
            set_fields["drive_account_email"] = drive_account_email
        if drive_account_id is not None:
            set_fields["drive_account_id"] = drive_account_id

        set_on_insert: Dict[str, Any] = {
            "video_id": video_id,
            "source": "GDRIVE",
            "drive_file_id": drive_file_id,
            "owner_username": owner_username or "",
            "status": "REMOTE_ONLY",
            "duration_seconds": 0.0,
            "last_position_seconds": 0.0,
            "watched": False,
            "is_favorite": False,
            "watch_later": False,
            "is_hidden": True,
            "created_at": now,
        }

        existing = await self.get_by_drive_id(drive_file_id, owner_username=owner_username)
        if existing is not None:
            if owner_username and not (existing.get("owner_username") or ""):
                set_fields["owner_username"] = owner_username
            if existing.get("status") == "FAILED" and not existing.get("local_path"):
                set_fields["status"] = "REMOTE_ONLY"
            set_fields.setdefault("source", existing.get("source") or "GDRIVE")
            await self.videos_col.update_one(
                {"video_id": existing["video_id"]},
                {"$set": set_fields},
            )
            return await self.videos_col.find_one({"video_id": existing["video_id"]}, {"_id": 0})

        new_doc = {**set_on_insert, **set_fields}
        try:
            await self.videos_col.insert_one(dict(new_doc))
        except Exception:
            # Fallback if a legacy single-field drive_file_id unique index exists
            existing_any = await self.videos_col.find_one({"drive_file_id": drive_file_id}, {"_id": 0})
            if existing_any and (
                owner_username is None
                or (existing_any.get("owner_username") or "") in ("", owner_username)
            ):
                if owner_username and not (existing_any.get("owner_username") or ""):
                    set_fields["owner_username"] = owner_username
                await self.videos_col.update_one(
                    {"video_id": existing_any["video_id"]},
                    {"$set": set_fields},
                )
                return await self.videos_col.find_one({"video_id": existing_any["video_id"]}, {"_id": 0})
            raise
        return await self.videos_col.find_one({"video_id": video_id}, {"_id": 0})

    async def create_video(self, doc: Dict[str, Any]) -> Dict[str, Any]:
        doc_copy = dict(doc)
        if "video_id" not in doc_copy:
            doc_copy["video_id"] = str(uuid.uuid4())
        doc_copy.pop("_id", None)
        await self.videos_col.insert_one(doc_copy)
        doc_copy.pop("_id", None)
        return doc_copy

    async def update_video(
        self, video_id: str, updates: Dict[str, Any]
    ) -> Optional[Dict[str, Any]]:
        clean_updates = dict(updates)
        clean_updates["updated_at"] = datetime.utcnow()
        await self.videos_col.update_one({"video_id": video_id}, {"$set": clean_updates})
        return await self.get_by_id(video_id)

    async def delete_video(self, video_id: str) -> bool:
        res = await self.videos_col.delete_one({"video_id": video_id})
        return res.deleted_count > 0

    async def get_user_by_username(self, username: str) -> Optional[Dict[str, Any]]:
        return await self.users_col.find_one({"username": username}, {"_id": 0})

    async def save_user(self, user_doc: Dict[str, Any]) -> Dict[str, Any]:
        doc_to_save = dict(user_doc)
        username = doc_to_save["username"]
        await self.users_col.replace_one({"username": username}, doc_to_save, upsert=True)
        return doc_to_save

    async def list_users(self) -> List[Dict[str, Any]]:
        cursor = self.users_col.find({}, {"_id": 0}).sort("username", 1)
        return await cursor.to_list(length=500)

    async def delete_user(self, username: str) -> bool:
        res = await self.users_col.delete_one({"username": username})
        return res.deleted_count > 0

    async def get_setting(self, key: str) -> Optional[Dict[str, Any]]:
        return await self.settings_col.find_one({"_id": key})

    async def save_setting(self, key: str, value: Dict[str, Any]) -> Dict[str, Any]:
        doc_to_save = dict(value)
        doc_to_save["_id"] = key
        doc_to_save["updated_at"] = datetime.utcnow()
        await self.settings_col.replace_one({"_id": key}, doc_to_save, upsert=True)
        return doc_to_save

    async def update_setting_fields(
        self,
        key: str,
        set_fields: Optional[Dict[str, Any]] = None,
        unset_fields: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        update_doc: Dict[str, Any] = {"$set": {"updated_at": datetime.utcnow()}}
        if set_fields:
            update_doc["$set"].update(set_fields)
        if unset_fields:
            update_doc["$unset"] = {k: "" for k in unset_fields}
        await self.settings_col.update_one({"_id": key}, update_doc, upsert=True)
        return (await self.get_setting(key)) or {"_id": key}


# Global active repository instance
_active_repository: Optional[AbstractMediaRepository] = None


def get_repository() -> AbstractMediaRepository:
    """Retrieve the globally active repository, defaulting to InMemoryMediaRepository."""
    global _active_repository
    if _active_repository is None:
        _active_repository = InMemoryMediaRepository()
    return _active_repository


def set_repository(repo: AbstractMediaRepository) -> None:
    """Explicitly set the active repository."""
    global _active_repository
    _active_repository = repo


# =====================================================================
# Backwards-Compatible Legacy Functions & Mongo Connections
# =====================================================================
def get_db() -> AsyncIOMotorDatabase:
    if db is None:
        raise RuntimeError("Database not initialized. Call init_db() first.")
    return db


def get_videos_collection() -> AsyncIOMotorCollection:
    return get_db()["videos"]


def get_users_collection() -> AsyncIOMotorCollection:
    return get_db()["users"]


def get_settings_collection() -> AsyncIOMotorCollection:
    return get_db()["settings"]


async def get_drive_config_from_db(username: Optional[str] = None) -> Optional[Dict[str, Any]]:
    repo = get_repository()
    if username:
        cfg = await repo.get_setting(f"drive_config:{username}")
        if cfg is not None or username != settings.ADMIN_USERNAME:
            return cfg
    return await repo.get_setting("drive_config")


async def save_drive_config_to_db(config: Dict[str, Any], username: Optional[str] = None) -> Dict[str, Any]:
    repo = get_repository()
    key = f"drive_config:{username}" if username else "drive_config"
    return await repo.save_setting(key, config)


async def init_db():
    global client, db
    is_srv = settings.MONGODB_URL.startswith("mongodb+srv://")
    client_kwargs: Dict[str, Any] = {
        "serverSelectionTimeoutMS": 10000 if is_srv else 3000,
        "maxPoolSize": 50,
        "minPoolSize": 5,
    }
    if is_srv:
        try:
            import certifi
            client_kwargs["tlsCAFile"] = certifi.where()
        except ImportError:
            pass

    last_err: Optional[Exception] = None
    max_attempts = 5
    for attempt in range(1, max_attempts + 1):
        candidate_client = None
        try:
            candidate_client = AsyncIOMotorClient(settings.MONGODB_URL, **client_kwargs)
            await candidate_client.admin.command("ping")
            candidate_db = candidate_client[settings.DATABASE_NAME]
            client = candidate_client
            candidate_client = None
            db = candidate_db
            set_repository(MongoMediaRepository(db))
            print(f"[Database] Connected to MongoDB ({settings.DATABASE_NAME})")

            # Initialize indexes
            videos_col = db["videos"]
            await videos_col.create_index("video_id", unique=True)
            expected_filter = {"drive_file_id": {"$type": "string"}}
            try:
                indexes = await videos_col.index_information()
                for name, index in indexes.items():
                    if list(index.get("key", [])) == [("drive_file_id", 1)] and index.get("unique"):
                        await videos_col.drop_index(name)
                await videos_col.create_index(
                    [("owner_username", 1), ("drive_file_id", 1)],
                    unique=True,
                    partialFilterExpression=expected_filter,
                )
                await videos_col.create_index("status")
                await videos_col.create_index("created_at")
                await videos_col.create_index("owner_username")
                await videos_col.create_index([("owner_username", 1), ("status", 1)])
                await videos_col.create_index([("owner_username", 1), ("created_at", -1)])
                users_col = db["users"]
                await users_col.create_index("username", unique=True)
            except Exception as e:
                print(f"[Database] Notice: Index check skipped: {e}")
            return
        except Exception as e:
            last_err = e
            if candidate_client is not None:
                try:
                    candidate_client.close()
                except Exception:
                    pass
            client = None
            db = None
            if attempt < max_attempts:
                print(f"[Database] MongoDB connection attempt {attempt}/{max_attempts} failed: {e}; retrying in 1.5s...")
                await asyncio.sleep(1.5)

    raise RuntimeError(f"MongoDB connection failed ({settings.DATABASE_NAME}): {last_err}")


async def close_db():
    global client, db
    if client:
        client.close()
    client = None
    db = None


async def list_videos(
    status: Optional[str] = None, search: Optional[str] = None
) -> List[Dict[str, Any]]:
    repo = get_repository()
    items, _ = await repo.list_videos(skip=0, limit=1000, status=status, search=search)
    return items


async def get_video(video_id: str) -> Optional[Dict[str, Any]]:
    repo = get_repository()
    return await repo.get_by_id(video_id)


async def get_video_by_drive_id(
    drive_file_id: str, owner_username: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    repo = get_repository()
    return await repo.get_by_drive_id(drive_file_id, owner_username=owner_username)


async def upsert_drive_video(
    drive_file_id: str,
    title: str,
    file_size_bytes: int,
    poster_url: Optional[str] = None,
    assigned_video_id: Optional[str] = None,
    folder_path: Optional[str] = None,
    owner_username: Optional[str] = None,
    drive_account_email: Optional[str] = None,
    drive_account_id: Optional[str] = None,
) -> Dict[str, Any]:
    repo = get_repository()
    return await repo.upsert_drive_video(
        drive_file_id=drive_file_id,
        title=title,
        file_size_bytes=file_size_bytes,
        poster_url=poster_url,
        assigned_video_id=assigned_video_id,
        folder_path=folder_path,
        owner_username=owner_username,
        drive_account_email=drive_account_email,
        drive_account_id=drive_account_id,
    )


async def create_url_video(url: str, title: Optional[str] = None) -> Dict[str, Any]:
    repo = get_repository()
    parsed_path = urlparse(url).path
    raw_filename = unquote(parsed_path.split("/")[-1]) if parsed_path else ""
    default_title = Path(raw_filename).stem if raw_filename else "External Video"
    clean_title = (title or default_title or "External Video").strip()
    new_video = VideoModel(
        title=clean_title,
        source="URL",
        url=url,
        file_size_bytes=0,
        status="DOWNLOADING",
    )
    doc = new_video.model_dump()
    return await repo.create_video(doc)


async def create_local_scanned_video(file_path: Path) -> Dict[str, Any]:
    repo = get_repository()
    clean_title = file_path.stem
    size_bytes = file_path.stat().st_size if file_path.exists() else 0
    new_video = VideoModel(
        title=clean_title,
        source="LOCAL",
        local_path=str(file_path),
        file_size_bytes=size_bytes,
        status="READY",
    )
    doc = new_video.model_dump()
    return await repo.create_video(doc)


async def update_video(video_id: str, update_data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    repo = get_repository()
    return await repo.update_video(video_id, update_data)


async def delete_video(video_id: str) -> bool:
    repo = get_repository()
    return await repo.delete_video(video_id)


async def reconcile_stale_jobs():
    return None
