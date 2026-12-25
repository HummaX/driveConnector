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
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional, Tuple


JOB_CONFIG_PATH = Path("/content/lumio_job.json")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
os.environ.setdefault("TQDM_DISABLE", "1")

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
    cmd = [sys.executable, "-m", "pip", "install", "-q", "--upgrade-strategy", "only-if-needed", *packages]
    subprocess.check_call(cmd)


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
    """Preload cuBLAS / cuDNN 9 shared libraries via ctypes.CDLL so WhisperX/CTranslate2 never fail linking."""
    patterns = [
        "/usr/local/lib/python*/dist-packages/nvidia/cublas/lib/libcublas*.so*",
        "/usr/local/lib/python*/dist-packages/nvidia/cudnn/lib/libcudnn*.so*",
    ]
    for pat in patterns:
        for so_path in sorted(glob.glob(pat)):
            try:
                ctypes.CDLL(so_path, mode=ctypes.RTLD_GLOBAL)
            except OSError:
                pass


def split_audio_on_silence(audio_path: Path, target_chunk_sec: float = 780.0) -> List[Tuple[Path, float]]:
    """Split 40-60+ min FLAC into ~13-min chunks near low-energy silence valleys with exact offsets."""
    import numpy as np
    import soundfile as sf

    info = sf.info(str(audio_path))
    sr = int(info.samplerate)
    total_frames = int(info.frames)
    total_sec = total_frames / float(sr) if sr > 0 else 0.0
    if total_sec <= target_chunk_sec + 120.0:
        return [(audio_path, 0.0)]

    data, sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
    if data.ndim > 1:
        data = data.mean(axis=1)

    chunks: List[Tuple[Path, float]] = []
    start_sample = 0
    window_samples = int(sr * 0.25)  # 250 ms energy window
    search_margin = int(sr * 90.0)   # search +/- 90s around target split for quietest valley
    step_samples = int(sr * target_chunk_sec)
    tmp_dir = Path(tempfile.mkdtemp(prefix="lumio_chunks_"))

    idx = 0
    while start_sample < len(data):
        if len(data) - start_sample <= step_samples + search_margin:
            end_sample = len(data)
        else:
            ideal = start_sample + step_samples
            lo = max(start_sample + int(sr * 300), ideal - search_margin)
            hi = min(len(data) - int(sr * 30), ideal + search_margin)
            best_pos = ideal
            best_energy = float("inf")
            for pos in range(lo, hi, window_samples):
                seg = data[pos : pos + window_samples]
                if len(seg) == 0:
                    continue
                rms = float(np.sqrt(np.mean(seg * seg)))
                if rms < best_energy:
                    best_energy = rms
                    best_pos = pos + window_samples // 2
            end_sample = best_pos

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


def run_parakeet_v3(audio_path: Path, gpu: Dict[str, Any]) -> Tuple[List[Dict[str, Any]], str]:
    """Primary English ASR using NVIDIA Parakeet TDT 0.6B v3 with long-audio chunking safety."""
    import torch

    cache = _get_cache()
    cache_key = "parakeet_v3"
    _evict_other_engines(cache_key)

    if cache_key not in cache:
        try:
            import nemo.collections.asr as nemo_asr  # type: ignore
        except ImportError:
            with StageHeartbeat("Installing NVIDIA NeMo ASR runtime...", 18, gpu=gpu["gpu_tier"], engine="Parakeet v3"):
                run_pip(["nemo_toolkit[asr]", "soundfile"])
            import nemo.collections.asr as nemo_asr  # type: ignore

        with StageHeartbeat("Loading NVIDIA Parakeet TDT 0.6B v3...", 32, gpu=gpu["gpu_tier"], engine="Parakeet v3"):
            model = nemo_asr.models.ASRModel.from_pretrained(model_name="nvidia/parakeet-tdt-0.6b-v3")
            model.eval()
            if torch.cuda.is_available():
                model = model.to("cuda")
            # Mandatory long-audio attention & subsampling safety for 40-60+ min files
            try:
                model.change_attention_model("rel_pos_local_attn", [256, 256])
            except Exception:
                pass
            try:
                model.change_subsampling_conv_chunking_factor(1)
            except Exception:
                pass
        cache[cache_key] = model

    asr_model = cache[cache_key]
    chunks = split_audio_on_silence(audio_path, target_chunk_sec=780.0)
    all_words: List[Dict[str, Any]] = []
    amp_dtype = torch.bfloat16 if gpu["torch_dtype"] == "bfloat16" else torch.float16

    for idx, (chunk_path, offset_sec) in enumerate(chunks):
        pct = 40.0 + (idx / max(1, len(chunks))) * 50.0
        with StageHeartbeat(
            f"Transcribing on {gpu['gpu_tier']} via Parakeet v3 ({idx + 1}/{len(chunks)})",
            pct,
            gpu=gpu["gpu_tier"],
            engine="Parakeet v3",
        ):
            # Do NOT pass preserve_alignments=True; use AMP autocast so NeMo STFT stays fp32-safe
            if torch.cuda.is_available():
                try:
                    with torch.inference_mode(), torch.amp.autocast("cuda", dtype=amp_dtype):
                        outputs = asr_model.transcribe([str(chunk_path)], timestamps=True)
                except Exception:
                    with torch.inference_mode():
                        outputs = asr_model.transcribe([str(chunk_path)], timestamps=True)
            else:
                with torch.inference_mode():
                    outputs = asr_model.transcribe([str(chunk_path)], timestamps=True)
        if not outputs:
            continue
        first = outputs[0]
        ts = getattr(first, "timestamp", None)
        word_entries = ts.get("word") if isinstance(ts, dict) else None
        if isinstance(word_entries, list) and word_entries:
            for w in word_entries:
                w_text = str(w.get("word") or w.get("char") or "").strip()
                if not w_text:
                    continue
                all_words.append(
                    {
                        "word": w_text,
                        "start": float(w.get("start", 0.0)) + offset_sec,
                        "end": float(w.get("end", 0.0)) + offset_sec,
                    }
                )

    cues = clean_hallucinated_cues(group_words_into_cues(all_words))
    return cues, "en"


def run_whisperx(
    audio_path: Path,
    gpu: Dict[str, Any],
    *,
    language: str,
    task: str,
) -> Tuple[List[Dict[str, Any]], str]:
    """Multilingual / Translation / Fallback ASR using WhisperX large-v3 + VAD + wav2vec2 alignment."""
    import torch

    cache = _get_cache()
    cache_key = f"whisperx_large_v3_{gpu['compute_type']}"
    _evict_other_engines(cache_key)

    if cache_key not in cache:
        try:
            import whisperx  # type: ignore
        except ImportError:
            with StageHeartbeat("Installing WhisperX large-v3 GPU runtime...", 18, gpu=gpu["gpu_tier"], engine="WhisperX large-v3"):
                run_pip(["whisperx[fast]", "nvidia-cublas-cu12", "nvidia-cudnn-cu12==9.*", "soundfile"])
            import whisperx  # type: ignore

        preload_nvidia_cuda_libs()
        with StageHeartbeat(
            f"Loading WhisperX large-v3 ({gpu['compute_type']}, batch {gpu['batch_size']})...",
            34,
            gpu=gpu["gpu_tier"],
            engine="WhisperX large-v3",
        ):
            device = "cuda" if torch.cuda.is_available() else "cpu"
            asr_options = {
                "condition_on_previous_text": False,
                "beam_size": 5,
                "temperatures": [0.0, 0.2, 0.4],
            }
            try:
                model = whisperx.load_model(
                    "large-v3",
                    device,
                    compute_type=gpu["compute_type"],
                    vad_method="silero",
                    asr_options=asr_options,
                )
            except Exception:
                model = whisperx.load_model(
                    "large-v3",
                    device,
                    compute_type=gpu["compute_type"],
                    asr_options=asr_options,
                )
        cache[cache_key] = model

    import whisperx  # type: ignore

    model = cache[cache_key]
    device = "cuda" if torch.cuda.is_available() else "cpu"
    with StageHeartbeat(
        f"{'Translating' if task == 'translate' else 'Transcribing'} on {gpu['gpu_tier']} via WhisperX large-v3",
        52,
        gpu=gpu["gpu_tier"],
        engine="WhisperX large-v3",
    ):
        audio = whisperx.load_audio(str(audio_path))
        lang_arg = None if (not language or language == "auto") else language
        result = model.transcribe(
            audio,
            batch_size=int(gpu["batch_size"]),
            language=lang_arg,
            task="translate" if task == "translate" else "transcribe",
        )
    detected_lang = str(result.get("language") or lang_arg or "en")

    # Forced alignment via wav2vec2 when transcribing and language is supported
    if task != "translate" and result.get("segments"):
        with StageHeartbeat("Running wav2vec2 word-level alignment...", 78, gpu=gpu["gpu_tier"], engine="WhisperX large-v3"):
            try:
                align_model, align_meta = whisperx.load_align_model(language_code=detected_lang, device=device)
                result = whisperx.align(
                    result["segments"], align_model, align_meta, audio, device, return_char_alignments=False
                )
                del align_model
                gc.collect()
                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:
                pass

    raw_cues: List[Dict[str, Any]] = []
    for seg in result.get("segments") or []:
        txt = str(seg.get("text") or "").strip()
        if not txt:
            continue
        raw_cues.append(
            {
                "start": float(seg.get("start", 0.0)),
                "end": float(seg.get("end", 0.0)),
                "text": txt,
            }
        )
    return clean_hallucinated_cues(raw_cues), ("en" if task == "translate" else detected_lang)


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

    use_parakeet = (
        task == "transcribe"
        and engine_pref != "whisperx"
        and (language == "en" or engine_pref == "parakeet")
    )

    cues: List[Dict[str, Any]] = []
    detected_lang = language if language != "auto" else "en"
    engine_used = "Parakeet v3" if use_parakeet else "WhisperX large-v3"
    fallback_reason = ""

    if use_parakeet:
        try:
            cues, detected_lang = run_parakeet_v3(audio_path, gpu)
            if not cues:
                raise RuntimeError("Parakeet returned 0 subtitle cues")
        except Exception as exc:
            fallback_reason = f"Parakeet fallback: {str(exc)[:180]}"
            engine_used = "WhisperX large-v3"
            emit(
                f"Falling back to WhisperX large-v3 on {gpu['gpu_tier']}...",
                42,
                gpu=gpu["gpu_tier"],
                engine=engine_used,
            )
            cues, detected_lang = run_whisperx(audio_path, gpu, language=language, task=task)
    else:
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
