"""Regex-based torrent release filename parser."""

import re
from typing import Any, Dict, List

_TORRENT_EXT_RE = re.compile(r"\.(mkv|mp4|webm|mov|m4v|avi)\s*$", re.IGNORECASE)
_TORRENT_PREFIX_NOISE_RE = re.compile(r"^(?:www\.[^\s]+(?:\s*-\s*|\s+)|(?:\[[^\]]+\]\s*)+)", re.IGNORECASE)
_TORRENT_SEASON_EP_RE = re.compile(r"\b(?:S(\d{1,2})E(\d{1,3}(?:-?E\d{1,3})?)|(\d{1,2})x(\d{2}))\b", re.IGNORECASE)
_TORRENT_YEAR_RE = re.compile(r"(?:^|[\s._(\[])((?:19|20)\d{2})(?=$|[\s._)\]])")
_TORRENT_RES_RE = re.compile(r"\b(2160p|4K|UHD|1080p|720p|480p)\b", re.IGNORECASE)
_TORRENT_FORMAT_RE = re.compile(
    r"\b(Blu[\s._-]?Ray|BDRip|BRRip|WEB[\s._-]?DL|WEBDL|WEBRip|HDTV|DVDRip|HDRip|REMUX|CAM|TS)\b",
    re.IGNORECASE,
)
_TORRENT_VCODEC_RE = re.compile(r"(?<![A-Za-z0-9])([xh][\s._-]?265|[xh][\s._-]?264|HEVC|AVC|AV1|VP9|XviD)\b", re.IGNORECASE)
_TORRENT_HDR_RE = re.compile(
    r"(?<![A-Za-z0-9])(DoVi|Dolby[\s._-]?Vision|DV|HDR10Plus|HDR10\+|HDR10|HDR|10[\s._-]?bit)\b",
    re.IGNORECASE,
)
_TORRENT_AUDIO_RE = re.compile(
    r"(?<![A-Za-z0-9])(TrueHD|DTS[\s._-]?HD[\s._-]?MA|DTS[\s._-]?X|DTS|DDP|DD\+|E[\s._-]?AC[\s._-]?3|EAC3|DD|AC[\s._-]?3|AC3|AAC|FLAC|Opus|MP3)(?:[\s._-]*(7\.1|5\.1|2\.0|1\.0))?(?![A-Za-z])",
    re.IGNORECASE,
)
_TORRENT_ATMOS_RE = re.compile(r"\bAtmos\b", re.IGNORECASE)
_TORRENT_TRAILING_BRACKETS_RE = re.compile(r"(?:\s*[\[(][^\]\)]+[\])])+\s*$")
_TORRENT_GROUP_RE = re.compile(r"-([A-Za-z0-9][A-Za-z0-9._]{1,23})$")
_TORRENT_CUTOFF_RE = re.compile(
    r"\b(?:S\d{1,2}E\d{1,3}|\d{1,2}x\d{2}|2160p|4K|UHD|1080p|720p|480p|Blu[\s._-]?Ray|BDRip|BRRip|WEB[\s._-]?DL|WEBDL|WEBRip|HDTV|REMUX|HEVC|AVC|AV1|[xh][\s._-]?26[45]|DoVi|HDR10\+?|TrueHD|DTS|DDP|DD\+|EAC3|AAC|FLAC)\b",
    re.IGNORECASE,
)


def parse_torrent_filename(raw_text: str) -> Dict[str, Any]:
    """Parse messy torrent release filenames using regex into clean title and media metadata."""
    line = next((ln.strip() for ln in str(raw_text or "").splitlines() if ln.strip()), "")
    container = ""
    ext_m = _TORRENT_EXT_RE.search(line)
    if ext_m:
        container = ext_m.group(1).upper()
        line = line[: ext_m.start()].strip()

    cleaned_line = _TORRENT_PREFIX_NOISE_RE.sub("", line).strip()
    no_brackets = _TORRENT_TRAILING_BRACKETS_RE.sub("", cleaned_line).strip()

    group = ""
    grp_m = _TORRENT_GROUP_RE.search(no_brackets)
    if grp_m:
        cand_grp = grp_m.group(1).strip(".")
        prefix_tail = no_brackets[: grp_m.start()].upper()
        if not prefix_tail.endswith(("WEB", "E-AC", "E", "DTS")):
            group = cand_grp

    season_episode = ""
    se_m = _TORRENT_SEASON_EP_RE.search(cleaned_line)
    if se_m:
        if se_m.group(1) and se_m.group(2):
            season_episode = f"S{int(se_m.group(1)):02d}E{se_m.group(2).upper()}"
        elif se_m.group(3) and se_m.group(4):
            season_episode = f"S{int(se_m.group(3)):02d}E{int(se_m.group(4)):02d}"

    year = ""
    for ym in _TORRENT_YEAR_RE.finditer(cleaned_line):
        y_val = ym.group(1)
        y_num = int(y_val)
        if y_val in {"2160", "1080"} or y_num < 1920 or y_num > 2030:
            continue
        if ym.start(1) > 0:
            year = y_val
            break
        if not year:
            year = y_val

    resolution = ""
    res_m = _TORRENT_RES_RE.search(cleaned_line)
    if res_m:
        tok = res_m.group(1).upper()
        resolution = "4K" if tok in {"2160P", "4K", "UHD"} else tok.lower()

    fmt_parts: List[str] = []
    has_remux = False
    for fm in _TORRENT_FORMAT_RE.finditer(cleaned_line):
        raw_fmt = fm.group(1).lower().replace(".", "").replace("_", "").replace("-", "").replace(" ", "")
        if raw_fmt == "remux":
            has_remux = True
            continue
        if raw_fmt in {"bluray", "bdrip", "brrip"}:
            norm_fmt = "BluRay"
        elif raw_fmt == "webdl":
            norm_fmt = "WEB-DL"
        elif raw_fmt == "webrip":
            norm_fmt = "WEBRip"
        elif raw_fmt in {"hdtv", "dvdrip", "hdrip", "cam", "ts"}:
            norm_fmt = {"hdtv": "HDTV", "dvdrip": "DVDRip", "hdrip": "HDRip", "cam": "CAM", "ts": "TS"}[raw_fmt]
        else:
            norm_fmt = fm.group(1)
        if norm_fmt not in fmt_parts:
            fmt_parts.append(norm_fmt)
    if has_remux:
        fmt_parts.append("REMUX")
    fmt_label = " ".join(fmt_parts)

    video_codec = ""
    vc_m = _TORRENT_VCODEC_RE.search(cleaned_line)
    if vc_m:
        raw_vc = vc_m.group(1).lower().replace(".", "").replace("_", "").replace("-", "").replace(" ", "")
        if raw_vc in {"x265", "h265", "hevc"}:
            video_codec = "x265"
        elif raw_vc in {"x264", "h264", "avc"}:
            video_codec = "x264"
        elif raw_vc == "av1":
            video_codec = "AV1"
        elif raw_vc == "vp9":
            video_codec = "VP9"
        elif raw_vc == "xvid":
            video_codec = "XviD"

    hdr_tags: List[str] = []
    for hm in _TORRENT_HDR_RE.finditer(cleaned_line):
        raw_h = hm.group(1).lower().replace(".", "").replace("_", "").replace("-", "").replace(" ", "")
        if raw_h in {"dovi", "dolbyvision", "dv"}:
            norm_h = "DV"
        elif raw_h in {"hdr10+", "hdr10plus"}:
            norm_h = "HDR10+"
        elif raw_h == "hdr10":
            norm_h = "HDR10"
        elif raw_h == "hdr":
            norm_h = "HDR"
        elif raw_h == "10bit":
            norm_h = "10bit"
        else:
            norm_h = hm.group(1)
        if norm_h not in hdr_tags:
            hdr_tags.append(norm_h)
    hdr_label = " · ".join(hdr_tags)

    audio = ""
    am = _TORRENT_AUDIO_RE.search(cleaned_line)
    if am:
        raw_a = am.group(1).lower().replace(".", "").replace("_", "").replace("-", "").replace(" ", "")
        audio_map = {
            "truehd": "TrueHD",
            "dtshdma": "DTS-HD MA",
            "dtsx": "DTS-X",
            "dts": "DTS",
            "ddp": "DDP",
            "dd+": "DDP",
            "eac3": "DDP",
            "dd": "DD",
            "ac3": "DD",
            "aac": "AAC",
            "flac": "FLAC",
            "opus": "Opus",
            "mp3": "MP3",
        }
        base_a = audio_map.get(raw_a, am.group(1))
        ch = am.group(2) or ""
        if not ch:
            after_a = cleaned_line[am.end(): am.end() + 8]
            ch_m = re.match(r"^[\s._-]*(7\.1|5\.1|2\.0|1\.0)\b", after_a)
            if ch_m:
                ch = ch_m.group(1)
        atmos = " Atmos" if _TORRENT_ATMOS_RE.search(cleaned_line) else ""
        audio = f"{base_a}{f' {ch}' if ch else ''}{atmos}".strip()

    cut_positions: List[int] = []
    for cm in _TORRENT_CUTOFF_RE.finditer(cleaned_line):
        if cm.start() > 0:
            cut_positions.append(cm.start())
    for ym in _TORRENT_YEAR_RE.finditer(cleaned_line):
        y_num = int(ym.group(1))
        if ym.start(1) > 0 and ym.group(1) not in {"2160", "1080"} and 1920 <= y_num <= 2030:
            cut_positions.append(ym.start(1))
    cut_at = min(cut_positions) if cut_positions else len(cleaned_line)
    raw_title_seg = cleaned_line[:cut_at]
    title = re.sub(r"[._]+", " ", raw_title_seg)
    title = re.sub(r"\s+", " ", title).strip(" -([.")

    if not title:
        title = re.sub(r"\s+", " ", re.sub(r"[._]+", " ", no_brackets)).strip()

    if season_episode:
        clean_name = f"{title} {season_episode}".strip()
    elif year:
        clean_name = f"{title} ({year})".strip()
    else:
        clean_name = title

    return {
        "title": title,
        "clean_name": clean_name or cleaned_line,
        "year": year,
        "season_episode": season_episode,
        "resolution": resolution,
        "format": fmt_label,
        "video_codec": video_codec,
        "hdr": hdr_label,
        "audio": audio,
        "container": container,
        "group": group,
    }
