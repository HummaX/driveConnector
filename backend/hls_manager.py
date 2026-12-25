"""RAM-backed 5-second fMP4 HLS session manager with zero video transcoding."""

import asyncio
from dataclasses import dataclass, field
import json
import logging
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional
import uuid

from fastapi import HTTPException, status

logger = logging.getLogger("driveconnector.hls")

INFOHASH_RE = re.compile(r"^[a-fA-F0-9]{32,40}$")
SESSION_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,64}$")
HLS_FILE_RE = re.compile(r"^(playlist\.m3u8|init\.mp4|seg_\d{4,6}\.m4s)$")

ABR_PROFILES: Dict[str, Dict[str, Any]] = {
    "source": {"label": "Original", "height": None, "video_bitrate": None, "maxrate": None, "bufsize": None},
    "1080p": {"label": "1080p HD", "height": 1080, "video_bitrate": "5000k", "maxrate": "6500k", "bufsize": "10000k"},
    "720p": {"label": "720p", "height": 720, "video_bitrate": "2500k", "maxrate": "3200k", "bufsize": "5000k"},
    "480p": {"label": "480p", "height": 480, "video_bitrate": "1200k", "maxrate": "1600k", "bufsize": "2400k"},
}

_HW_ENCODER_CACHE: Optional[str] = None


def detect_hw_video_encoder(ffmpeg_bin: Optional[str] = None) -> str:
    """Detect fastest verified H.264 encoder (NVENC only if GPU smoke test passes) or libx264."""
    global _HW_ENCODER_CACHE
    if ffmpeg_bin is None and _HW_ENCODER_CACHE is not None:
        return _HW_ENCODER_CACHE
    bin_path = ffmpeg_bin or shutil.which("ffmpeg")
    chosen = "libx264"
    if bin_path:
        try:
            proc = subprocess.run(
                [bin_path, "-hide_banner", "-encoders"],
                capture_output=True,
                text=True,
                timeout=3,
            )
            out = (proc.stdout or "") + "\n" + (proc.stderr or "")
            has_nvidia_dev = (
                sys.platform != "linux"
                or Path("/dev/nvidia0").exists()
                or Path("/dev/nvidiactl").exists()
            )
            if "h264_nvenc" in out and has_nvidia_dev:
                probe = subprocess.run(
                    [
                        bin_path,
                        "-hide_banner",
                        "-loglevel",
                        "error",
                        "-f",
                        "lavfi",
                        "-i",
                        "color=c=black:s=64x64:d=0.1",
                        "-frames:v",
                        "1",
                        "-c:v",
                        "h264_nvenc",
                        "-f",
                        "null",
                        "-",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=3,
                )
                if probe.returncode == 0:
                    chosen = "h264_nvenc"
        except Exception:
            chosen = "libx264"
    if ffmpeg_bin is None:
        _HW_ENCODER_CACHE = chosen
    return chosen


_BAD_VIDEO_CODECS = ("hevc", "h265", "mpeg2", "mpeg4", "vc1", "wmv3")
_BAD_AUDIO_CODECS = ("ac3", "eac3", "dts", "dca", "truehd", "mlp")


def is_direct_play_compatible(video: Dict[str, Any]) -> bool:
    """Return True when browser can natively Direct Play via 206 Byte-Range without HLS transcoding."""
    raw_name = str(video.get("local_path") or video.get("title") or "").lower()
    if raw_name.endswith((".mkv", ".avi", ".ts", ".flv", ".wmv")):
        return False
    codec = str(video.get("codec") or "").lower()
    if any(bad in codec for bad in (*_BAD_VIDEO_CODECS, *_BAD_AUDIO_CODECS)):
        return False
    audio_codec = str(video.get("audio_codec") or "").lower()
    if any(bad in audio_codec for bad in _BAD_AUDIO_CODECS):
        return False
    for tr in video.get("audio_tracks") or []:
        if isinstance(tr, dict):
            tc = str(tr.get("codec") or "").lower()
            if any(bad in tc for bad in _BAD_AUDIO_CODECS):
                return False
    return True


def recommended_hls_quality(video: Dict[str, Any]) -> str:
    """Choose best automatic HLS profile: transcode incompatible video codecs, copy compatible H.264/AAC."""
    codec = str(video.get("codec") or "").lower()
    if any(bad in codec for bad in _BAD_VIDEO_CODECS):
        height = int(video.get("height") or 0)
        return "720p" if (0 < height <= 720) else "1080p"
    return "source"


def build_hls_ffmpeg_command(
    source_url: str,
    session_dir: Path,
    start_sec: float = 0.0,
    ffmpeg_bin: Optional[str] = None,
    quality: str = "source",
    hw_encoder: Optional[str] = None,
    video_codec: Optional[str] = None,
    optional_audio: bool = False,
    audio_track: Optional[int] = None,
) -> List[str]:
    """Build FFmpeg command producing 5-second fMP4 HLS chunks in RAM (Direct copy or ABR transcode)."""
    bin_path = ffmpeg_bin or shutil.which("ffmpeg") or "ffmpeg"
    offset = max(0.0, float(start_sec or 0.0))
    profile_key = quality if quality in ABR_PROFILES else "source"
    profile = ABR_PROFILES[profile_key]
    vc = (video_codec or "").strip().lower()

    if profile_key == "source" or not profile.get("height"):
        if not vc or vc in ("hevc", "h265", "hvc1", "hev1"):
            video_args: List[str] = ["-c:v", "copy", "-tag:v", "hvc1"]
        else:
            video_args = ["-c:v", "copy"]
    else:
        encoder = hw_encoder or detect_hw_video_encoder(bin_path)
        height = int(profile["height"])
        video_args = [
            "-vf", f"scale=-2:{height}",
            "-c:v", encoder,
            "-pix_fmt", "yuv420p",
        ]
        if encoder == "libx264":
            video_args.extend(["-preset", "veryfast", "-tune", "zerolatency"])
        video_args.extend([
            "-b:v", str(profile["video_bitrate"]),
            "-maxrate", str(profile["maxrate"]),
            "-bufsize", str(profile["bufsize"]),
            "-g", "120",
            "-keyint_min", "120",
        ])

    audio_map = f"0:a:{int(audio_track)}?" if audio_track is not None and int(audio_track) >= 0 else ("0:a:0?" if optional_audio else "0:a:0")
    try:
        from backend.config import settings as _hls_cfg
    except ImportError:
        from config import settings as _hls_cfg
    hls_threads = str(max(1, int(getattr(_hls_cfg, "processing_cpu_threads", 2) or 2)))
    return [
        bin_path,
        "-y",
        "-loglevel", "warning",
        "-threads", hls_threads,
        "-ss", f"{offset:.3f}",
        "-i", str(source_url),
        "-map", "0:v:0",
        "-map", audio_map,
        *video_args,
        "-c:a", "aac",
        "-b:a", "192k",
        "-ac", "2",
        "-f", "hls",
        "-hls_time", "5",
        "-hls_list_size", "12",
        "-hls_flags", "delete_segments",
        "-hls_segment_type", "fmp4",
        "-hls_fmp4_init_filename", "init.mp4",
        "-hls_segment_filename", str(Path(session_dir) / "seg_%04d.m4s"),
        str(Path(session_dir) / "playlist.m3u8"),
    ]


def validate_infohash(infohash: str) -> str:
    clean = (infohash or "").strip().lower()
    if not INFOHASH_RE.match(clean):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid torrent infohash format.",
        )
    return clean


def validate_session_id(session_id: str) -> str:
    clean = (session_id or "").strip()
    if not SESSION_ID_RE.match(clean):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid HLS session ID format.",
        )
    return clean


def validate_hls_filename(filename: str) -> str:
    clean = (filename or "").strip()
    if not HLS_FILE_RE.match(clean):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid HLS segment filename.",
        )
    return clean


async def probe_source_duration(source_url: str) -> float:
    """Probe full container duration via ffprobe so seeking retains full timeline length."""
    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        return 0.0
    cmd = [
        ffprobe_bin,
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        str(source_url),
    ]
    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=15)
        if proc.returncode != 0 or not stdout:
            return 0.0
        payload = json.loads(stdout.decode("utf-8", errors="ignore"))
        return max(0.0, float((payload.get("format") or {}).get("duration") or 0.0))
    except asyncio.CancelledError:
        await _stop_process(proc)
        raise
    except asyncio.TimeoutError:
        await _stop_process(proc)
        return 0.0
    except Exception:
        await _stop_process(proc)
        return 0.0


async def _stop_process(proc: Optional[Any]) -> None:
    """Terminate an active FFmpeg child process safely."""
    if proc is None or getattr(proc, "returncode", None) is not None:
        return
    try:
        proc.terminate()
        await asyncio.wait_for(proc.communicate(), timeout=2.0)
    except asyncio.TimeoutError:
        try:
            proc.kill()
            await proc.communicate()
        except Exception:
            pass
    except Exception:
        pass


def _wipe_directory_contents(directory: Path) -> None:
    """Delete all files inside a RAM session directory without deleting the folder itself."""
    if not directory.exists():
        return
    for entry in directory.iterdir():
        try:
            if entry.is_dir():
                shutil.rmtree(entry, ignore_errors=True)
            else:
                entry.unlink(missing_ok=True)
        except OSError:
            pass


@dataclass
class HLSSession:
    session_id: str
    source_url: str
    media_key: str
    session_dir: Path
    stream_offset_sec: float = 0.0
    duration_seconds: float = 0.0
    quality: str = "source"
    video_codec: Optional[str] = None
    audio_track: Optional[int] = None
    owner_username: Optional[str] = None
    process: Optional[Any] = None
    last_error: str = ""
    last_activity: float = field(default_factory=time.monotonic)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


class HLSSessionManager:
    """Manage per-playback RAM HLS directories, FFmpeg processes, seeking, and reaping."""

    def __init__(
        self,
        hls_ram_dir: Path,
        idle_timeout_seconds: int = 120,
        max_sessions: int = 4,
    ):
        self.hls_ram_dir = Path(hls_ram_dir).resolve()
        self.hls_ram_dir.mkdir(parents=True, exist_ok=True)
        self.idle_timeout_seconds = max(10, int(idle_timeout_seconds or 120))
        self.max_sessions = max(1, int(max_sessions or 4))
        self.sessions: Dict[str, HLSSession] = {}
        self._start_lock: asyncio.Lock = asyncio.Lock()
        self._reaper_task: Optional[asyncio.Task] = None

    async def _run_ffmpeg_attempt(
        self,
        session: HLSSession,
        start_sec: float,
        attempt_quality: str,
        attempt_codec: Optional[str],
        wait_timeout: float,
        hw_encoder: Optional[str] = None,
    ) -> bool:
        resolved_enc = hw_encoder
        if attempt_quality in ABR_PROFILES and ABR_PROFILES[attempt_quality].get("height") and not resolved_enc:
            resolved_enc = await asyncio.to_thread(detect_hw_video_encoder)
        cmd = build_hls_ffmpeg_command(
            session.source_url,
            session.session_dir,
            start_sec=start_sec,
            quality=attempt_quality,
            hw_encoder=resolved_enc,
            video_codec=attempt_codec,
            optional_audio=True,
            audio_track=session.audio_track,
        )
        log_path = session.session_dir / "ffmpeg.log"
        log_fp = None
        try:
            log_fp = open(log_path, "wb")
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=str(session.session_dir),
                stdout=asyncio.subprocess.DEVNULL,
                stderr=log_fp,
            )
            session.process = proc
        except FileNotFoundError:
            logger.warning("ffmpeg binary missing; cannot start HLS process")
            session.process = None
            return True
        finally:
            if log_fp is not None:
                try:
                    log_fp.close()
                except Exception:
                    pass

        playlist_path = session.session_dir / "playlist.m3u8"
        init_path = session.session_dir / "init.mp4"
        deadline = time.monotonic() + max(0.2, wait_timeout)
        ready = False
        while time.monotonic() < deadline:
            if playlist_path.is_file() and playlist_path.stat().st_size > 0 and init_path.is_file():
                ready = True
                break
            if proc.returncode is not None:
                break
            await asyncio.sleep(0.15)

        if ready:
            return True

        stderr_tail = ""
        if log_path.is_file():
            try:
                lines = [ln.strip() for ln in log_path.read_text(encoding="utf-8", errors="ignore").splitlines() if ln.strip()]
                if lines:
                    stderr_tail = lines[-1]
            except Exception:
                stderr_tail = ""
        if stderr_tail:
            session.last_error = stderr_tail
        logger.warning(
            "HLS attempt failed (quality=%s, codec=%s, enc=%s, rc=%s): %s",
            attempt_quality,
            attempt_codec,
            hw_encoder or "auto",
            proc.returncode,
            stderr_tail,
        )
        await _stop_process(proc)
        session.process = None
        _wipe_directory_contents(session.session_dir)
        return False

    async def _spawn_ffmpeg(
        self,
        session: HLSSession,
        start_sec: float,
        wait_timeout: float = 20.0,
    ) -> bool:
        base_quality = getattr(session, "quality", "source")
        base_codec = getattr(session, "video_codec", None)
        raw_attempts: List[tuple[str, Optional[str], Optional[str]]] = [(base_quality, base_codec, None)]
        if base_quality == "source":
            if (base_codec or "").strip().lower() in ("", "hevc", "h265", "hvc1", "hev1"):
                raw_attempts.append(("source", "h264", None))
            raw_attempts.append(("1080p", base_codec, "libx264"))
            raw_attempts.append(("720p", base_codec, "libx264"))
        else:
            raw_attempts.append((base_quality, base_codec, "libx264"))
            if base_quality != "720p":
                raw_attempts.append(("720p", base_codec, "libx264"))
            if base_quality != "480p":
                raw_attempts.append(("480p", base_codec, "libx264"))

        attempts: List[tuple[str, Optional[str], Optional[str]]] = []
        for cand in raw_attempts:
            if cand not in attempts:
                attempts.append(cand)

        for attempt_q, attempt_c, attempt_enc in attempts:
            if await self._run_ffmpeg_attempt(
                session, start_sec, attempt_q, attempt_c, wait_timeout, hw_encoder=attempt_enc
            ):
                session.quality = attempt_q
                return True
        return False

    async def start_session(
        self,
        source_url: str,
        media_key: str,
        start_sec: float = 0.0,
        known_duration: float = 0.0,
        wait_timeout: float = 20.0,
        quality: str = "source",
        video_codec: Optional[str] = None,
        audio_track: Optional[int] = None,
        owner_username: Optional[str] = None,
    ) -> HLSSession:
        duration = float(known_duration or 0.0)
        if duration <= 0.0:
            duration = await probe_source_duration(source_url)

        async with self._start_lock:
            while len(self.sessions) >= self.max_sessions:
                oldest = min(self.sessions.values(), key=lambda s: s.last_activity)
                await self.stop_session(oldest.session_id)

            try:
                usage = await asyncio.to_thread(shutil.disk_usage, self.hls_ram_dir)
                if usage.free < 150 * 1024 * 1024 and self.sessions:
                    oldest = min(self.sessions.values(), key=lambda s: s.last_activity)
                    await self.stop_session(oldest.session_id)
            except Exception:
                pass

            session_id = uuid.uuid4().hex[:20]
            session_dir = (self.hls_ram_dir / session_id).resolve()
            await asyncio.to_thread(session_dir.mkdir, parents=True, exist_ok=True)

            offset_sec = max(0.0, float(start_sec or 0.0))
            if duration > 10.0 and offset_sec >= (duration - 5.0):
                offset_sec = 0.0

            session = HLSSession(
                session_id=session_id,
                source_url=source_url,
                media_key=media_key,
                session_dir=session_dir,
                stream_offset_sec=offset_sec,
                duration_seconds=duration,
                quality=quality if quality in ABR_PROFILES else "source",
                video_codec=video_codec,
                audio_track=audio_track,
                owner_username=owner_username,
            )
            self.sessions[session_id] = session
        async with session.lock:
            if session_id not in self.sessions:
                raise HTTPException(status_code=404, detail="HLS session was closed during startup.")
            try:
                ok = await self._spawn_ffmpeg(session, session.stream_offset_sec, wait_timeout=wait_timeout)
            except asyncio.CancelledError:
                await _stop_process(session.process)
                self.sessions.pop(session_id, None)
                await asyncio.to_thread(shutil.rmtree, session_dir, True)
                raise
            if not ok:
                self.sessions.pop(session_id, None)
                await asyncio.to_thread(shutil.rmtree, session_dir, True)
                reason = f" ({session.last_error[:140]})" if session.last_error else ""
                raise HTTPException(status_code=500, detail=f"FFmpeg failed to initialize HLS playback.{reason}")
            session.last_activity = time.monotonic()
        return session

    async def seek_session(
        self,
        session_id: str,
        start_sec: float,
        wait_timeout: float = 12.0,
    ) -> HLSSession:
        clean_id = validate_session_id(session_id)
        session = self.sessions.get(clean_id)
        if session is None:
            raise HTTPException(status_code=404, detail="HLS session not found or expired.")

        async with session.lock:
            await _stop_process(session.process)
            session.process = None
            _wipe_directory_contents(session.session_dir)
            session.stream_offset_sec = max(0.0, float(start_sec or 0.0))
            try:
                ok = await self._spawn_ffmpeg(session, session.stream_offset_sec, wait_timeout=wait_timeout)
            except asyncio.CancelledError:
                await _stop_process(session.process)
                session.process = None
                raise
            if not ok:
                reason = f" ({session.last_error[:140]})" if session.last_error else ""
                raise HTTPException(status_code=500, detail=f"FFmpeg failed to seek HLS playback.{reason}")
            session.last_activity = time.monotonic()
        return session

    async def stop_session(self, session_id: str) -> bool:
        clean_id = validate_session_id(session_id)
        session = self.sessions.pop(clean_id, None)
        if session is None:
            candidate = (self.hls_ram_dir / clean_id).resolve()
            if candidate.exists() and candidate.parent == self.hls_ram_dir:
                shutil.rmtree(candidate, ignore_errors=True)
                return True
            return False

        async with session.lock:
            await _stop_process(session.process)
            session.process = None
            shutil.rmtree(session.session_dir, ignore_errors=True)
        return True

    def touch_session(self, session_id: str) -> Optional[HLSSession]:
        clean_id = validate_session_id(session_id)
        session = self.sessions.get(clean_id)
        if session is not None:
            session.last_activity = time.monotonic()
        return session

    def get_session(self, session_id: str) -> Optional[HLSSession]:
        clean_id = validate_session_id(session_id)
        return self.sessions.get(clean_id)

    def cleanup_orphaned_dirs(self) -> int:
        removed = 0
        if not self.hls_ram_dir.is_dir():
            return 0
        for child in self.hls_ram_dir.iterdir():
            if child.is_dir() and child.name not in self.sessions:
                shutil.rmtree(child, ignore_errors=True)
                removed += 1
        return removed

    async def reap_idle_sessions(self) -> int:
        now = time.monotonic()
        expired = [
            sid
            for sid, sess in list(self.sessions.items())
            if (now - sess.last_activity) > self.idle_timeout_seconds
        ]
        for sid in expired:
            await self.stop_session(sid)
        return len(expired)

    def start_reaper(self, interval_seconds: float = 15.0) -> None:
        if self._reaper_task is not None and not self._reaper_task.done():
            return

        async def _loop() -> None:
            while True:
                await asyncio.sleep(interval_seconds)
                try:
                    await self.reap_idle_sessions()
                except asyncio.CancelledError:
                    break
                except Exception as exc:
                    logger.warning("HLS reaper iteration warning: %s", exc)

        self._reaper_task = asyncio.create_task(_loop())

    async def shutdown(self) -> None:
        if self._reaper_task is not None:
            self._reaper_task.cancel()
            try:
                await self._reaper_task
            except asyncio.CancelledError:
                pass
            self._reaper_task = None

        for sid in list(self.sessions.keys()):
            await self.stop_session(sid)
