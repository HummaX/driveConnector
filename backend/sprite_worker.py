"""Background animated WebP sprite sheet worker queue (max 2 concurrent jobs)."""

import asyncio
import logging
import os
from pathlib import Path
import re
import shutil
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status

logger = logging.getLogger("driveconnector.sprites")

MEDIA_KEY_RE = re.compile(r"^[a-zA-Z0-9_-]{1,80}$")
SPRITE_FILE_RE = re.compile(r"^sheet_\d{3}\.webp$")


def validate_media_key(media_key: str) -> str:
    clean = (media_key or "").strip()
    if not MEDIA_KEY_RE.match(clean):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid sprite media key format.",
        )
    return clean


def validate_sprite_filename(filename: str) -> str:
    clean = (filename or "").strip()
    if not SPRITE_FILE_RE.match(clean):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid sprite sheet filename.",
        )
    return clean


def build_sprite_ffmpeg_command(
    source_url: str,
    sprite_dir: Path,
    ffmpeg_bin: Optional[str] = None,
    threads: int = 4,
) -> List[str]:
    """Build low-priority 1fps 10x10 160x90 animated WebP sprite command."""
    bin_path = ffmpeg_bin or shutil.which("ffmpeg") or "ffmpeg"
    args = [
        bin_path,
        "-y",
        "-loglevel", "error",
        "-threads", str(max(1, int(threads or 2))),
        "-skip_frame", "noref",
        "-i", str(source_url),
        "-vf", "fps=1,scale=160:90,tile=10x10",
        "-c:v", "libwebp",
        "-quality", "65",
        str(Path(sprite_dir) / "sheet_%03d.webp"),
    ]
    if os.name == "posix":
        return ["nice", "-n", "19", *args]
    return args


class AnimatedSpriteQueue:
    """Deduplicated async sprite worker queue capped at max 2 concurrent FFmpeg runs."""

    def __init__(self, sprites_dir: Path, max_concurrent: int = 2, worker_threads: int = 4):
        self.sprites_dir = Path(sprites_dir).resolve()
        self.sprites_dir.mkdir(parents=True, exist_ok=True)
        self.max_concurrent = max(1, int(max_concurrent or 2))
        self.worker_threads = max(1, int(worker_threads or 4))
        self.semaphore = asyncio.Semaphore(self.max_concurrent)
        self._jobs: Dict[str, Dict[str, Any]] = {}
        self._tasks: Dict[str, asyncio.Task] = {}

    def _list_sheets(self, sprite_dir: Path) -> List[str]:
        if not sprite_dir.is_dir():
            return []
        return sorted(
            p.name
            for p in sprite_dir.iterdir()
            if p.is_file() and SPRITE_FILE_RE.match(p.name) and p.stat().st_size > 0
        )

    def get_status(self, media_key: str) -> Dict[str, Any]:
        clean_key = validate_media_key(media_key)
        sprite_dir = (self.sprites_dir / clean_key).resolve()
        sheets = self._list_sheets(sprite_dir)
        job = dict(self._jobs.get(clean_key) or {})
        state = job.get("status")
        if sheets and state not in ("queued", "processing"):
            state = "ready"
        elif not state:
            state = "ready" if sheets else "idle"

        return {
            "media_key": clean_key,
            "status": state,
            "sheet_count": len(sheets),
            "sheets": sheets,
            "tile_cols": 10,
            "tile_rows": 10,
            "thumb_width": 160,
            "thumb_height": 90,
            "fps": 1,
            "sheet_url_template": f"/api/sprites/{clean_key}/sheet_{{index}}.webp",
            "error": job.get("error"),
        }

    def enqueue(self, media_key: str, source_url: str) -> Dict[str, Any]:
        clean_key = validate_media_key(media_key)
        sprite_dir = (self.sprites_dir / clean_key).resolve()
        existing = self._jobs.get(clean_key)
        if existing and existing.get("status") in ("queued", "processing"):
            return self.get_status(clean_key)

        if self._list_sheets(sprite_dir):
            self._jobs[clean_key] = {"status": "ready", "error": None}
            return self.get_status(clean_key)

        self._jobs[clean_key] = {"status": "queued", "error": None}
        task = asyncio.create_task(self._run_job(clean_key, str(source_url), sprite_dir))
        self._tasks[clean_key] = task
        return self.get_status(clean_key)

    async def _run_job(self, clean_key: str, source_url: str, sprite_dir: Path) -> None:
        try:
            async with self.semaphore:
                self._jobs[clean_key] = {"status": "processing", "error": None}
                await asyncio.to_thread(sprite_dir.mkdir, parents=True, exist_ok=True)
                cmd = build_sprite_ffmpeg_command(source_url, sprite_dir, threads=self.worker_threads)
                proc = None
                try:
                    proc = await asyncio.create_subprocess_exec(
                        *cmd,
                        stdout=asyncio.subprocess.DEVNULL,
                        stderr=asyncio.subprocess.PIPE,
                    )
                    _, stderr_data = await asyncio.wait_for(proc.communicate(), timeout=1800)
                    sheets = await asyncio.to_thread(self._list_sheets, sprite_dir)
                    if proc.returncode == 0 or sheets:
                        self._jobs[clean_key] = {"status": "ready", "error": None}
                    else:
                        msg = stderr_data.decode("utf-8", errors="ignore").strip()[:250] if stderr_data else "FFmpeg exited with error"
                        self._jobs[clean_key] = {"status": "failed", "error": msg}
                except asyncio.TimeoutError:
                    if proc is not None and proc.returncode is None:
                        try:
                            proc.kill()
                            await proc.communicate()
                        except Exception:
                            pass
                    self._jobs[clean_key] = {"status": "failed", "error": "timed out"}
                except asyncio.CancelledError:
                    if proc is not None and proc.returncode is None:
                        try:
                            proc.kill()
                            await proc.communicate()
                        except Exception:
                            pass
                    self._jobs[clean_key] = {"status": "failed", "error": "cancelled"}
                    raise
                except Exception as exc:
                    self._jobs[clean_key] = {"status": "failed", "error": str(exc)}
        finally:
            self._tasks.pop(clean_key, None)
            if len(self._jobs) > 200:
                finished_keys = [
                    k for k, v in self._jobs.items() if v.get("status") not in ("queued", "processing")
                ]
                for old_k in finished_keys[: max(1, len(self._jobs) - 180)]:
                    self._jobs.pop(old_k, None)

    def resolve_sheet_path(self, media_key: str, filename: str) -> Path:
        clean_key = validate_media_key(media_key)
        clean_file = validate_sprite_filename(filename)
        base = self.sprites_dir
        target = (base / clean_key / clean_file).resolve()
        try:
            target.relative_to((base / clean_key).resolve())
        except ValueError as exc:
            raise HTTPException(status_code=403, detail="Invalid sprite path") from exc
        return target

    async def shutdown(self) -> None:
        tasks = list(self._tasks.values())
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._tasks.clear()
