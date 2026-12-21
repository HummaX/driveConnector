"""FFmpeg and FFprobe media metadata extraction, sprite sheet, and preview generator."""

import asyncio
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
from typing import Any, Dict, List, Optional, Tuple, Union

from fastapi import HTTPException, status

try:
    from backend.config import settings
except ImportError:
    from config import settings

logger = logging.getLogger(__name__)

SAFE_ID_REGEX = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def validate_video_id(video_id: str) -> str:
    """Enforce strict identifier format to eliminate path traversal vulnerabilities."""
    clean_id = video_id.strip()
    if not SAFE_ID_REGEX.match(clean_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid video identifier format.",
        )
    return clean_id


def validate_storage_path(target_path: Union[str, Path], storage_dir: Optional[Union[str, Path]] = None) -> Path:
    """Strict path traversal guard using os.path.realpath."""
    if not target_path:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid empty path specified.",
        )
    base_dir = storage_dir if storage_dir is not None else settings.storage_dir
    real_target = os.path.realpath(str(target_path))
    real_storage = os.path.realpath(str(base_dir))
    try:
        common = os.path.commonpath([real_target, real_storage])
        if common != real_storage:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: Path traversal detected outside storage boundary.",
            )
    except (ValueError, Exception):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Path traversal detected outside storage boundary.",
        )
    return Path(real_target)


def resolve_metadata_asset(
    video_id: str, asset_path: str, storage_dir: Optional[Union[str, Path]] = None
) -> Path:
    """Resolve a media asset strictly inside the selected video's metadata tree."""
    valid_id = validate_video_id(video_id)
    base_dir = Path(storage_dir) if storage_dir is not None else settings.storage_dir
    root = validate_storage_path(base_dir / "metadata", storage_dir=base_dir)
    video_root = (root / valid_id).resolve()
    target = (video_root / asset_path).resolve()
    try:
        video_root.relative_to(root)
        target.relative_to(video_root)
    except ValueError as exc:
        raise HTTPException(
            status_code=403, detail="Metadata path is outside the video directory"
        ) from exc
    return target


def format_resolution_tag(width: int, height: int) -> str:
    """Map pixel dimensions to a compact quality badge (8K/4K/1440p/1080p/720p/480p/SD)."""
    w = int(width or 0)
    h = int(height or 0)
    if w <= 0 and h <= 0:
        return ""
    if w >= 7600 or h >= 4200:
        return "8K"
    if w >= 3800 or h >= 2000:
        return "4K"
    if w >= 2500 or h >= 1400:
        return "1440p"
    if w >= 1880 or h >= 1000:
        return "1080p"
    if w >= 1240 or h >= 700:
        return "720p"
    if w >= 800 or h >= 460:
        return "480p"
    return "SD"


def _ffmpeg_resource_args() -> Tuple[List[str], Dict[str, Any]]:
    """Return FFmpeg thread flags (90% CPU cap) and POSIX low-priority nice limit."""
    threads = int(getattr(settings, "processing_cpu_threads", 1) or 1)
    subproc_kwargs: Dict[str, Any] = {}
    if os.name == "posix":
        def _limit_process() -> None:
            try:
                os.nice(5)
            except OSError:
                pass
        subproc_kwargs["preexec_fn"] = _limit_process
    return ["-threads", str(threads), "-filter_threads", str(threads)], subproc_kwargs


def format_vtt_time(seconds: float) -> str:
    """Format seconds into WebVTT timestamp: HH:MM:SS.mmm (strictly 3 ASCII digits for ms)."""
    total_ms = max(0, int(round(seconds * 1000)))
    hours = total_ms // 3600000
    minutes = (total_ms % 3600000) // 60000
    secs = (total_ms % 60000) // 1000
    milli = total_ms % 1000
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{milli:03d}"


def is_usable_embedded_title(raw: Optional[str]) -> bool:
    """Return True when a container's embedded title tag looks like a real media title."""
    s = str(raw or "").strip()
    if len(s) < 2:
        return False
    low = s.lower()
    if low.startswith(("http://", "https://", "www.")):
        return False
    if re.fullmatch(r"(?:discover|stremio)-[0-9a-zA-Z_-]{8,}", s, re.IGNORECASE):
        return False
    if re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", s, re.IGNORECASE):
        return False
    if re.fullmatch(r"[0-9a-f]{16,}", s, re.IGNORECASE):
        return False
    if low.startswith("lavf") or low in {"matroska", "mp4", "webm", "untitled", "video", "movie"}:
        return False
    return True


async def probe_video(video_path: Path) -> Dict[str, Any]:
    """Execute ffprobe to extract container, audio, and subtitle stream metadata."""
    video_path = Path(video_path).resolve()
    if not video_path.is_file():
        raise FileNotFoundError(f"Video file not found: {video_path}")

    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        # Graceful fallback when ffprobe is not installed on dev machine
        stat = video_path.stat()
        return {
            "duration": 0.0,
            "width": 1920,
            "height": 1080,
            "resolution_tag": format_resolution_tag(1920, 1080),
            "format_name": video_path.suffix.lstrip("."),
            "size": stat.st_size,
            "bit_rate": 0,
            "embedded_title": "",
            "audio_tracks": [{"index": 1, "codec": "aac", "channels": 2, "language": "und"}],
            "subtitle_tracks": [],
        }

    cmd = [
        ffprobe_bin,
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(video_path),
    ]

    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=30.0)
        if proc.returncode != 0:
            logger.warning(f"ffprobe failed ({proc.returncode}): {stderr.decode(errors='ignore')}")
            return {"duration": 0.0, "audio_tracks": [], "subtitle_tracks": []}

        data = json.loads(stdout.decode("utf-8"))
        fmt = data.get("format", {})
        streams = data.get("streams", [])

        duration = float(fmt.get("duration") or 0.0)
        width = 0
        height = 0
        video_codec = ""
        audio_tracks = []
        subtitle_tracks = []

        for stream in streams:
            codec_type = stream.get("codec_type")
            if codec_type == "video" and not width:
                width = int(stream.get("width") or 0)
                height = int(stream.get("height") or 0)
                video_codec = str(stream.get("codec_name") or "").lower()
            elif codec_type == "audio":
                tags = stream.get("tags", {})
                audio_tracks.append({
                    "index": stream.get("index"),
                    "codec": stream.get("codec_name"),
                    "channels": stream.get("channels"),
                    "language": tags.get("language", "und"),
                    "title": tags.get("title", f"Track {len(audio_tracks)+1}"),
                })
            elif codec_type == "subtitle":
                tags = stream.get("tags", {})
                subtitle_tracks.append({
                    "index": stream.get("index"),
                    "codec": stream.get("codec_name"),
                    "language": tags.get("language", "und"),
                    "title": tags.get("title", f"Subtitles {len(subtitle_tracks)+1}"),
                })

        primary_audio_codec = (
            str(audio_tracks[0].get("codec") or "").lower() if audio_tracks else ""
        )
        return {
            "duration": duration,
            "width": width,
            "height": height,
            "resolution_tag": format_resolution_tag(width, height),
            "codec": video_codec or None,
            "video_codec": video_codec or None,
            "audio_codec": primary_audio_codec or None,
            "format_name": fmt.get("format_name", ""),
            "size": int(fmt.get("size") or video_path.stat().st_size),
            "bit_rate": int(fmt.get("bit_rate") or 0),
            "embedded_title": next(
                (
                    str(v).strip()
                    for k, v in (fmt.get("tags") or {}).items()
                    if str(k).strip().lower() == "title" and v
                ),
                "",
            ) if isinstance(fmt.get("tags"), dict) else "",
            "audio_tracks": audio_tracks,
            "subtitle_tracks": subtitle_tracks,
        }
    except asyncio.CancelledError:
        if proc is not None:
            await _terminate_proc(proc)
        raise
    except asyncio.TimeoutError:
        if proc is not None:
            await _terminate_proc(proc)
        logger.warning(f"ffprobe timed out for {video_path}")
        return {"duration": 0.0, "audio_tracks": [], "subtitle_tracks": []}
    except Exception as e:
        logger.error(f"Error probing video {video_path}: {e}")
        return {"duration": 0.0, "audio_tracks": [], "subtitle_tracks": []}


async def generate_poster(
    video_path: Path, output_path: Path, offset_seconds: float = 1.0
) -> bool:
    """Extract a single representative poster frame at offset_seconds."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return False

    output_path = Path(output_path).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    thread_args, proc_kwargs = _ffmpeg_resource_args()
    cmd = [
        ffmpeg_bin,
        "-y",
        "-ss", str(max(0.1, offset_seconds)),
        *thread_args,
        "-i", str(video_path),
        "-vf", "thumbnail=30",
        "-vframes", "1",
        "-q:v", "2",
        str(output_path),
    ]

    proc = None
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL, **proc_kwargs
        )
        await asyncio.wait_for(proc.communicate(), timeout=30.0)
        ok = proc.returncode == 0 and output_path.exists()
        if ok:
            webp_path = output_path.with_suffix(".webp")
            webp_cmd = [
                ffmpeg_bin,
                "-y",
                "-i", str(output_path),
                "-vf", "scale='min(640,iw)':-2",
                "-vframes", "1",
                "-c:v", "libwebp",
                "-quality", "78",
                str(webp_path),
            ]
            wproc = None
            try:
                wproc = await asyncio.create_subprocess_exec(
                    *webp_cmd,
                    stdout=asyncio.subprocess.DEVNULL,
                    stderr=asyncio.subprocess.DEVNULL,
                    **proc_kwargs,
                )
                await asyncio.wait_for(wproc.communicate(), timeout=30.0)
            except asyncio.CancelledError:
                if wproc is not None:
                    await _terminate_proc(wproc)
                raise
            except asyncio.TimeoutError:
                if wproc is not None:
                    await _terminate_proc(wproc)
            except Exception:
                pass
        return ok
    except asyncio.CancelledError:
        if proc is not None:
            await _terminate_proc(proc)
        raise
    except asyncio.TimeoutError:
        if proc is not None:
            await _terminate_proc(proc)
        return False
    except Exception as e:
        logger.error(f"Failed to generate poster: {e}")
        return False


async def _terminate_proc(proc: Any) -> None:
    """Safely terminate a timed-out subprocess."""
    try:
        proc.kill()
        await proc.communicate()
    except Exception:
        pass


async def generate_hover_preview(
    video_path: Path, output_path: Path, duration: float
) -> bool:
    """Generate a 4-second preview loop compilation using fast input-seeking cuts."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin or duration < 5:
        return False

    output_path = Path(output_path).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    c1 = max(0.0, duration * 0.20)
    c2 = max(0.0, duration * 0.40)
    c3 = max(0.0, duration * 0.60)
    c4 = max(0.0, duration * 0.80)

    thread_args, proc_kwargs = _ffmpeg_resource_args()
    cmd = [
        ffmpeg_bin,
        "-y",
        "-ss", f"{c1:.2f}", "-t", "1", "-i", str(video_path),
        "-ss", f"{c2:.2f}", "-t", "1", "-i", str(video_path),
        "-ss", f"{c3:.2f}", "-t", "1", "-i", str(video_path),
        "-ss", f"{c4:.2f}", "-t", "1", "-i", str(video_path),
        "-filter_complex", "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0,scale=480:-2[outv]",
        "-map", "[outv]",
        *thread_args,
        "-c:v", "libx264",
        "-crf", "28",
        "-preset", "ultrafast",
        "-an",
        "-movflags", "+faststart",
        str(output_path),
    ]

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL, **proc_kwargs
        )
        try:
            await asyncio.wait_for(proc.communicate(), timeout=60)
        except asyncio.CancelledError:
            await _terminate_proc(proc)
            raise
        except asyncio.TimeoutError:
            logger.warning("Hover preview generation timed out for %s", video_path.name)
            await _terminate_proc(proc)
            return False
        return proc.returncode == 0 and output_path.exists()
    except Exception as e:
        logger.error(f"Failed to generate hover preview: {e}")
        return False


async def generate_vtt_sprites(
    video_path: Path, output_dir: Path, video_id: str, duration: float
) -> Tuple[bool, Path, Path]:
    """Generate a keyframe-only storyboard sprite sheet (160x90) and matching thumbnails.vtt file."""
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    sprites_path = output_dir / "sprites.jpg"
    vtt_path = output_dir / "thumbnails.vtt"

    interval = max(5.0, round(duration / 80.0, 1)) if duration > 0 else 5.0
    thumb_w = 160
    thumb_h = 90
    columns = 10

    total_thumbs = max(1, int(duration // interval))
    rows = (total_thumbs + columns - 1) // columns

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        thread_args, proc_kwargs = _ffmpeg_resource_args()
        vf_filter = (
            f"fps=1/{interval},scale={thumb_w}:{thumb_h},"
            f"tile={columns}x{rows}:padding=0:margin=0"
        )
        cmd = [
            ffmpeg_bin,
            "-y",
            "-skip_frame", "nokey",
            *thread_args,
            "-i", str(video_path),
            "-vf", vf_filter,
            "-q:v", "4",
            str(sprites_path),
        ]
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL, **proc_kwargs
            )
            try:
                await asyncio.wait_for(proc.communicate(), timeout=90)
            except asyncio.CancelledError:
                await _terminate_proc(proc)
                raise
            except asyncio.TimeoutError:
                logger.warning("VTT sprite generation timed out for %s", video_path.name)
                await _terminate_proc(proc)
        except Exception as e:
            logger.error(f"Failed to run ffmpeg tile generation: {e}")

    if not sprites_path.is_file() or sprites_path.stat().st_size == 0:
        sprites_path.unlink(missing_ok=True)
        vtt_path.unlink(missing_ok=True)
        return False, sprites_path, vtt_path

    # Build thumbnails.vtt cues
    vtt_content = ["WEBVTT\n"]
    for i in range(total_thumbs):
        start_sec = i * interval
        end_sec = min(duration, (i + 1) * interval)
        start_vtt = format_vtt_time(start_sec)
        end_vtt = format_vtt_time(end_sec)

        col = i % columns
        row = i // columns
        x = col * thumb_w
        y = row * thumb_h

        cue = (
            f"{start_vtt} --> {end_vtt}\n"
            f"/api/media/{video_id}/sprites.jpg#xywh={x},{y},{thumb_w},{thumb_h}\n"
        )
        vtt_content.append(cue)

    vtt_path.write_text("\n".join(vtt_content), encoding="utf-8")
    return vtt_path.exists(), sprites_path, vtt_path


TEXT_SUBTITLE_CODECS = {
    "subrip",
    "srt",
    "ass",
    "ssa",
    "webvtt",
    "mov_text",
    "text",
    "ttml",
}
BITMAP_SUBTITLE_CODECS = {"hdmv_pgs_subtitle", "dvd_subtitle", "dvb_subtitle", "xsub"}
NON_BROWSER_AUDIO_CODECS = {
    "eac3",
    "ac3",
    "dts",
    "dca",
    "truehd",
    "mlp",
    "pcm_s16le",
    "pcm_s24le",
    "flac",
}
MAX_SUBTITLE_TRACKS_TO_EXTRACT = 20


def _is_text_subtitle(track: Dict[str, Any]) -> bool:
    codec = str(track.get("codec") or "").lower()
    return codec in TEXT_SUBTITLE_CODECS or (
        codec not in BITMAP_SUBTITLE_CODECS
        and not any(bad in codec for bad in ("pgs", "dvd", "dvb", "xsub"))
    )


def is_corrupt_mp4_file(path: Path) -> bool:
    """Return True if an MP4/M4A file is truncated (unfinalized box size 0 or missing moov)."""
    try:
        p = Path(path)
        if not p.is_file():
            return False
        file_size = p.stat().st_size
        if file_size < 12:
            return False
        with open(p, "rb") as f:
            head = f.read(8)
            if len(head) < 8 or head[4:8] != b"ftyp":
                return False
            pos = 0
            while pos + 8 <= file_size:
                f.seek(pos)
                header = f.read(8)
                if len(header) < 8:
                    return True
                box_size, box_type = struct.unpack(">I4s", header)
                if box_size == 1:
                    ext = f.read(8)
                    if len(ext) < 8:
                        return True
                    box_size = struct.unpack(">Q", ext)[0]
                if box_type == b"moov" and box_size >= 8:
                    return False
                if box_size == 0 or box_size < 8 or pos + box_size > file_size:
                    return True
                pos += box_size
            return True
    except OSError:
        return False


async def extract_single_audio_track(
    video_path: Path,
    output_dir: Path,
    track_index: int,
    codec: str = "",
) -> Optional[Path]:
    """Extract or transcode one audio stream into a faststart stereo .m4a file."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin or track_index < 0:
        return None

    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    out_path = output_dir / f"audio_track_{track_index}.m4a"
    if out_path.is_file():
        if out_path.stat().st_size > 0 and not is_corrupt_mp4_file(out_path):
            return out_path
        try:
            out_path.unlink()
        except OSError:
            pass

    tmp_path = output_dir / f"audio_track_{track_index}.tmp.m4a"
    thread_args, proc_kwargs = _ffmpeg_resource_args()
    norm_codec = str(codec or "").lower()
    attempts = [True, False] if norm_codec in {"aac", "mp4a"} else [False]

    for copy_mode in attempts:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        cmd = [
            ffmpeg_bin,
            "-y",
            "-v", "error",
            *thread_args,
            "-i", str(video_path),
            "-map", f"0:a:{track_index}",
            "-vn",
            "-sn",
        ]
        if copy_mode:
            cmd.extend(["-c:a", "copy", "-movflags", "+faststart", str(tmp_path)])
        else:
            cmd.extend(["-c:a", "aac", "-ac", "2", "-b:a", "192k", "-movflags", "+faststart", str(tmp_path)])

        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE, **proc_kwargs
            )
            try:
                await asyncio.wait_for(proc.communicate(), timeout=180)
            except asyncio.TimeoutError:
                logger.warning("On-demand audio track %s extraction timed out", track_index)
                await _terminate_proc(proc)
                continue
            if (
                proc.returncode == 0
                and tmp_path.is_file()
                and tmp_path.stat().st_size > 0
                and not is_corrupt_mp4_file(tmp_path)
            ):
                os.replace(tmp_path, out_path)
                return out_path
        except Exception as exc:
            logger.warning("On-demand audio track %s extraction failed: %s", track_index, exc)

    if tmp_path.exists():
        try:
            tmp_path.unlink()
        except OSError:
            pass
    return None


async def extract_tracks_single_pass(
    video_path: Path,
    output_dir: Path,
    audio_tracks: List[Dict[str, Any]],
    subtitle_tracks: List[Dict[str, Any]],
    video_id: str,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Extract companion faststart audio (.m4a) and text subtitles (.vtt) in ONE FFmpeg pass.

    AAC audio streams use -c:a copy +faststart; non-browser codecs downmix to stereo AAC +faststart.
    """
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    ffmpeg_bin = shutil.which("ffmpeg")

    audio_items: List[Dict[str, Any]] = []
    sub_items: List[Dict[str, Any]] = []
    thread_args, proc_kwargs = _ffmpeg_resource_args()
    cmd: List[str] = (
        [ffmpeg_bin, "-y", "-v", "error", *thread_args, "-i", str(video_path)]
        if ffmpeg_bin
        else []
    )
    has_outputs = False
    pending_audio: List[Tuple[int, Path, Path]] = []

    has_non_browser_audio = any(
        str(t.get("codec") or "").lower() in NON_BROWSER_AUDIO_CODECS for t in audio_tracks
    )
    extract_audio = len(audio_tracks) > 1 or has_non_browser_audio
    for idx, track in enumerate(audio_tracks):
        item = dict(track)
        item["track_index"] = idx
        out_path = output_dir / f"audio_track_{idx}.m4a"
        corrupt = is_corrupt_mp4_file(out_path)
        needs_extract = not out_path.is_file() or out_path.stat().st_size == 0 or corrupt
        if needs_extract and out_path.is_file():
            try:
                out_path.unlink()
            except OSError:
                pass
        if extract_audio and ffmpeg_bin and needs_extract:
            tmp_path = output_dir / f"audio_track_{idx}.tmp.m4a"
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
            codec = str(track.get("codec") or "").lower()
            cmd.extend(["-map", f"0:a:{idx}", "-vn", "-sn"])
            if codec in {"aac", "mp4a"}:
                cmd.extend(["-c:a", "copy", "-movflags", "+faststart"])
            else:
                cmd.extend(["-c:a", "aac", "-ac", "2", "-b:a", "192k", "-movflags", "+faststart"])
            cmd.append(str(tmp_path))
            pending_audio.append((idx, tmp_path, out_path))
            has_outputs = True
        audio_items.append(item)

    text_count = 0
    for idx, track in enumerate(subtitle_tracks):
        item = dict(track)
        item["track_index"] = idx
        is_text = _is_text_subtitle(track)
        out_path = output_dir / f"sub_track_{idx}.vtt"
        needs_extract = not out_path.is_file() or out_path.stat().st_size == 0
        if is_text and ffmpeg_bin and needs_extract and text_count < MAX_SUBTITLE_TRACKS_TO_EXTRACT:
            cmd.extend(["-map", f"0:s:{idx}", "-vn", "-an", "-c:s", "webvtt", str(out_path)])
            text_count += 1
            has_outputs = True
        elif is_text:
            text_count += 1
        sub_items.append(item)

    if has_outputs and ffmpeg_bin:
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE, **proc_kwargs
            )
            try:
                _, stderr_data = await asyncio.wait_for(proc.communicate(), timeout=600)
                if proc.returncode != 0 and stderr_data:
                    logger.warning(
                        "Single-pass track extraction finished with code %s: %s",
                        proc.returncode,
                        stderr_data.decode("utf-8", errors="ignore").strip()[:300],
                    )
            except asyncio.TimeoutError:
                logger.warning("Single-pass track extraction timed out for %s", video_path.name)
                await _terminate_proc(proc)
        except Exception as exc:
            logger.warning("Single-pass track extraction failed: %s", exc)

    for _, tmp_path, out_path in pending_audio:
        if tmp_path.is_file() and tmp_path.stat().st_size > 0 and not is_corrupt_mp4_file(tmp_path):
            try:
                os.replace(tmp_path, out_path)
            except OSError:
                pass
        elif tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass

    for idx, item in enumerate(audio_items):
        out_path = output_dir / f"audio_track_{idx}.m4a"
        ok = out_path.is_file() and out_path.stat().st_size > 0 and not is_corrupt_mp4_file(out_path)
        if out_path.is_file() and not ok:
            try:
                out_path.unlink()
            except OSError:
                pass
        item["extracted"] = ok

    for idx, item in enumerate(sub_items):
        out_path = output_dir / f"sub_track_{idx}.vtt"
        extracted = out_path.is_file() and out_path.stat().st_size > 0
        if out_path.is_file() and not extracted:
            try:
                out_path.unlink()
            except OSError:
                pass
        item["extracted"] = extracted
        if extracted:
            item["url"] = f"/api/media/{video_id}/subtitles/{idx}"

    return audio_items, sub_items


async def extract_audio_tracks(
    video_path: Path, output_dir: Path, audio_tracks: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Extract companion audio tracks (.m4a) when multiple audio streams exist."""
    if not audio_tracks:
        return []
    audio_items, _ = await extract_tracks_single_pass(video_path, output_dir, audio_tracks, [], "")
    return audio_items


async def extract_subtitle_tracks(
    video_path: Path,
    output_dir: Path,
    subtitle_tracks: List[Dict[str, Any]],
    video_id: str,
) -> List[Dict[str, Any]]:
    """Extract embedded text subtitle streams into WebVTT (.vtt) files."""
    if not subtitle_tracks:
        return []
    _, sub_items = await extract_tracks_single_pass(video_path, output_dir, [], subtitle_tracks, video_id)
    return sub_items


def compute_file_fingerprint(file_path: Path) -> str:
    """Fast content fingerprint hashing file size + head/middle/tail 64 KB slices."""
    try:
        st_size = file_path.stat().st_size
        if st_size <= 0:
            return ""
        slice_sz = 65536
        h = hashlib.sha256()
        h.update(str(st_size).encode("ascii"))
        with open(file_path, "rb") as fp:
            h.update(fp.read(slice_sz))
            if st_size > slice_sz * 2:
                fp.seek(max(0, (st_size // 2) - (slice_sz // 2)))
                h.update(fp.read(slice_sz))
            if st_size > slice_sz:
                fp.seek(max(0, st_size - slice_sz))
                h.update(fp.read(slice_sz))
        return h.hexdigest()[:32]
    except OSError:
        return ""


def compute_dhash_from_gray9x8(pixels: bytes) -> str:
    """Compute a 64-bit difference hash (16-hex string) from raw 9x8 grayscale bytes."""
    if not pixels or len(pixels) < 72:
        return ""
    bits = 0
    bit_idx = 0
    for row in range(8):
        off = row * 9
        for col in range(8):
            if pixels[off + col] > pixels[off + col + 1]:
                bits |= 1 << (63 - bit_idx)
            bit_idx += 1
    return f"{bits:016x}"


def dhash_hamming_distance(h1: str, h2: str) -> int:
    """Return Hamming distance between two 16-hex dHash strings."""
    try:
        if len(h1) != 16 or len(h2) != 16:
            return 64
        return (int(h1, 16) ^ int(h2, 16)).bit_count()
    except ValueError:
        return 64


def visual_fingerprints_match(
    fp1: List[str],
    dur1: float,
    fp2: List[str],
    dur2: float,
    max_dist: int = 8,
) -> bool:
    """Check whether two videos share duration and at least 2 matching dHash frames."""
    if not fp1 or not fp2 or len(fp1) < 2 or len(fp2) < 2:
        return False
    d1 = float(dur1 or 0.0)
    d2 = float(dur2 or 0.0)
    if d1 > 0 and d2 > 0:
        tol = max(4.0, 0.05 * max(d1, d2))
        if abs(d1 - d2) > tol:
            return False
    matches = 0
    for a, b in zip(fp1, fp2):
        if dhash_hamming_distance(a, b) <= max_dist:
            matches += 1
    needed = 2 if min(len(fp1), len(fp2)) >= 2 else 1
    return matches >= needed


async def extract_visual_fingerprint(video_path: Path, duration: float) -> List[str]:
    """Sample 3 grayscale 9x8 frames via FFmpeg and compute compact dHash fingerprints."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin or not video_path.is_file():
        return []
    dur = float(duration or 0.0)
    timestamps = (
        [max(0.5, dur * 0.2), max(1.0, dur * 0.5), max(1.5, dur * 0.8)]
        if dur >= 4.0
        else [max(0.0, dur * 0.3)]
    )
    _, subproc_kwargs = _ffmpeg_resource_args()
    hashes: List[str] = []
    for ts in timestamps:
        cmd = [
            ffmpeg_bin,
            "-y",
            "-loglevel",
            "error",
            "-ss",
            f"{ts:.2f}",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-vf",
            "scale=9:8,format=gray",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "gray",
            "pipe:1",
        ]
        proc = None
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
                **subproc_kwargs,
            )
            raw, _ = await asyncio.wait_for(proc.communicate(), timeout=15.0)
            if proc.returncode == 0 and raw and len(raw) >= 72:
                h = compute_dhash_from_gray9x8(raw[:72])
                if h:
                    hashes.append(h)
        except asyncio.CancelledError:
            if proc is not None:
                await _terminate_proc(proc)
            raise
        except asyncio.TimeoutError:
            if proc is not None:
                await _terminate_proc(proc)
            continue
        except Exception:
            continue
    return hashes
