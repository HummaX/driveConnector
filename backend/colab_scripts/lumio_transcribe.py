#!/usr/bin/env python3
"""Standalone remote Google Colab GPU ASR Transcriber for Lumio.

Executed via: colab exec -s <session> -f backend/colab_scripts/lumio_transcribe.py
Reads job config from /content/lumio_job.json and emits LUMIO_EVENT:{...} progress lines.
100% private & uncensored: runs exclusively inside the ephemeral Colab GPU VM.
"""

import builtins
import ctypes
import gc
import glob
import importlib
import importlib.metadata
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional, Tuple


JOB_CONFIG_PATH = Path("/content/lumio_job.json")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
os.environ.setdefault("TQDM_DISABLE", "1")
os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "1")

# Known Whisper hallucination phantom phrases on silent/ambient spans
PHANTOM_PATTERNS = [
    re.compile(r"^\s*(?:thank\s+you\s+for\s+watching|thanks\s+for\s+watching)[.!\s]*$", re.IGNORECASE),
    re.compile(r"^\s*(?:please\s+)?(?:like\s+and\s+)?subscribe[.!\s]*$", re.IGNORECASE),
    re.compile(r"^\s*subtitles?\s+by\b.*$", re.IGNORECASE),
    re.compile(r"^\s*(?:amara\.org|captioned\s+by|translated\s+by|www\.|https?://).*$", re.IGNORECASE),
    re.compile(r"^\s*[♪♫🎵🎶\.\-_,!\?\s]+$"),
]


def emit(stage: str, percentage: float, **extra: Any) -> None:
    payload = {"stage": stage, "percentage": round(float(percentage), 1)}
    payload.update(extra)
    print("LUMIO_EVENT:" + json.dumps(payload, ensure_ascii=False), flush=True)


class StageHeartbeat:
    """Emits periodic LUMIO_EVENT heartbeats during long installs/downloads/inference so colab exec never goes idle."""

    def __init__(self, stage: str, percentage: float, interval_sec: float = 12.0, **extra: Any) -> None:
        self._stage = stage
        self._percentage = float(percentage)
        self._interval = max(5.0, float(interval_sec))
        self._extra = extra
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._t0 = 0.0

    def __enter__(self) -> "StageHeartbeat":
        self._t0 = time.monotonic()
        emit(self._stage, self._percentage, **self._extra)
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()
        return self

    def _loop(self) -> None:
        while not self._stop.wait(self._interval):
            elapsed = int(round(time.monotonic() - self._t0))
            emit(f"{self._stage} ({elapsed}s)", self._percentage, **self._extra)

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=1.0)


def run_pip(packages: List[str]) -> None:
    """Install Python packages into the active kernel interpreter using `uv` (10x faster), falling back to pip."""
    uv_bin = shutil.which("uv")
    if not uv_bin:
        try:
            subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "uv"])
            uv_bin = shutil.which("uv")
        except Exception:
            uv_bin = None

    if uv_bin:
        try:
            subprocess.check_call([uv_bin, "pip", "install", "--python", sys.executable, "--quiet", *packages])
            importlib.invalidate_caches()
            return
        except Exception:
            pass

    cmd = [sys.executable, "-m", "pip", "install", "-q", "--upgrade-strategy", "only-if-needed", *packages]
    subprocess.check_call(cmd)
    importlib.invalidate_caches()


def detect_gpu_profile() -> Dict[str, Any]:
    """Detect assigned Colab GPU tier, VRAM, optimal compute type, and WhisperX batch size."""
    import torch

    if not torch.cuda.is_available():
        return {
            "gpu_tier": "CPU",
            "gpu_name": "CPU",
            "vram_gb": 0.0,
            "compute_type": "int8",
            "batch_size": 4,
            "torch_dtype": "float32",
        }

    name = str(torch.cuda.get_device_name(0) or "GPU")
    props = torch.cuda.get_device_properties(0)
    vram_gb = round(props.total_memory / (1024 ** 3), 1)
    upper = name.upper()

    if "H100" in upper:
        tier = "H100"
    elif "RTX PRO 6000" in upper or "BLACKWELL" in upper or "G4" in upper:
        tier = "G4"
    elif "A100" in upper:
        tier = "A100"
    elif "L4" in upper:
        tier = "L4"
    elif "T4" in upper:
        tier = "T4"
    else:
        tier = name[:24]

    # bfloat16 on Ampere+ (H100/G4/A100/L4), strictly float16 on T4 (lacks native bf16)
    want_bf16 = tier in ("H100", "G4", "A100", "L4") or (props.major >= 8)
    compute_type = "float16"
    if want_bf16:
        try:
            import ctranslate2  # type: ignore

            supported = set(ctranslate2.get_supported_compute_types("cuda"))
            if "bfloat16" in supported:
                compute_type = "bfloat16"
        except Exception:
            if torch.cuda.is_bf16_supported():
                compute_type = "bfloat16"

    if vram_gb >= 38.0 or tier in ("H100", "G4", "A100"):
        batch_size = 32
    elif tier == "L4" or vram_gb >= 20.0:
        batch_size = 24
    else:
        batch_size = 16

    return {
        "gpu_tier": tier,
        "gpu_name": name,
        "vram_gb": vram_gb,
        "compute_type": compute_type,
        "batch_size": batch_size,
        "torch_dtype": "bfloat16" if compute_type == "bfloat16" else "float16",
    }


def _get_cache() -> Dict[str, Any]:
    cache = getattr(builtins, "_LUMIO_ASR_CACHE", None)
    if not isinstance(cache, dict):
        cache = {}
        setattr(builtins, "_LUMIO_ASR_CACHE", cache)
    return cache


def _evict_other_engines(keep_key: str) -> None:
    """Free GPU VRAM explicitly when switching engines between consecutive batched jobs."""
    import torch

    cache = _get_cache()
    to_remove = [k for k in list(cache.keys()) if k != keep_key]
    if not to_remove:
        return
    for k in to_remove:
        obj = cache.pop(k, None)
        del obj
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def preload_nvidia_cuda_libs() -> None:
    """Preload cuBLAS / cuDNN 9 shared libraries via ctypes.CDLL and onnxruntime so CUDA providers link cleanly."""
    try:
        import onnxruntime as ort  # type: ignore

        if hasattr(ort, "preload_dlls"):
            ort.preload_dlls(cuda=True, cudnn=True)
    except Exception:
        pass
    patterns = [
        "/usr/local/lib/python*/dist-packages/nvidia/cublas/lib/libcublas*.so*",
        "/usr/local/lib/python*/dist-packages/nvidia/cudnn/lib/libcudnn*.so*",
        "/usr/local/lib/python*/site-packages/nvidia/cublas/lib/libcublas*.so*",
        "/usr/local/lib/python*/site-packages/nvidia/cudnn/lib/libcudnn*.so*",
    ]
    for pat in patterns:
        for so_path in sorted(glob.glob(pat)):
            try:
                ctypes.CDLL(so_path, mode=ctypes.RTLD_GLOBAL)
            except OSError:
                pass


def split_audio_on_silence(audio_path: Path, target_chunk_sec: float = 180.0) -> List[Tuple[Path, float]]:
    """Split long FLAC audio into silence-aligned chunks near low-energy valleys with exact offsets."""
    import numpy as np
    import soundfile as sf

    info = sf.info(str(audio_path))
    sr = int(info.samplerate)
    total_frames = int(info.frames)
    total_sec = total_frames / float(sr) if sr > 0 else 0.0
    margin_sec = min(30.0, max(10.0, target_chunk_sec * 0.2))
    min_chunk_sec = max(30.0, target_chunk_sec * 0.5)
    if total_sec <= target_chunk_sec + margin_sec:
        return [(audio_path, 0.0)]

    data, sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
    if data.ndim > 1:
        data = data.mean(axis=1)

    chunks: List[Tuple[Path, float]] = []
    start_sample = 0
    window_samples = max(1, int(sr * 0.25))  # 250 ms energy window
    search_margin = int(sr * margin_sec)     # search +/- margin around target split for quietest valley
    step_samples = int(sr * target_chunk_sec)
    min_chunk_samples = int(sr * min_chunk_sec)
    tail_guard_samples = int(sr * min(20.0, margin_sec))
    tmp_dir = Path(tempfile.mkdtemp(prefix="lumio_chunks_"))

    idx = 0
    while start_sample < len(data):
        if len(data) - start_sample <= step_samples + search_margin:
            end_sample = len(data)
        else:
            ideal = start_sample + step_samples
            lo = max(start_sample + min_chunk_samples, ideal - search_margin)
            hi = min(len(data) - tail_guard_samples, ideal + search_margin)
            best_pos = ideal
            best_energy = float("inf")
            if hi > lo:
                for pos in range(lo, hi, window_samples):
                    seg = data[pos : pos + window_samples]
                    if len(seg) == 0:
                        continue
                    rms = float(np.sqrt(np.mean(seg * seg)))
                    if rms < best_energy:
                        best_energy = rms
                        best_pos = pos + window_samples // 2
            end_sample = max(start_sample + window_samples, best_pos)

        chunk_file = tmp_dir / f"chunk_{idx:03d}.flac"
        sf.write(str(chunk_file), data[start_sample:end_sample], sr, format="FLAC")
        chunks.append((chunk_file, start_sample / float(sr)))
        start_sample = end_sample
        idx += 1

    return chunks


def group_words_into_cues(words: List[Dict[str, Any]], max_line_chars: int = 42, max_lines: int = 2) -> List[Dict[str, Any]]:
    """Group word timestamps into balanced, readable 2-line subtitle cues."""
    max_cue_chars = max_line_chars * max_lines
    cues: List[Dict[str, Any]] = []
    buf: List[Dict[str, Any]] = []

    def _flush() -> None:
        if not buf:
            return
        raw_words = [str(w.get("word") or w.get("text") or "").strip() for w in buf]
        raw_words = [w for w in raw_words if w]
        if not raw_words:
            buf.clear()
            return
        full_text = " ".join(raw_words)
        # Balance into 1 or 2 clean lines
        if len(full_text) <= max_line_chars:
            formatted = full_text
        else:
            mid = len(full_text) // 2
            split_idx = -1
            for delta in range(0, min(18, mid)):
                if mid + delta < len(full_text) and full_text[mid + delta] == " ":
                    split_idx = mid + delta
                    break
                if mid - delta > 0 and full_text[mid - delta] == " ":
                    split_idx = mid - delta
                    break
            formatted = (
                full_text[:split_idx].strip() + "\n" + full_text[split_idx + 1 :].strip()
                if split_idx > 0
                else full_text
            )
        start_s = float(buf[0].get("start", 0.0))
        end_s = max(start_s + 0.35, float(buf[-1].get("end", start_s + 1.0)))
        cues.append({"start": start_s, "end": end_s, "text": formatted})
        buf.clear()

    for w in words:
        token = str(w.get("word") or w.get("text") or "").strip()
        if not token:
            continue
        start_s = float(w.get("start", 0.0))
        end_s = float(w.get("end", start_s + 0.25))
        if buf:
            prev_end = float(buf[-1].get("end", start_s))
            cur_len = sum(len(str(x.get("word") or "")) + 1 for x in buf)
            cur_dur = end_s - float(buf[0].get("start", start_s))
            if (start_s - prev_end) >= 0.72 or (cur_len + len(token) > max_cue_chars) or cur_dur >= 6.0:
                _flush()
        buf.append({"word": token, "start": start_s, "end": end_s})
        if token.endswith((".", "!", "?")) and len(buf) >= 3:
            _flush()
    _flush()
    return cues


def clean_hallucinated_cues(cues: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Deterministic post-filter: strip Whisper phantoms and collapse intra-/inter-cue repeating loops."""
    cleaned: List[Dict[str, Any]] = []
    prev_norm = ""
    repeat_streak = 0

    for c in cues:
        text = str(c.get("text") or "").strip()
        if not text:
            continue
        if any(pat.match(text) for pat in PHANTOM_PATTERNS):
            continue

        # Collapse intra-cue repeating phrase loops (e.g., "oh yeah oh yeah oh yeah oh yeah")
        text = re.sub(r"(\b[\w']+(?:\s+[\w']+){0,4}\b)(?:[\s,!\.]+(?:\1)){2,}", r"\1", text, flags=re.IGNORECASE)
        text = re.sub(r"\s{2,}", " ", text).strip()
        if not text:
            continue

        norm = re.sub(r"[^a-z0-9]+", "", text.lower())
        if norm and norm == prev_norm:
            repeat_streak += 1
            if repeat_streak >= 2:
                continue
        else:
            repeat_streak = 0
            prev_norm = norm

        start_s = max(0.0, float(c.get("start", 0.0)))
        end_s = max(start_s + 0.25, float(c.get("end", start_s + 1.0)))
        cleaned.append({"start": round(start_s, 3), "end": round(end_s, 3), "text": text})
    return cleaned


def _split_long_segment_into_cues(
    start_s: float,
    end_s: float,
    text: str,
    max_line_chars: int = 42,
    max_lines: int = 2,
) -> List[Dict[str, Any]]:
    """Split a long VAD speech segment proportionally into clean, readable 2-line subtitle cues."""
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    if not cleaned:
        return []
    max_cue_chars = max_line_chars * max_lines
    dur = max(0.35, float(end_s) - float(start_s))
    words = cleaned.split(" ")
    if len(cleaned) <= max_cue_chars and dur <= 6.5:
        if len(cleaned) <= max_line_chars:
            return [{"start": start_s, "end": start_s + dur, "text": cleaned}]
        mid = len(cleaned) // 2
        split_idx = -1
        for delta in range(0, min(18, mid)):
            if mid + delta < len(cleaned) and cleaned[mid + delta] == " ":
                split_idx = mid + delta
                break
            if mid - delta > 0 and cleaned[mid - delta] == " ":
                split_idx = mid - delta
                break
        formatted = (
            cleaned[:split_idx].strip() + "\n" + cleaned[split_idx + 1 :].strip()
            if split_idx > 0
            else cleaned
        )
        return [{"start": start_s, "end": start_s + dur, "text": formatted}]

    # Group words into chunks <= max_cue_chars and allocate timestamps proportionally by char length
    groups: List[str] = []
    cur: List[str] = []
    for w in words:
        cand = " ".join([*cur, w])
        if cur and len(cand) > max_cue_chars:
            groups.append(" ".join(cur))
            cur = [w]
        else:
            cur.append(w)
            if w.endswith((".", "!", "?")) and len(" ".join(cur)) >= max_line_chars:
                groups.append(" ".join(cur))
                cur = []
    if cur:
        groups.append(" ".join(cur))

    total_chars = max(1, sum(len(g) for g in groups))
    out: List[Dict[str, Any]] = []
    cursor = start_s
    for g in groups:
        seg_dur = max(0.35, dur * (len(g) / float(total_chars)))
        seg_end = min(end_s, cursor + seg_dur)
        if seg_end <= cursor:
            seg_end = cursor + 0.35
        if len(g) > max_line_chars:
            mid = len(g) // 2
            split_idx = -1
            for delta in range(0, min(18, mid)):
                if mid + delta < len(g) and g[mid + delta] == " ":
                    split_idx = mid + delta
                    break
                if mid - delta > 0 and g[mid - delta] == " ":
                    split_idx = mid - delta
                    break
            formatted = g[:split_idx].strip() + "\n" + g[split_idx + 1 :].strip() if split_idx > 0 else g
        else:
            formatted = g
        out.append({"start": cursor, "end": seg_end, "text": formatted})
        cursor = seg_end
    return out


def _tokens_to_words(tokens: List[Any], timestamps: List[Any], offset_sec: float) -> List[Dict[str, Any]]:
    """Reconstruct word-level timestamps from SentencePiece/BPE token lists emitted by onnx-asr."""
    words: List[Dict[str, Any]] = []
    cur_text = ""
    cur_start: Optional[float] = None
    cur_end: float = offset_sec

    for idx, tok_raw in enumerate(tokens):
        tok = str(tok_raw or "")
        if not tok:
            continue
        ts_val = float(timestamps[idx]) + offset_sec if idx < len(timestamps) else cur_end
        next_ts = float(timestamps[idx + 1]) + offset_sec if (idx + 1) < len(timestamps) else (ts_val + 0.22)
        starts_word = tok.startswith((" ", "\u2581"))
        piece = tok.lstrip(" \u2581")
        if not piece:
            continue
        if starts_word and cur_text:
            words.append({"word": cur_text, "start": cur_start if cur_start is not None else ts_val, "end": max(cur_end, ts_val)})
            cur_text = piece
            cur_start = ts_val
            cur_end = max(ts_val + 0.08, min(next_ts, ts_val + 0.45))
        else:
            if cur_start is None:
                cur_start = ts_val
            cur_text += piece
            cur_end = max(cur_end, min(next_ts, ts_val + 0.45))
    if cur_text and cur_start is not None:
        words.append({"word": cur_text, "start": cur_start, "end": max(cur_start + 0.12, cur_end)})
    return words


COHERE_MODEL_ID = "CohereLabs/cohere-transcribe-2.0"
COHERE_ENGINE_LABEL = "Cohere Transcribe 2.0"
COHERE_SUPPORTED_LANGS = {"en", "fr", "de", "it", "es", "pt", "el", "nl", "pl", "ja", "vi", "ko", "zh", "ar"}


def _parse_semver_tuple(ver_str: str) -> Tuple[int, int, int]:
    nums = [int(m) for m in re.findall(r"\d+", ver_str or "")[:3]]
    while len(nums) < 3:
        nums.append(0)
    return (nums[0], nums[1], nums[2])


def _cohere_deps_ready() -> bool:
    """Check installed package metadata without importing transformers prematurely."""
    try:
        tf_ver = importlib.metadata.version("transformers")
        if _parse_semver_tuple(tf_ver) < (5, 27, 0):
            return False
        importlib.metadata.version("accelerate")
        importlib.metadata.version("soundfile")
        importlib.metadata.version("hf_transfer")
        return True
    except Exception:
        return False


def _sync_hf_transfer_env() -> None:
    """Prevent huggingface_hub from raising if hf_transfer is unavailable."""
    if importlib.util.find_spec("hf_transfer") is not None:
        os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "1"
    else:
        os.environ["HF_HUB_ENABLE_HF_TRANSFER"] = "0"


def _ensure_cohere_deps(gpu: Dict[str, Any]) -> None:
    if _cohere_deps_ready():
        return
    with StageHeartbeat(
        "Installing Cohere Transcribe 2.0 runtime (uv)...",
        18,
        gpu=gpu["gpu_tier"],
        engine=COHERE_ENGINE_LABEL,
    ):
        try:
            run_pip(["transformers[torch,audio]>=5.27.0", "accelerate", "hf_transfer", "soundfile"])
        except Exception:
            run_pip(
                [
                    "transformers[torch,audio] @ git+https://github.com/huggingface/transformers.git",
                    "accelerate",
                    "hf_transfer",
                    "soundfile",
                ]
            )


def _extract_cohere_words(timestamp_results: Any, offset_sec: float) -> List[Dict[str, Any]]:
    """Normalize word-level timestamps from Cohere processor.align_word_timestamps()."""
    if not timestamp_results:
        return []

    raw_items: List[Dict[str, Any]] = []
    if isinstance(timestamp_results, dict):
        chunks = timestamp_results.get("chunks") or timestamp_results.get("words")
        if isinstance(chunks, list):
            raw_items.extend([c for c in chunks if isinstance(c, dict)])
        elif "text" in timestamp_results or "word" in timestamp_results:
            raw_items.append(timestamp_results)
    elif isinstance(timestamp_results, list):
        for entry in timestamp_results:
            if not isinstance(entry, dict):
                continue
            chunks = entry.get("chunks") or entry.get("words")
            if isinstance(chunks, list):
                raw_items.extend([c for c in chunks if isinstance(c, dict)])
            elif "text" in entry or "word" in entry:
                raw_items.append(entry)

    words: List[Dict[str, Any]] = []
    last_end = offset_sec
    for item in raw_items:
        token = str(item.get("text") or item.get("word") or "").strip()
        if not token:
            continue
        start_raw: Optional[float] = None
        end_raw: Optional[float] = None
        ts = item.get("timestamp")
        if isinstance(ts, (list, tuple)) and len(ts) >= 1:
            if ts[0] is not None:
                start_raw = float(ts[0])
            if len(ts) >= 2 and ts[1] is not None:
                end_raw = float(ts[1])
        else:
            if item.get("start") is not None:
                start_raw = float(item["start"])
            if item.get("end") is not None:
                end_raw = float(item["end"])

        start_s = (start_raw + offset_sec) if start_raw is not None else last_end
        end_s = (end_raw + offset_sec) if end_raw is not None else (start_s + 0.25)
        if end_s < start_s:
            end_s = start_s + 0.15
        words.append({"word": token, "start": round(start_s, 3), "end": round(end_s, 3)})
        last_end = end_s
    return words


def _build_cohere_inputs(processor: Any, chunk_path: Path, lang_code: str, model: Any) -> Any:
    import soundfile as sf
    import torch

    def _call(audio_arg: Any, extra_sr: Optional[int] = None) -> Any:
        kwargs: Dict[str, Any] = {"language": lang_code}
        if extra_sr is not None:
            kwargs["sampling_rate"] = extra_sr
        try:
            return processor.apply_transcription_request(audio_arg, transcript_mode="clean", **kwargs)
        except TypeError:
            return processor.apply_transcription_request(audio_arg, **kwargs)

    try:
        raw_inputs = _call(str(chunk_path))
    except Exception:
        waveform, sr = sf.read(str(chunk_path), dtype="float32", always_2d=False)
        if getattr(waveform, "ndim", 1) > 1:
            waveform = waveform.mean(axis=1)
        raw_inputs = _call(waveform, extra_sr=int(sr))

    try:
        return raw_inputs.to(model.device, dtype=model.dtype)
    except Exception:
        moved: Dict[str, Any] = {}
        for k, v in dict(raw_inputs).items():
            if isinstance(v, torch.Tensor):
                if v.is_floating_point():
                    moved[k] = v.to(device=model.device, dtype=model.dtype)
                else:
                    moved[k] = v.to(device=model.device)
            else:
                moved[k] = v
        return moved


def _decode_cohere_text(processor: Any, outputs: Any, audio_chunk_index: Any) -> Tuple[Any, str]:
    seq = getattr(outputs, "sequences", outputs)
    if isinstance(seq, tuple) and seq:
        seq = seq[0]
    decoded: Any = None
    if audio_chunk_index is not None:
        try:
            decoded = processor.decode(seq, skip_special_tokens=True, audio_chunk_index=audio_chunk_index)
        except TypeError:
            decoded = None
    if decoded is None:
        try:
            decoded = processor.decode(seq, skip_special_tokens=True)
        except Exception:
            decoded = processor.batch_decode(seq, skip_special_tokens=True)

    if isinstance(decoded, str):
        return decoded, decoded.strip()
    if isinstance(decoded, list):
        parts = [str(x or "").strip() for x in decoded if str(x or "").strip()]
        return decoded, " ".join(parts).strip()
    return str(decoded or ""), str(decoded or "").strip()


def run_cohere_transcribe_2(
    audio_path: Path,
    gpu: Dict[str, Any],
    *,
    language: str = "en",
) -> Tuple[List[Dict[str, Any]], str]:
    """Primary ASR using CohereLabs/cohere-transcribe-2.0 (2B open-weight Apache 2.0) with 10 ms word timestamps."""
    import torch

    lang_code = "en" if (not language or language == "auto") else language
    cache = _get_cache()
    cache_key = "cohere_transcribe_2_0"
    _evict_other_engines(cache_key)

    if cache_key not in cache:
        _ensure_cohere_deps(gpu)
        _sync_hf_transfer_env()
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor  # type: ignore

        if gpu["torch_dtype"] == "bfloat16":
            torch_dtype = torch.bfloat16
        elif gpu["torch_dtype"] == "float16":
            torch_dtype = torch.float16
        else:
            torch_dtype = torch.float32

        with StageHeartbeat(
            f"Loading Cohere Transcribe 2.0 ({gpu['torch_dtype']}, hf_transfer)...",
            30,
            gpu=gpu["gpu_tier"],
            engine=COHERE_ENGINE_LABEL,
        ):
            processor = AutoProcessor.from_pretrained(COHERE_MODEL_ID)
            try:
                model = AutoModelForSpeechSeq2Seq.from_pretrained(
                    COHERE_MODEL_ID,
                    dtype=torch_dtype,
                    device_map="auto" if torch.cuda.is_available() else None,
                )
            except TypeError:
                model = AutoModelForSpeechSeq2Seq.from_pretrained(
                    COHERE_MODEL_ID,
                    torch_dtype=torch_dtype,
                    device_map="auto" if torch.cuda.is_available() else None,
                )
            except Exception:
                model = AutoModelForSpeechSeq2Seq.from_pretrained(
                    COHERE_MODEL_ID,
                    torch_dtype=torch_dtype,
                )
                if torch.cuda.is_available():
                    model = model.to("cuda")
            model.eval()
        cache[cache_key] = (processor, model)

    import soundfile as sf

    processor, model = cache[cache_key]
    chunks = split_audio_on_silence(audio_path, target_chunk_sec=180.0)
    tmp_chunk_dir = chunks[0][0].parent if (chunks and chunks[0][0] != audio_path) else None
    all_cues: List[Dict[str, Any]] = []

    try:
        for idx, (chunk_path, offset_sec) in enumerate(chunks):
            pct = 38.0 + (idx / max(1, len(chunks))) * 54.0
            with StageHeartbeat(
                f"Transcribing on {gpu['gpu_tier']} via {COHERE_ENGINE_LABEL} ({idx + 1}/{len(chunks)})",
                pct,
                gpu=gpu["gpu_tier"],
                engine=COHERE_ENGINE_LABEL,
            ):
                chunk_info = sf.info(str(chunk_path))
                chunk_dur_sec = (
                    float(chunk_info.frames) / float(chunk_info.samplerate)
                    if chunk_info.samplerate > 0
                    else 180.0
                )
                inputs = _build_cohere_inputs(processor, chunk_path, lang_code, model)
                audio_chunk_index = inputs.get("audio_chunk_index") if hasattr(inputs, "get") else None
                attention_mask = inputs.get("attention_mask") if hasattr(inputs, "get") else None

                with torch.inference_mode():
                    try:
                        outputs = model.generate(**inputs, return_alignment_logits=True)
                    except TypeError:
                        gen_inputs = {k: v for k, v in dict(inputs).items() if k != "audio_chunk_index"}
                        try:
                            outputs = model.generate(**gen_inputs, return_alignment_logits=True)
                        except TypeError:
                            outputs = model.generate(**gen_inputs)

                decoded_for_align, plain_text = _decode_cohere_text(processor, outputs, audio_chunk_index)
                alignment_logits = getattr(outputs, "alignment_logits", None)

                chunk_words: List[Dict[str, Any]] = []
                if alignment_logits is not None and hasattr(processor, "align_word_timestamps") and plain_text:
                    for cand_texts in (
                        decoded_for_align,
                        [plain_text] if isinstance(decoded_for_align, str) else plain_text,
                    ):
                        try:
                            align_kwargs: Dict[str, Any] = {
                                "texts": cand_texts,
                                "alignment_logits": alignment_logits,
                                "attention_mask": attention_mask,
                                "language": lang_code,
                            }
                            if audio_chunk_index is not None:
                                align_kwargs["audio_chunk_index"] = audio_chunk_index
                            ts_results = processor.align_word_timestamps(**align_kwargs)
                            chunk_words = _extract_cohere_words(ts_results, offset_sec)
                            if chunk_words:
                                break
                        except Exception:
                            chunk_words = []

                if chunk_words:
                    all_cues.extend(group_words_into_cues(chunk_words))
                elif plain_text:
                    all_cues.extend(_split_long_segment_into_cues(offset_sec, offset_sec + chunk_dur_sec, plain_text))

                del inputs, outputs
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
    finally:
        if tmp_chunk_dir is not None and tmp_chunk_dir.exists():
            shutil.rmtree(tmp_chunk_dir, ignore_errors=True)

    cues = clean_hallucinated_cues(all_cues)
    return cues, lang_code


def run_whisperx(
    audio_path: Path,
    gpu: Dict[str, Any],
    *,
    language: str,
    task: str,
) -> Tuple[List[Dict[str, Any]], str]:
    """Multilingual / Translation / Fallback ASR using fast faster-whisper large-v3 + Silero VAD + word timestamps."""
    import torch

    cache = _get_cache()
    cache_key = f"faster_whisper_large_v3_{gpu['compute_type']}"
    _evict_other_engines(cache_key)

    if cache_key not in cache:
        try:
            from faster_whisper import WhisperModel  # type: ignore
        except ImportError:
            with StageHeartbeat("Installing fast Whisper large-v3 runtime (uv)...", 22, gpu=gpu["gpu_tier"], engine="Whisper large-v3"):
                run_pip(["faster-whisper", "hf_transfer", "soundfile"])
            from faster_whisper import WhisperModel  # type: ignore

        _sync_hf_transfer_env()
        preload_nvidia_cuda_libs()
        with StageHeartbeat(
            f"Loading Whisper large-v3 ({gpu['compute_type']}, batch {gpu['batch_size']})...",
            36,
            gpu=gpu["gpu_tier"],
            engine="Whisper large-v3",
        ):
            device = "cuda" if torch.cuda.is_available() else "cpu"
            compute_type = gpu["compute_type"] if device == "cuda" else "int8"
            try:
                model = WhisperModel("large-v3", device=device, compute_type=compute_type)
            except Exception as load_exc:
                if device == "cuda" and any(k in str(load_exc).lower() for k in ("cublas", "cudnn", "cuda", ".so")):
                    run_pip(["nvidia-cublas-cu12", "nvidia-cudnn-cu12==9.*"])
                    preload_nvidia_cuda_libs()
                model = WhisperModel("large-v3", device=device, compute_type="float16" if device == "cuda" else "int8")
        cache[cache_key] = model

    model = cache[cache_key]
    lang_arg = None if (not language or language == "auto") else language
    with StageHeartbeat(
        f"{'Translating' if task == 'translate' else 'Transcribing'} on {gpu['gpu_tier']} via Whisper large-v3",
        54,
        gpu=gpu["gpu_tier"],
        engine="Whisper large-v3",
    ):
        try:
            from faster_whisper import BatchedInferencePipeline  # type: ignore

            batched = BatchedInferencePipeline(model=model)
            segments_iter, info = batched.transcribe(
                str(audio_path),
                batch_size=int(gpu["batch_size"]),
                language=lang_arg,
                task="translate" if task == "translate" else "transcribe",
                beam_size=5,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 500},
                word_timestamps=True,
                condition_on_previous_text=False,
            )
        except Exception:
            segments_iter, info = model.transcribe(
                str(audio_path),
                language=lang_arg,
                task="translate" if task == "translate" else "transcribe",
                beam_size=5,
                vad_filter=True,
                vad_parameters={"min_silence_duration_ms": 500},
                word_timestamps=True,
                condition_on_previous_text=False,
            )
        segments = list(segments_iter)

    detected_lang = str(getattr(info, "language", None) or lang_arg or "en")
    all_words: List[Dict[str, Any]] = []
    raw_cues: List[Dict[str, Any]] = []
    for seg in segments:
        seg_words = getattr(seg, "words", None)
        if seg_words:
            for w in seg_words:
                wt = str(getattr(w, "word", "") or "").strip()
                if wt:
                    all_words.append(
                        {
                            "word": wt,
                            "start": float(getattr(w, "start", seg.start)),
                            "end": float(getattr(w, "end", seg.end)),
                        }
                    )
        else:
            txt = str(getattr(seg, "text", "") or "").strip()
            if txt:
                raw_cues.extend(_split_long_segment_into_cues(float(seg.start), float(seg.end), txt))

    cues = group_words_into_cues(all_words) if all_words else raw_cues
    return clean_hallucinated_cues(cues), ("en" if task == "translate" else detected_lang)


def _fmt_ts_srt(sec: float) -> str:
    ms = max(0, int(round(sec * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms_rem = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms_rem:03d}"


def _fmt_ts_vtt(sec: float) -> str:
    ms = max(0, int(round(sec * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms_rem = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms_rem:03d}"


def write_outputs_atomic(stem: Path, cues: List[Dict[str, Any]], meta: Dict[str, Any]) -> None:
    srt_lines: List[str] = []
    vtt_lines: List[str] = ["WEBVTT", ""]
    for idx, c in enumerate(cues, start=1):
        srt_lines.append(str(idx))
        srt_lines.append(f"{_fmt_ts_srt(c['start'])} --> {_fmt_ts_srt(c['end'])}")
        srt_lines.append(c["text"])
        srt_lines.append("")

        vtt_lines.append(f"{_fmt_ts_vtt(c['start'])} --> {_fmt_ts_vtt(c['end'])}")
        vtt_lines.append(c["text"])
        vtt_lines.append("")

    for suffix, content in (
        (".srt", "\n".join(srt_lines)),
        (".vtt", "\n".join(vtt_lines)),
        (".meta.json", json.dumps(meta, ensure_ascii=False, indent=2)),
    ):
        final_p = Path(f"{stem}{suffix}")
        tmp_p = Path(f"{stem}{suffix}.tmp")
        tmp_p.write_text(content, encoding="utf-8")
        os.replace(tmp_p, final_p)


def main() -> None:
    t0 = time.monotonic()
    cfg = json.loads(JOB_CONFIG_PATH.read_text(encoding="utf-8"))
    audio_path = Path(cfg["audio_path"])
    output_stem = Path(cfg["output_stem"])
    language = str(cfg.get("language") or "en").strip().lower()
    task = str(cfg.get("task") or "transcribe").strip().lower()
    engine_pref = str(cfg.get("engine") or "auto").strip().lower()

    gpu = detect_gpu_profile()
    emit(f"Initialized {gpu['gpu_tier']} ({gpu['vram_gb']} GB, {gpu['compute_type']})", 10, gpu=gpu["gpu_tier"])

    use_cohere = (
        task == "transcribe"
        and engine_pref != "whisperx"
        and (
            engine_pref == "cohere"
            or (language != "auto" and language in COHERE_SUPPORTED_LANGS)
        )
    )

    cues: List[Dict[str, Any]] = []
    detected_lang = language if language != "auto" else "en"
    engine_used = COHERE_ENGINE_LABEL if use_cohere else "Whisper large-v3"
    fallback_reason = ""

    if use_cohere:
        try:
            cues, detected_lang = run_cohere_transcribe_2(audio_path, gpu, language=detected_lang)
            if not cues:
                raise RuntimeError("Cohere Transcribe 2.0 returned 0 subtitle cues")
        except Exception as exc:
            err_brief = f"{type(exc).__name__}: {str(exc)[:140]}"
            fallback_reason = f"Cohere fallback ({err_brief})"
            engine_used = "Whisper large-v3"
            emit(
                f"Cohere notice ({err_brief}) — falling back to Whisper large-v3 on {gpu['gpu_tier']}...",
                42,
                gpu=gpu["gpu_tier"],
                engine=engine_used,
            )
            cues, detected_lang = run_whisperx(audio_path, gpu, language=language, task=task)
    else:
        engine_used = "Whisper large-v3"
        cues, detected_lang = run_whisperx(audio_path, gpu, language=language, task=task)

    emit("Finalizing SRT, VTT & transcript metadata...", 95, gpu=gpu["gpu_tier"], engine=engine_used)
    meta = {
        "gpu_tier": gpu["gpu_tier"],
        "gpu_name": gpu["gpu_name"],
        "vram_gb": gpu["vram_gb"],
        "compute_type": gpu["compute_type"],
        "batch_size": gpu["batch_size"],
        "engine": engine_used,
        "fallback_reason": fallback_reason,
        "language": detected_lang,
        "task": task,
        "cue_count": len(cues),
        "elapsed_seconds": round(time.monotonic() - t0, 2),
    }
    write_outputs_atomic(output_stem, cues, meta)
    emit(
        f"Transcribed on {gpu['gpu_tier']} via {engine_used} ({len(cues)} cues)",
        100,
        gpu=gpu["gpu_tier"],
        engine=engine_used,
        cue_count=len(cues),
        language=detected_lang,
    )


if __name__ == "__main__":
    main()
