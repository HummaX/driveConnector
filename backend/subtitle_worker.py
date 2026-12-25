"""VPS zero-download audio extractor (16 kHz mono FLAC with highpass + loudnorm) for Colab GPU ASR."""

import asyncio
import logging
import os
from pathlib import Path
import shutil
import tempfile
from typing import Any, Callable, Dict, Optional, Tuple
from urllib.parse import quote

try:
    from backend.auth import create_signed_media_params
    from backend.config import settings
except ImportError:  # pragma: no cover
    from auth import create_signed_media_params  # type: ignore
    from config import settings  # type: ignore

logger = logging.getLogger("driveconnector.subtitle_worker")


def build_internal_drive_stream_url(
    *,
    account_id: str,
    file_id: str,
    username: str,
    port: Optional[int] = None,
) -> str:
    """Build a loopback signed URL pointing to Lumio's DriveStreamAccelerator proxy (0 VPS video download)."""
    sig = create_signed_media_params(file_id, username, scope="media", ttl_seconds=3600)
    qs = f"u={quote(sig['u'], safe='')}&exp={sig['exp']}&sig={sig['sig']}"
    aid = quote(account_id or "primary", safe="")
    fid = quote(file_id, safe="")
    eff_port = int(port or getattr(settings, "PORT", 8000) or 8000)
    return f"http://127.0.0.1:{eff_port}/api/sync/accounts/{aid}/files/{fid}/stream?{qs}"


async def probe_audio_duration_seconds(path: Path) -> float:
    """Quickly probe extracted FLAC duration via ffprobe."""
    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin or not path.is_file():
        return 0.0
    try:
        proc = await asyncio.create_subprocess_exec(
            ffprobe_bin,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        out_b, _ = await asyncio.wait_for(proc.communicate(), timeout=15.0)
        return max(0.0, float((out_b or b"0").decode("utf-8", errors="ignore").strip() or 0.0))
    except Exception:
        return 0.0


async def extract_lossless_speech_flac(
    source_url_or_path: str,
    job_id: str,
    *,
    cancel_event: Optional[asyncio.Event] = None,
    progress_cb: Optional[Callable[[str], None]] = None,
) -> Tuple[Path, float]:
    """Extract lossless 16 kHz mono FLAC directly from Drive proxy stream or local/Vault path.

    Strictly avoids Demucs/vocal separation to preserve quiet/whispered room-mic speech.
    """
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg is not installed on the server.")

    safe_jid = "".join(c for c in str(job_id) if c.isalnum() or c in ("-", "_"))[:48] or "job"
    tmp_dir = Path("/tmp") if os.name == "posix" and Path("/tmp").is_dir() else Path(tempfile.gettempdir())
    out_path = tmp_dir / f"lumio_sub_{safe_jid}.flac"
    out_path.unlink(missing_ok=True)

    is_http = source_url_or_path.startswith("http://") or source_url_or_path.startswith("https://")
    cmd = [ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error"]
    if is_http:
        cmd.extend(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5"])
    cmd.extend(
        [
            "-i",
            source_url_or_path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-af",
            "highpass=f=80,loudnorm",
            "-c:a",
            "flac",
            str(out_path),
        ]
    )

    if progress_cb:
        progress_cb("Extracting 16 kHz lossless FLAC audio...")

    ffmpeg_env = dict(os.environ)
    ffmpeg_env["NO_PROXY"] = "127.0.0.1,localhost"
    ffmpeg_env["no_proxy"] = "127.0.0.1,localhost"
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=ffmpeg_env,
    )

    try:
        while proc.returncode is None:
            if cancel_event is not None and cancel_event.is_set():
                try:
                    proc.kill()
                except Exception:
                    pass
                try:
                    await proc.wait()
                except Exception:
                    pass
                out_path.unlink(missing_ok=True)
                raise asyncio.CancelledError("Subtitle extraction cancelled.")
            try:
                await asyncio.wait_for(proc.wait(), timeout=0.4)
            except asyncio.TimeoutError:
                continue

        _, err_b = await proc.communicate()
        if proc.returncode != 0 or not out_path.is_file() or out_path.stat().st_size == 0:
            err_msg = (err_b or b"").decode("utf-8", errors="replace").strip()
            out_path.unlink(missing_ok=True)
            raise RuntimeError(f"Audio extraction failed: {err_msg[:300] or 'ffmpeg exited with error'}")

        dur = await probe_audio_duration_seconds(out_path)
        return out_path, dur
    except BaseException:
        if proc.returncode is None:
            try:
                proc.kill()
            except Exception:
                pass
            try:
                await proc.wait()
            except Exception:
                pass
        out_path.unlink(missing_ok=True)
        raise
