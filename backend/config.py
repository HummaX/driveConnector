"""Modern Pydantic Settings configuration for driveConnector."""

import os
from pathlib import Path
import shutil
from typing import Any, Dict, List, Optional
from urllib.parse import unquote, urlsplit

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings with environment variable loading and sensible defaults."""

    # Server Configuration
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    ENVIRONMENT: str = "development"
    LOG_LEVEL: str = "INFO"

    # Database Configuration (MongoDB)
    MONGODB_URL: str = "mongodb://localhost:27017/media_db"
    DATABASE_NAME: str = "media_db"

    # Mongo Express Web UI
    MONGO_EXPRESS_BIND: str = "127.0.0.1"
    MONGO_EXPRESS_PORT: int = 8081
    MONGO_EXPRESS_USER: str = "admin"
    MONGO_EXPRESS_PASS: str = ""

    # Storage Paths
    STORAGE_DIR: str = "./storage"

    # Authentication & JWT
    DISABLE_AUTH: bool = False
    ALLOW_PUBLIC_REGISTRATION: bool = False
    TRUST_CF_CONNECTING_IP: bool = False
    ALLOW_AUTO_CATALOG_RESET: bool = False
    REQUIRE_WEB_CODE: bool = False
    JWT_SECRET_KEY: str = "development-secret-key-at-least-32-characters-long"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    SIGNED_MEDIA_URL_TTL_SECONDS: int = 900
    CSRF_ENFORCE_COOKIE_AUTH: bool = True
    ADMIN_USERNAME: str = "admin"
    ADMIN_DEFAULT_PASSWORD: str = "admin123"
    ENABLE_EXTERNAL_URLS: bool = True
    MAX_URL_DOWNLOAD_BYTES: int = 25 * 1024 * 1024 * 1024  # 25 GB safety cap

    # Observability
    LOG_FORMAT: str = "text"
    SENTRY_DSN: str = ""

    # Process & Worker Governance Hints
    MAX_CONCURRENT_FFMPEG: int = 4
    MIN_FREE_DISK_BYTES: int = 1024 * 1024 * 1024  # 1 GB minimum floor
    PROCESSING_DISK_RATIO: float = 0.90
    RESERVED_DISK_RATIO: float = 0.10
    RESERVED_CPU_CORES: int = 1
    FFMPEG_THREADS: Optional[int] = None
    PROCESSING_CPU_RATIO: float = 0.90
    WHISPER_CPU_RATIO: float = 0.90

    # RAM Profile Estimates
    TOTAL_RAM_GB: float = 32.0
    RESERVED_RAM_RATIO: float = 0.10
    PROCESSING_RAM_RATIO: float = 0.90
    CLOUD_PIPELINE_RAM_RATIO: float = 0.90
    WHISPER_RAM_RATIO: float = 0.30
    FFMPEG_RAM_RATIO: float = 0.30
    STREAM_BUFFER_RAM_RATIO: float = 0.15
    DOWNLOAD_BUFFER_RAM_RATIO: float = 0.15

    # Buffer & Streaming Sizing
    STREAM_CHUNK_SIZE_BYTES: int = 4 * 1024 * 1024       # 4 MB read chunks
    STREAM_BURST_CHUNK_SIZE_BYTES: int = 16 * 1024 * 1024 # 16 MB burst chunk
    DOWNLOAD_CHUNK_SIZE_BYTES: int = 8 * 1024 * 1024     # 8 MB download chunks

    # CORS
    CORS_ORIGINS: List[str] = ["*"]

    # Google Drive API Configuration
    GOOGLE_API_KEY: str = ""
    GOOGLE_CREDENTIALS_FILE: str = "credentials.json"
    GOOGLE_TOKEN_FILE: str = "token.json"
    GOOGLE_DRIVE_FOLDER_ID: str = ""
    GOOGLE_OAUTH_CLIENT_ID: str = ""
    GOOGLE_OAUTH_CLIENT_SECRET: str = ""
    GOOGLE_OAUTH_REDIRECT_URI: str = ""
    GOOGLE_OAUTH_CLIENT_SECRET_FILE: str = ""

    # Ingestion Mock Toggle
    ENABLE_DRIVE_MOCK: bool = False

    # Redis durable job queue & live transfer events (empty URL = in-process fallback)
    REDIS_URL: str = ""
    REDIS_WORKER_CONCURRENCY: int = 4

    # VPN-Isolated Discover Engine, RAM-Backed HLS & Animated WebP Sprites
    TORRENT_CLIENT_URL: str = Field(default="", validation_alias=AliasChoices("TORRENT_CLIENT_URL", "QBITTORRENT_URL"))
    TORRENT_DOWNLOAD_DIR: str = Field(
        default="/downloads",
        validation_alias=AliasChoices("TORRENT_DOWNLOAD_DIR", "QBITTORRENT_DOWNLOAD_DIR"),
    )
    STREAM_ENGINE_URL: str = Field(
        default="http://127.0.0.1:11470",
        validation_alias=AliasChoices("STREAM_ENGINE_URL", "STREMIO_SERVER_URL"),
    )
    STREAM_PROVIDER_URL: str = Field(
        default="https://torrentio.strem.fun",
        validation_alias=AliasChoices("STREAM_PROVIDER_URL", "STREMIO_ADDON_URL"),
    )
    CATALOG_PROVIDER_URL: str = Field(
        default="https://v3-cinemeta.strem.io",
        validation_alias=AliasChoices("CATALOG_PROVIDER_URL", "STREMIO_CATALOG_URL"),
    )
    TMDB_API_KEY: str = ""
    OPENSUBTITLES_API_KEY: str = ""
    OPENSUBTITLES_ADDON_URL: str = "https://opensubtitles-v3.strem.io"
    REQUIRE_VPN_FOR_DISCOVER: bool = Field(
        default=True,
        validation_alias=AliasChoices("REQUIRE_VPN_FOR_DISCOVER", "REQUIRE_VPN_FOR_STREMIO"),
    )
    GLUETUN_CONTROL_URL: str = "http://127.0.0.1:8001"
    GLUETUN_API_KEY: str = ""
    GLUETUN_WIREGUARD_DIR: str = ""
    HLS_RAM_DIR: str = "/mnt/hls-ram"
    HLS_SESSION_IDLE_SECONDS: int = 120
    MAX_HLS_SESSIONS: int = 4
    SPRITES_DIR: str = ""
    SECRET_VAULT_SLUG: str = "vault-9x7k"

    model_config = SettingsConfigDict(
        env_file=(Path(__file__).resolve().parent.parent / ".env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @field_validator("FFMPEG_THREADS", mode="before")
    @classmethod
    def parse_ffmpeg_threads(cls, v):
        if v is None or v == "" or (isinstance(v, str) and not v.strip()):
            return None
        try:
            return int(v)
        except (ValueError, TypeError):
            return None

    @field_validator("RESERVED_CPU_CORES", mode="before")
    @classmethod
    def parse_reserved_cpu_cores(cls, v):
        if v is None or v == "" or (isinstance(v, str) and not v.strip()):
            return 1
        try:
            return max(0, int(v))
        except (ValueError, TypeError):
            return 1

    @field_validator("MAX_CONCURRENT_FFMPEG", mode="before")
    @classmethod
    def parse_max_concurrent_ffmpeg(cls, v):
        if v is None or v == "" or (isinstance(v, str) and not v.strip()):
            return 4
        try:
            return max(1, int(v))
        except (ValueError, TypeError):
            return 4

    def validate_runtime(self):
        """Reject invalid configuration in production."""
        if not self.MONGODB_URL or not self.DATABASE_NAME:
            raise RuntimeError("Configure MONGODB_URL and DATABASE_NAME privately before startup.")
        parsed = urlsplit(self.MONGODB_URL)
        if parsed.scheme not in {"mongodb", "mongodb+srv"}:
            raise RuntimeError("MONGODB_URL must use a MongoDB connection scheme.")
        uri_database = unquote(parsed.path.lstrip("/"))
        if uri_database and uri_database != self.DATABASE_NAME:
            import logging
            logging.getLogger("driveconnector").warning(
                "MONGODB_URL path database '%s' differs from DATABASE_NAME '%s'; using DATABASE_NAME.",
                uri_database,
                self.DATABASE_NAME,
            )
        if len(self.JWT_SECRET_KEY) < 32:
            raise RuntimeError("Configure the original JWT signing key privately (at least 32 characters).")
        env_name = (getattr(self, "ENVIRONMENT", None) or os.getenv("ENVIRONMENT") or "").strip().lower()
        if (
            env_name == "production"
            and not self.DISABLE_AUTH
            and self.JWT_SECRET_KEY == "development-secret-key-at-least-32-characters-long"
        ):
            raise RuntimeError("Refusing to start in production with the placeholder JWT_SECRET_KEY.")

    @staticmethod
    def _effective_cpu_count() -> int:
        """Respect Docker cgroup v2/v1 CPU quotas instead of blind host os.cpu_count()."""
        try:
            host = os.cpu_count() or 1
        except Exception:
            host = 1
        # cgroup v2: /sys/fs/cgroup/cpu.max -> "<quota> <period>"
        try:
            cg2 = Path("/sys/fs/cgroup/cpu.max")
            if cg2.is_file():
                parts = cg2.read_text(encoding="utf-8").strip().split()
                if len(parts) == 2 and parts[0] != "max":
                    quota = int(parts[0])
                    period = max(1, int(parts[1]))
                    return max(1, min(host, int(quota / period)))
        except Exception:
            pass
        # cgroup v1 fallback
        try:
            q_p = Path("/sys/fs/cgroup/cpu/cpu.cfs_quota_us")
            p_p = Path("/sys/fs/cgroup/cpu/cpu.cfs_period_us")
            if q_p.is_file() and p_p.is_file():
                quota = int(q_p.read_text(encoding="utf-8").strip())
                period = max(1, int(p_p.read_text(encoding="utf-8").strip()))
                if quota > 0:
                    return max(1, min(host, int(quota / period)))
        except Exception:
            pass
        return max(1, host)

    @property
    def ffmpeg_worker_threads(self) -> int:
        if self.FFMPEG_THREADS is not None and self.FFMPEG_THREADS > 0:
            return self.FFMPEG_THREADS
        total = self._effective_cpu_count()
        return max(1, total - self.RESERVED_CPU_CORES)

    @property
    def processing_cpu_threads(self) -> int:
        """Use up to 90% of container CPU cores while keeping headroom."""
        if self.FFMPEG_THREADS is not None and self.FFMPEG_THREADS > 0:
            return self.FFMPEG_THREADS
        total = self._effective_cpu_count()
        if total <= 1:
            return 1
        return max(1, min(total - 1, int(total * self.PROCESSING_CPU_RATIO)))

    @property
    def processing_ram_limit_bytes(self) -> int:
        """Cap processing RAM at 90% of effective container RAM."""
        return max(256 * 1024 * 1024, int(self.total_ram_bytes * self.PROCESSING_RAM_RATIO))

    @property
    def whisper_worker_threads(self) -> int:
        total = self._effective_cpu_count()
        return max(1, int(round(total * self.WHISPER_CPU_RATIO)))

    @property
    def total_ram_bytes(self) -> int:
        host_bytes = int(self.TOTAL_RAM_GB * (1024**3))
        try:
            import psutil
            host_bytes = psutil.virtual_memory().total
        except Exception:
            pass
        # Respect Docker cgroup v2/v1 memory cap so container budgets stay accurate
        for cg_path in (Path("/sys/fs/cgroup/memory.max"), Path("/sys/fs/cgroup/memory/memory.limit_in_bytes")):
            try:
                if cg_path.is_file():
                    raw = cg_path.read_text(encoding="utf-8").strip()
                    if raw.isdigit():
                        val = int(raw)
                        if 64 * 1024 * 1024 <= val < host_bytes:
                            return val
            except Exception:
                pass
        return host_bytes

    @property
    def total_ram_gb(self) -> float:
        return round(self.total_ram_bytes / (1024**3), 2)

    @property
    def reserved_ram_gb(self) -> float:
        return round(self.total_ram_gb * self.RESERVED_RAM_RATIO, 2)

    @property
    def pipeline_ram_gb(self) -> float:
        return round(self.total_ram_gb * self.CLOUD_PIPELINE_RAM_RATIO, 2)

    def effective_min_free_disk_bytes(self, target_path: Optional[Path] = None) -> int:
        """Reserve at least 10% of SSD capacity (90% max for media/processing)."""
        probe_path = Path(target_path) if target_path else self.storage_dir
        try:
            usage = shutil.disk_usage(probe_path)
            ten_percent = int(usage.total * self.RESERVED_DISK_RATIO)
            return max(self.MIN_FREE_DISK_BYTES, ten_percent)
        except Exception:
            return self.MIN_FREE_DISK_BYTES

    def processing_disk_budget_bytes(self, target_path: Optional[Path] = None) -> int:
        """Compute 90% SSD processing/storage budget."""
        probe_path = Path(target_path) if target_path else self.storage_dir
        try:
            usage = shutil.disk_usage(probe_path)
            return int(usage.total * self.PROCESSING_DISK_RATIO)
        except Exception:
            return 0

    def resource_budget_summary(self) -> Dict[str, Any]:
        """Return 90% processing / 10% reserve budget summary for CPU, RAM, and SSD."""
        disk_total = 0
        try:
            disk_total = shutil.disk_usage(self.storage_dir).total
        except Exception:
            pass
        reserved_disk = self.effective_min_free_disk_bytes(self.storage_dir)
        processing_disk = max(0, disk_total - reserved_disk) if disk_total > 0 else 0
        return {
            "processing_ratio": 0.90,
            "reserved_ratio": 0.10,
            "cpu_threads": self.processing_cpu_threads,
            "ram_limit_gb": round(self.processing_ram_limit_bytes / (1024**3), 2),
            "disk_budget_gb": round(processing_disk / (1024**3), 2),
            "disk_reserve_gb": round(reserved_disk / (1024**3), 2),
        }

    @property
    def whisper_ram_pool_gb(self) -> float:
        return round(self.total_ram_gb * self.WHISPER_RAM_RATIO, 2)

    @property
    def ffmpeg_ram_pool_gb(self) -> float:
        return round(self.total_ram_gb * self.FFMPEG_RAM_RATIO, 2)

    @property
    def streaming_buffers_ram_gb(self) -> float:
        return round(self.total_ram_gb * self.STREAM_BUFFER_RAM_RATIO, 2)

    @property
    def download_buffers_ram_gb(self) -> float:
        return round(self.total_ram_gb * self.DOWNLOAD_BUFFER_RAM_RATIO, 2)

    @property
    def storage_dir(self) -> Path:
        p = Path(self.STORAGE_DIR).resolve()
        try:
            p.mkdir(parents=True, exist_ok=True)
            return p
        except (PermissionError, OSError):
            # Only fall back for local non-mounted relative ./storage dev runs; never silently
            # redirect an absolute mounted volume like /mnt/storage to /app/storage (prevents data loss).
            if not Path(self.STORAGE_DIR).is_absolute():
                fallback = (Path(__file__).resolve().parent.parent / "storage").resolve()
                fallback.mkdir(parents=True, exist_ok=True)
                return fallback
            raise

    @property
    def videos_dir(self) -> Path:
        try:
            p = self.storage_dir / "videos"
            p.mkdir(parents=True, exist_ok=True)
            return p
        except (PermissionError, OSError):
            fallback = (Path(__file__).resolve().parent.parent / "storage" / "videos").resolve()
            fallback.mkdir(parents=True, exist_ok=True)
            return fallback

    @property
    def metadata_dir(self) -> Path:
        try:
            p = self.storage_dir / "metadata"
            p.mkdir(parents=True, exist_ok=True)
            return p
        except (PermissionError, OSError):
            fallback = (Path(__file__).resolve().parent.parent / "storage" / "metadata").resolve()
            fallback.mkdir(parents=True, exist_ok=True)
            return fallback

    def get_video_metadata_dir(self, video_id: str) -> Path:
        p = self.metadata_dir / video_id
        p.mkdir(parents=True, exist_ok=True)
        return p

    @property
    def hls_ram_dir(self) -> Path:
        if os.name != "posix" and self.HLS_RAM_DIR == "/mnt/hls-ram":
            p = self.storage_dir / "hls-ram"
            p.mkdir(parents=True, exist_ok=True)
            return p
        try:
            p = Path(self.HLS_RAM_DIR).resolve()
            p.mkdir(parents=True, exist_ok=True)
            return p
        except (PermissionError, OSError):
            fallback = (self.storage_dir / "hls-ram").resolve()
            fallback.mkdir(parents=True, exist_ok=True)
            return fallback

    @property
    def sprites_dir(self) -> Path:
        target = self.SPRITES_DIR.strip() if self.SPRITES_DIR else ""
        if target:
            try:
                p = Path(target).resolve()
                p.mkdir(parents=True, exist_ok=True)
                return p
            except (PermissionError, OSError):
                pass
        try:
            p = (self.storage_dir / "sprites").resolve()
            p.mkdir(parents=True, exist_ok=True)
            return p
        except (PermissionError, OSError):
            fallback = (Path(__file__).resolve().parent.parent / "storage" / "sprites").resolve()
            fallback.mkdir(parents=True, exist_ok=True)
            return fallback

    @property
    def wireguard_dir(self) -> Path:
        target = self.GLUETUN_WIREGUARD_DIR.strip() if self.GLUETUN_WIREGUARD_DIR else ""
        candidates = []
        if target:
            candidates.append(Path(target))
        elif Path("/gluetun").is_dir():
            candidates.append(Path("/gluetun/wireguard"))
        candidates.append(self.storage_dir / "gluetun" / "wireguard")
        for cand in candidates:
            try:
                p = cand.resolve()
                p.mkdir(parents=True, exist_ok=True)
                return p
            except (PermissionError, OSError):
                continue
        fallback = (Path(__file__).resolve().parent.parent / "gluetun" / "wireguard").resolve()
        fallback.mkdir(parents=True, exist_ok=True)
        return fallback


settings = Settings()
