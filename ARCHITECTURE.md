# Architectural Overview & Modernization Specification: driveConnector

## 1. Executive Summary

`driveConnector` is a modern, high-performance hybrid media streaming platform connecting cloud storage (Google Drive API v3) and local persistent storage to web-based media players. This document details the architectural redesign and scratch rewrite of `driveConnector`, evaluating legacy features to retain, modify, or prune, and adopting best practices from modern media streaming architectures (such as Jellyfin, Plex, Netflix, and standard RFC 9110 HTTP Range specifications).

---

## 2. Core Architectural Principles

1. **Clean Layered Architecture**:
   Decouples the system into distinct layers: Domain Entities, VFS Storage Providers, Database Repositories, Core Streaming/Ingestion Services, and Modular FastAPI Routers.
2. **Application Factory Pattern**:
   `create_app(settings, db, storage_provider, testing)` encapsulates FastAPI application construction. Eliminates module-level side effects, enabling isolated automated testing with pure in-memory fixtures without external daemon dependencies.
3. **Pluggable Virtual File System (VFS Layer)**:
   A standardized `StorageProvider` Protocol abstracts underlying storage backends (Local Filesystem, Google Drive API v3, and Mock providers).
4. **RFC 9110 HTTP 206 Byte-Range Streaming**:
   High-performance range streaming engine with 16MB burst clamping, open-ended/suffix range resolution, and dynamic backpressure flow control.
5. **Zero-Download Remote Streaming & Remote Probing**:
   Direct transparent proxying of Google Drive `alt=media` byte ranges allows users to immediately play remote videos with sub-second time-to-first-frame (TTFF), eliminating multi-gigabyte upfront downloads. Remote container header probing inspects MP4 `moov` and MKV EBML atoms remotely in milliseconds.
6. **Cross-Platform Portability**:
   Pure Python 3.10+ async implementation without Linux-only syscalls (`os.killpg`, `/proc` scraping, cgroup v2 mounts), ensuring native compatibility across Windows, Linux, and macOS.
7. **Defense-in-Depth Security**:
   Bcrypt password hashing, timing-safe JWT token authentication, sliding-window login rate limiting, canonical path confinement (anti-directory traversal), and strict SSRF filters blocking RFC 1918 / loopback / cloud metadata IP ranges.
8. **Automated Verification & Zero-Dependency Testing**:
   Comprehensive automated test suite runnable via a single command (`python run_tests.py`), featuring pure-Python in-memory database mocks and Google Drive v3 client simulations.

---

## 3. Legacy Feature Evaluation Matrix

| Feature | Legacy Status | Redesign Decision | Architectural Rationale |
| :--- | :--- | :--- | :--- |
| **Google Drive Catalog Sync** | Full tree scan; stored in MongoDB | **RETAIN & MODERNIZE** | Core value proposition. Catalogs remote folders upfront with 0 GB disk consumption. Modernized with structured Drive v3 API queries, pagination (`nextPageToken`), and concurrency locks. |
| **High-Res Poster Extraction** | `=s1280` regex thumbnail replacement | **RETAIN** | Upgrades default 220px Drive thumbnails to high-definition 1280px posters without downloading video payloads. |
| **Video Streaming Engine** | Local files only; 409 Conflict on remote | **MODIFY to Transparent Range Proxy** | Legacy threw HTTP 409 for `REMOTE_ONLY` files. Redesigned engine directly proxies HTTP 206 ranges from Google Drive via `StorageProvider`, achieving sub-second playback. |
| **HTTP 206 Byte-Range Math** | RFC 7233 parser with 16MB burst cap | **RETAIN & ENHANCE** | Complies with RFC 9110. Supports single byte ranges (`bytes=0-100`, `bytes=500-`, `bytes=-200`), clamps chunks to 16MB burst limits, handles HEAD requests with zero body reads, and generates 416 Range Not Satisfiable. |
| **WebVTT Storyboard Scrubbing** | 160x90 sprite sheet (`sprites.jpg`) | **RETAIN** | Exceptional UX. FFmpeg generates 10-column tiled sprite sheet with WebVTT coordinates for instant seekbar hover preview. Strict 3-digit millisecond time formatting (`00:00:00.000`). |
| **Hover Video Previews** | 4-second preview loop (`preview.mp4`) | **RETAIN** | Compiles 4-clip preview loop with faststart flags for animated hover cards in the video catalog. |
| **Multi-Track Audio Isolation** | Extracted AAC `.m4a` companion audio | **RETAIN & EXPAND** | Solves HTML5 browser limitation where `<video>` cannot switch audio tracks in standard MP4 containers. Audio tracks are streamed as isolated byte ranges. |
| **Subtitle Extraction** | Embedded subtitle extraction to WebVTT | **RETAIN** | Extracts internal subtitles (SRT, ASS, MOV_TEXT) to standard WebVTT tracks for universal browser rendering. |
| **Database Layer** | Hardcoded Motor MongoDB connection | **MODIFY to Repository Pattern** | Decouples storage via `AbstractMediaRepository`. Default in-memory repository allows instant local execution and testing; MongoDB adapter available for distributed production setups. |
| **Linux Process Groups & cgroups** | Linux-only `os.killpg`, `/proc`, cgroups | **PRUNE / REPLACE** | Linux-specific process management prevented execution on Windows and macOS. Replaced with standard Python async task lifecycle and cross-platform resource monitoring. |
| **JDownloader 2 Watchfolder** | File-drop `.crawljob` polling | **PRUNE** | Heavyweight (4GB RAM), unstable filesystem polling, disabled by default. Pruned to maintain a lean, secure media streaming platform. |
| **External GeoIP / 3D Globe** | Outbound calls to `ip-api.com` on requests | **PRUNE** | Added request latency, rate-limit failures, and privacy risks. Pruned in favor of local application health telemetry. |
| **Duplicate Frontend Architecture** | 4,000-line monolithic HTML vs unused Vite | **CONSOLIDATE** | Consolidated into a clean, modern, responsive static Web UI served directly by FastAPI, with full player controls, seekbar hover scrubbing, and responsive catalog grid. |

---

## 4. Modern Media Streaming Patterns

### 4.1 Direct Play (RFC 9110 HTTP 206 Partial Content)
When the browser natively supports the video container and codecs (e.g. MP4 with H.264 video and AAC audio), the server delivers byte ranges without transcoding:
- **Range Request Resolution**: Parses `Range: bytes=start-end`, `start-`, and `-suffix`.
- **Burst Clamping**: Capping chunks at `16 MB` (`STREAM_BURST_CHUNK_SIZE_BYTES`) avoids buffer bloat on high-bandwidth clients and maintains bounded server memory.
- **HEAD Request Optimization**: Responds with `200 OK`, `Content-Length: total_bytes`, and `Accept-Ranges: bytes` without reading the file from disk or network.

### 4.2 Transparent Range Proxy Streaming
For media residing in Google Drive:
- The server translates the client's HTTP Range request into an authenticated Google Drive API v3 `files.get?alt=media` call with the identical `Range` header.
- Chunks are asynchronously streamed directly from Google Drive's CDN to the client via chunked async generators (`64KB` - `256KB` pipe buffers).
- Memory consumption per client is strictly $O(1)$ regardless of total video size.

### 4.3 Virtual File System (VFS) Storage Abstraction
The `StorageProvider` Protocol abstracts storage operations:
```python
class StorageProvider(Protocol):
    async def get_metadata(self, file_id: str) -> RemoteFileMetadata: ...
    async def read_range(self, file_id: str, start: int, end: int) -> AsyncIterator[bytes]: ...
    async def download_file(self, file_id: str, dest_path: Path, progress_cb: Optional[Callable] = None) -> int: ...
    async def list_items(self, folder_id: Optional[str] = None, page_token: Optional[str] = None) -> PageResult: ...
    async def test_connection(self) -> ConnectionStatus: ...
```
Implementations:
- `LocalFileSystemProvider`: Handles local disk files using non-blocking chunked stream generators.
- `GoogleDriveProvider`: Communicates with Google Drive v3 REST API with token management and range chunking.
- `MockStorageProvider`: Pure in-memory synthetic provider for fast, deterministic unit and integration tests.

### 4.4 Zero-Download Container Header Probing
Rather than downloading multi-gigabyte media files to inspect metadata:
- For MP4 containers: Probes the first 1MB for the `moov` atom (or final 2MB via suffix range `Range: bytes=-2097152` if non-faststart).
- For MKV/WebM: Probes the initial 512KB for EBML Header and Segment Tracks.
- Populates video dimensions, duration, audio channels, and subtitle languages in milliseconds.

---

## 5. System Architecture & Component Diagram

```
+-------------------------------------------------------------------------+
|                           CLIENT APPLICATION                            |
|             Modern Responsive Web UI (HTML5, Tailwind, JS)              |
|   • HTTP 206 Partial Content Video Player with Seekbar Hover Scrubbing  |
|   • Media Catalog Browser with Search, Filtering, and Pagination        |
|   • Cloud Sync Control Panel & Real-Time Status Telemetry               |
+------------------------------------+------------------------------------+
                                     |
                                     | HTTP REST & Range Requests
                                     v
+-------------------------------------------------------------------------+
|                     FASTAPI APPLICATION FACTORY                         |
|                         backend/app.py                                  |
|                                                                         |
|  +-------------------------------------------------------------------+  |
|  | Middleware & Security: Timing-Safe Auth, CORS, Path Traversal     |  |
|  +-------------------------------------------------------------------+  |
|  | Modular API Routers:                                              |  |
|  |   • /api/health  : Liveness probe & storage capacity metrics     |  |
|  |   • /api/auth    : Bcrypt login, JWT issuance, /api/auth/me       |  |
|  |   • /api/media   : Catalog CRUD, metadata, and /stream endpoints  |  |
|  |   • /api/sync    : Cloud sync triggers, config, and status        |  |
|  +------------------+------------------------------+-----------------+  |
|                     |                              |                    |
|                     v                              v                    |
|  +-------------------------------+  +--------------------------------+  |
|  | Streaming Engine              |  | Ingestion & Pipeline Service   |  |
|  | backend/streaming.py          |  | backend/downloader.py          |  |
|  | • RFC 9110 Range Math         |  | • Atomic .part download        |  |
|  | • Burst Clamping (16MB)       |  | • Resumable HTTP Range         |  |
|  | • Dynamic MIME Resolution     |  | • SSRF & Path Confinement      |  |
|  +---------------+---------------+  +----------------+---------------+  |
|                  |                                   |                  |
+------------------|-----------------------------------|------------------+
                   |                                   |
                   v                                   v
+-------------------------------------+ +---------------------------------+
| VFS STORAGE PROVIDERS               | | DATABASE REPOSITORY LAYER       |
| backend/providers/                  | | backend/database.py             |
|                                     | |                                 |
| • LocalFileSystemProvider           | | • AbstractMediaRepository (ABC) |
| • GoogleDriveProvider (API v3)      | | • InMemoryMediaRepository (Fast)|
| • MockStorageProvider (Test Suite)  | | • MongoMediaRepository (Motor)  |
+-------------------------------------+ +---------------------------------+
```

---

## 6. Data Flows

### 6.1 Google Drive Catalog Sync
1. Admin triggers sync via `POST /api/sync/trigger` or scheduled timer.
2. `DriveCatalogService` acquires concurrency lock.
3. Queries Google Drive API v3 `files.list` with query `mimeType contains 'video/' and trashed = false`.
4. Upgrades `=s220` Google thumbnail link to `=s1280` high-definition poster.
5. Upserts video record into `MediaRepository` with `status="REMOTE_ONLY"` and `drive_file_id`.
6. Zero bytes of video data are downloaded during sync, ensuring instant cataloging.

### 6.2 Progressive Range Streaming
1. Browser player issues `GET /api/media/{id}/stream` with `Range: bytes=0-`.
2. Router verifies authorization and queries `MediaRepository` for item.
3. If local file exists, `LocalFileSystemProvider` serves clamped 16MB slice via HTTP 206.
4. If item is remote, `GoogleDriveProvider` forwards range request to Google Drive API v3 and pipes bytes through `StreamingResponse`.
5. Browser begins playback within milliseconds without waiting for file download.

### 6.3 Atomic Resumable Media Ingestion
1. Download request initiates `downloader.download_media(video_id)`.
2. Verifies destination directory is strictly inside `STORAGE_DIR` (path traversal guard).
3. Verifies target host is not a private/reserved IP (SSRF guard).
4. Writes incoming stream chunks to `{video_id}.{uuid}.part`.
5. If interrupted, checks existing `.part` size and resumes using `Range: bytes={existing_bytes}-`.
6. Upon completion, executes atomic rename `os.replace(part_path, final_path)` and updates status to `READY`.

---

## 7. Security Architecture

- **Timing-Safe Authentication**: Passwords hashed using `bcrypt`. JWT tokens signed with `HS256` and validated using constant-time comparison.
- **Login Rate Limiter**: Sliding-window rate limiter blocks brute force attacks (max 10 attempts per 5 minutes per IP).
- **Strict Path Confinement**: All file paths validated via `os.path.realpath` / `Path.resolve()`, ensuring file operations cannot escape `STORAGE_DIR`. Directory traversal payloads (`../../`) are immediately rejected with HTTP 403.
- **SSRF Defenses**: Ingestion URLs resolve IP addresses before connecting, rejecting loopback (`127.0.0.0/8`), private RFC 1918 networks (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`), and cloud metadata services (`169.254.169.254`).
- **Non-Root Container Isolation**: Multi-stage Docker container runs as dedicated non-root user `appuser` (UID 10001) with `tini` as PID 1.

---

## 8. Verification Strategy

The modernized architecture includes a complete automated verification test suite:
- Single command execution: `python run_tests.py` or `python -m unittest discover tests`.
- 100% self-contained: Pure-Python async test fixtures and mocks (`tests/fixtures.py`) test full API contracts, HTTP 206 streaming ranges, authentication, sync concurrency locks, and security guards without requiring Docker or MongoDB daemons.
