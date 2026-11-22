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
    url: Optional[str] = None
    file_size_bytes: int = 0
    local_path: Optional[str] = None
    status: str = "REMOTE_ONLY"  # "REMOTE_ONLY", "DOWNLOADING", "PROCESSING", "LOCAL_READY", "READY", "FAILED"
    duration_seconds: float = 0.0
    poster_url: Optional[str] = None
    preview_url: Optional[str] = None
    vtt_url: Optional[str] = None
    subtitles_url: Optional[str] = None
    renditions: Dict[str, Any] = Field(default_factory=dict)
    audio_tracks: List[Dict[str, Any]] = Field(default_factory=list)
    subtitle_tracks: List[Dict[str, Any]] = Field(default_factory=list)
    processing_info: Optional[Dict[str, Any]] = None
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
    async def get_by_drive_id(self, drive_file_id: str) -> Optional[Dict[str, Any]]:
        """Retrieve video document by its Google Drive file ID."""
        ...

    @abstractmethod
    async def list_videos(
        self,
        skip: int = 0,
        limit: int = 50,
        status: Optional[str] = None,
        search: Optional[str] = None,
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
    async def get_setting(self, key: str) -> Optional[Dict[str, Any]]:
        """Fetch setting document by key."""
        ...

    @abstractmethod
    async def save_setting(self, key: str, value: Dict[str, Any]) -> Dict[str, Any]:
        """Save setting document by key."""
        ...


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

    async def get_by_drive_id(self, drive_file_id: str) -> Optional[Dict[str, Any]]:
        async with self._lock:
            vid = self._drive_index.get(drive_file_id)
            if vid and vid in self._videos:
                return dict(self._videos[vid])
            return None

    async def list_videos(
        self,
        skip: int = 0,
        limit: int = 50,
        status: Optional[str] = None,
        search: Optional[str] = None,
    ) -> Tuple[List[Dict[str, Any]], int]:
        async with self._lock:
            items = list(self._videos.values())

            # Filter by status
            if status:
                items = [v for v in items if v.get("status") == status]

            # Filter by search
            if search:
                pattern = re.compile(re.escape(search), re.IGNORECASE)
                items = [v for v in items if pattern.search(v.get("title", ""))]

            # Sort by created_at descending
            items.sort(
                key=lambda x: str(x.get("created_at", "")),
                reverse=True,
            )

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
    ) -> Dict[str, Any]:
        async with self._lock:
            now = datetime.utcnow()
            vid = self._drive_index.get(drive_file_id)
            if vid and vid in self._videos:
                doc = self._videos[vid]
                doc["title"] = title
                doc["file_size_bytes"] = file_size_bytes
                doc["updated_at"] = now
                if poster_url:
                    doc["poster_url"] = poster_url
                return dict(doc)

            new_vid = assigned_video_id or str(uuid.uuid4())
            new_doc: Dict[str, Any] = {
                "video_id": new_vid,
                "title": title,
                "source": "GDRIVE",
                "drive_file_id": drive_file_id,
                "file_size_bytes": file_size_bytes,
                "status": "REMOTE_ONLY",
                "duration_seconds": 0.0,
                "poster_url": poster_url,
                "preview_url": None,
                "audio_tracks": [],
                "subtitle_tracks": [],
                "created_at": now,
                "updated_at": now,
            }
            self._videos[new_vid] = new_doc
            self._drive_index[drive_file_id] = new_vid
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
                self._drive_index[doc_copy["drive_file_id"]] = vid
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
                if doc.get("drive_file_id") in self._drive_index:
                    del self._drive_index[doc["drive_file_id"]]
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

    async def get_by_drive_id(self, drive_file_id: str) -> Optional[Dict[str, Any]]:
        return await self.videos_col.find_one({"drive_file_id": drive_file_id}, {"_id": 0})

    async def list_videos(
        self,
        skip: int = 0,
        limit: int = 50,
        status: Optional[str] = None,
        search: Optional[str] = None,
    ) -> Tuple[List[Dict[str, Any]], int]:
        query: Dict[str, Any] = {}
        if status:
            query["status"] = status
        if search:
            safe_search = re.escape(search.strip())
            query["title"] = {"$regex": safe_search, "$options": "i"}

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

        set_on_insert: Dict[str, Any] = {
            "video_id": video_id,
            "source": "GDRIVE",
            "drive_file_id": drive_file_id,
            "status": "REMOTE_ONLY",
            "duration_seconds": 0.0,
            "created_at": now,
        }

        await self.videos_col.update_one(
            {"drive_file_id": drive_file_id},
            {"$set": set_fields, "$setOnInsert": set_on_insert},
            upsert=True,
        )
        return await self.videos_col.find_one({"drive_file_id": drive_file_id}, {"_id": 0})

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
        updates["updated_at"] = datetime.utcnow()
        await self.videos_col.update_one({"video_id": video_id}, {"$set": updates})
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

    async def get_setting(self, key: str) -> Optional[Dict[str, Any]]:
        return await self.settings_col.find_one({"_id": key})

    async def save_setting(self, key: str, value: Dict[str, Any]) -> Dict[str, Any]:
        doc_to_save = dict(value)
        doc_to_save["_id"] = key
        doc_to_save["updated_at"] = datetime.utcnow()
        await self.settings_col.replace_one({"_id": key}, doc_to_save, upsert=True)
        return doc_to_save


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


async def get_drive_config_from_db() -> Optional[Dict[str, Any]]:
    repo = get_repository()
    return await repo.get_setting("drive_config")


async def save_drive_config_to_db(config: Dict[str, Any]) -> Dict[str, Any]:
    repo = get_repository()
    return await repo.save_setting("drive_config", config)


async def init_db():
    global client, db
    try:
        client = AsyncIOMotorClient(
            settings.MONGODB_URL,
            serverSelectionTimeoutMS=2000,
            maxPoolSize=50,
            minPoolSize=5,
        )
        db = client[settings.DATABASE_NAME]
        set_repository(MongoMediaRepository(db))

        # Initialize indexes
        videos_col = db["videos"]
        await videos_col.create_index("video_id", unique=True)
        expected_filter = {"drive_file_id": {"$type": "string"}}
        try:
            indexes = await videos_col.index_information()
            for name, index in indexes.items():
                if list(index.get("key", [])) == [("drive_file_id", 1)] and index.get("unique"):
                    if index.get("partialFilterExpression") != expected_filter:
                        raise RuntimeError(
                            f"Incompatible unique Drive index {name}: drive_file_id must be unique only for strings"
                        )
            await videos_col.create_index(
                "drive_file_id", unique=True, partialFilterExpression=expected_filter
            )
            await videos_col.create_index("status")
            await videos_col.create_index("created_at")
            users_col = db["users"]
            await users_col.create_index("username", unique=True)
        except Exception as e:
            print(f"[Database] Notice: Index check skipped: {e}")
    except Exception as e:
        print(f"[Database] MongoDB unavailable, using in-memory repository: {e}")
        set_repository(InMemoryMediaRepository())


async def close_db():
    global client
    if client:
        client.close()


async def list_videos(
    status: Optional[str] = None, search: Optional[str] = None
) -> List[Dict[str, Any]]:
    repo = get_repository()
    items, _ = await repo.list_videos(skip=0, limit=1000, status=status, search=search)
    return items


async def get_video(video_id: str) -> Optional[Dict[str, Any]]:
    repo = get_repository()
    return await repo.get_by_id(video_id)


async def get_video_by_drive_id(drive_file_id: str) -> Optional[Dict[str, Any]]:
    repo = get_repository()
    return await repo.get_by_drive_id(drive_file_id)


async def upsert_drive_video(
    drive_file_id: str,
    title: str,
    file_size_bytes: int,
    poster_url: Optional[str] = None,
    assigned_video_id: Optional[str] = None,
) -> Dict[str, Any]:
    repo = get_repository()
    return await repo.upsert_drive_video(
        drive_file_id=drive_file_id,
        title=title,
        file_size_bytes=file_size_bytes,
        poster_url=poster_url,
        assigned_video_id=assigned_video_id,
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
