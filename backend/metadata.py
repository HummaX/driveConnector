"""FFmpeg and FFprobe media metadata extraction, sprite sheet, and preview generator."""

import asyncio
import json
import logging
import os
from pathlib import Path
import re
import shutil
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


def format_vtt_time(seconds: float) -> str:
    """Format seconds into WebVTT timestamp: HH:MM:SS.mmm (strictly 3 ASCII digits for ms)."""
    total_ms = max(0, int(round(seconds * 1000)))
    hours = total_ms // 3600000
    minutes = (total_ms % 3600000) // 60000
    secs = (total_ms % 60000) // 1000
    milli = total_ms % 1000
    return f"{hours:02d}:{minutes:02d}:{secs:02d}.{milli:03d}"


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
            "format_name": video_path.suffix.lstrip("."),
            "size": stat.st_size,
            "bit_rate": 0,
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

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, stderr = await proc.communicate()
        if proc.returncode != 0:
            logger.warning(f"ffprobe failed ({proc.returncode}): {stderr.decode(errors='ignore')}")
            return {"duration": 0.0, "audio_tracks": [], "subtitle_tracks": []}

        data = json.loads(stdout.decode("utf-8"))
        fmt = data.get("format", {})
        streams = data.get("streams", [])

        duration = float(fmt.get("duration") or 0.0)
        width = 0
        height = 0
        audio_tracks = []
        subtitle_tracks = []

        for stream in streams:
            codec_type = stream.get("codec_type")
            if codec_type == "video" and not width:
                width = int(stream.get("width") or 0)
                height = int(stream.get("height") or 0)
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

        return {
            "duration": duration,
            "width": width,
            "height": height,
            "format_name": fmt.get("format_name", ""),
            "size": int(fmt.get("size") or video_path.stat().st_size),
            "bit_rate": int(fmt.get("bit_rate") or 0),
            "audio_tracks": audio_tracks,
            "subtitle_tracks": subtitle_tracks,
        }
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

    cmd = [
        ffmpeg_bin,
        "-y",
        "-ss", str(max(0.1, offset_seconds)),
        "-i", str(video_path),
        "-vframes", "1",
        "-q:v", "2",
        str(output_path),
    ]

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
        )
        await proc.communicate()
        return proc.returncode == 0 and output_path.exists()
    except Exception as e:
        logger.error(f"Failed to generate poster: {e}")
        return False


async def generate_hover_preview(
    video_path: Path, output_path: Path, duration: float
) -> bool:
    """Generate a 4-second preview loop compilation from 4 equidistant 1-second cuts."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin or duration < 5:
        return False

    output_path = Path(output_path).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    c1 = duration * 0.20
    c2 = duration * 0.40
    c3 = duration * 0.60
    c4 = duration * 0.80

    filter_complex = (
        f"[0:v]trim=start={c1}:duration=1,setpts=PTS-STARTPTS[v0];"
        f"[0:v]trim=start={c2}:duration=1,setpts=PTS-STARTPTS[v1];"
        f"[0:v]trim=start={c3}:duration=1,setpts=PTS-STARTPTS[v2];"
        f"[0:v]trim=start={c4}:duration=1,setpts=PTS-STARTPTS[v3];"
        f"[v0][v1][v2][v3]concat=n=4:v=1:a=0,scale=480:-2[outv]"
    )

    cmd = [
        ffmpeg_bin,
        "-y",
        "-i", str(video_path),
        "-filter_complex", filter_complex,
        "-map", "[outv]",
        "-c:v", "libx264",
        "-crf", "28",
        "-preset", "veryfast",
        "-an",
        "-movflags", "+faststart",
        str(output_path),
    ]

    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
        )
        await proc.communicate()
        return proc.returncode == 0 and output_path.exists()
    except Exception as e:
        logger.error(f"Failed to generate hover preview: {e}")
        return False


async def generate_vtt_sprites(
    video_path: Path, output_dir: Path, video_id: str, duration: float
) -> Tuple[bool, Path, Path]:
    """Generate a tiled storyboard sprite sheet (160x90) and matching thumbnails.vtt file."""
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    sprites_path = output_dir / "sprites.jpg"
    vtt_path = output_dir / "thumbnails.vtt"

    interval = 5.0
    thumb_w = 160
    thumb_h = 90
    columns = 10

    total_thumbs = max(1, int(duration // interval))
    rows = (total_thumbs + columns - 1) // columns

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        vf_filter = (
            f"fps=1/{interval},scale={thumb_w}:{thumb_h},"
            f"tile={columns}x{rows}:padding=0:margin=0"
        )
        cmd = [
            ffmpeg_bin,
            "-y",
            "-i", str(video_path),
            "-vf", vf_filter,
            "-q:v", "3",
            str(sprites_path),
        ]
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
            )
            await proc.communicate()
        except Exception as e:
            logger.error(f"Failed to run ffmpeg tile generation: {e}")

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
            f"sprites.jpg#xywh={x},{y},{thumb_w},{thumb_h}\n"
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


async def extract_audio_tracks(
    video_path: Path, output_dir: Path, audio_tracks: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Extract companion AAC audio tracks (.m4a) when multiple audio streams exist."""
    if not audio_tracks:
        return []

    ffmpeg_bin = shutil.which("ffmpeg")
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    enriched: List[Dict[str, Any]] = []

    for idx, track in enumerate(audio_tracks):
        item = dict(track)
        item["track_index"] = idx
        out_path = output_dir / f"audio_track_{idx}.m4a"
        if len(audio_tracks) > 1 and ffmpeg_bin and not out_path.is_file():
            cmd = [
                ffmpeg_bin,
                "-y",
                "-i", str(video_path),
                "-map", f"0:a:{idx}",
                "-c:a", "aac",
                "-b:a", "192k",
                "-vn",
                str(out_path),
            ]
            try:
                proc = await asyncio.create_subprocess_exec(
                    *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
                )
                await proc.communicate()
            except Exception as exc:
                logger.warning("Audio track %s extraction failed: %s", idx, exc)
        item["extracted"] = out_path.is_file()
        enriched.append(item)

    return enriched


async def extract_subtitle_tracks(
    video_path: Path,
    output_dir: Path,
    subtitle_tracks: List[Dict[str, Any]],
    video_id: str,
) -> List[Dict[str, Any]]:
    """Extract embedded text subtitle streams into WebVTT (.vtt) files."""
    if not subtitle_tracks:
        return []

    ffmpeg_bin = shutil.which("ffmpeg")
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    enriched: List[Dict[str, Any]] = []

    for idx, track in enumerate(subtitle_tracks):
        item = dict(track)
        item["track_index"] = idx
        codec = str(track.get("codec") or "").lower()
        is_text = codec in TEXT_SUBTITLE_CODECS or (
            codec not in BITMAP_SUBTITLE_CODECS
            and not any(bad in codec for bad in ("pgs", "dvd", "dvb", "xsub"))
        )
        out_path = output_dir / f"sub_track_{idx}.vtt"
        if is_text and ffmpeg_bin and not out_path.is_file():
            cmd = [
                ffmpeg_bin,
                "-y",
                "-i", str(video_path),
                "-map", f"0:s:{idx}",
                "-c:s", "webvtt",
                str(out_path),
            ]
            try:
                proc = await asyncio.create_subprocess_exec(
                    *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL
                )
                await proc.communicate()
            except Exception as exc:
                logger.warning("Subtitle track %s extraction failed: %s", idx, exc)
        extracted = out_path.is_file()
        item["extracted"] = extracted
        if extracted:
            item["url"] = f"/api/media/{video_id}/subtitles/{idx}"
        enriched.append(item)

    return enriched
