"""Headless google-colab-cli multi-account OAuth, isolated profiles, encrypted MongoDB persistence, and GPU preferences."""

import asyncio
import base64
from datetime import datetime, timezone
import hashlib
import hmac
import io
import json
import logging
import os
from pathlib import Path
import re
import shutil
import tarfile
import tempfile
import time
from typing import Any, Dict, List, Optional, Set, Tuple
import uuid

try:
    import pty  # type: ignore
except ImportError:  # Windows dev environments
    pty = None  # type: ignore

try:
    from backend.config import settings
except ImportError:  # pragma: no cover
    from config import settings  # type: ignore

logger = logging.getLogger("driveconnector.colab_ai")

GPU_FALLBACK_LADDER: List[str] = ["H100", "G4", "A100", "L4", "T4"]
VALID_GPU_PREFERENCES: Tuple[str, ...] = ("auto_best", "H100", "G4", "A100", "L4", "T4")

_STATE_SETTING_KEY = "colab_ai_accounts_state"
_PROFILE_SETTING_PREFIX = "colab_ai_profile:"
_OAUTH_TIMEOUT_SECONDS = 600.0
_PENDING_OAUTH: Dict[str, Dict[str, Any]] = {}
_MEMORY_STATE: Dict[str, Any] = {
    "accounts": [],
    "gpu_preference": "auto_best",
    "active_account_id": "",
    "auto_fallback": True,
}
_MEMORY_PROFILES: Dict[str, str] = {}

_OAUTH_URL_RE = re.compile(r"(https://accounts\.google\.com/[^\s\"'<>]+)")
_EMAIL_RE = re.compile(r"([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})")
_CU_RE = re.compile(r"(?:compute\s+units?|balance|available|remaining)[^\d]{0,24}(\d+(?:\.\d+)?)", re.IGNORECASE)


def get_colab_profiles_root() -> Path:
    """Resolve base directory for isolated google-colab-cli account profiles."""
    override = os.environ.get("COLAB_PROFILES_DIR", "").strip()
    if override:
        root = Path(override)
    else:
        data_dir = Path("/data/colab_profiles")
        if os.name == "posix" and Path("/data").is_dir() and os.access("/data", os.W_OK):
            root = data_dir
        else:
            root = Path(settings.STORAGE_DIR).resolve() / "colab_profiles"
    root.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(root, 0o700)
    except OSError:
        pass
    return root


def _derive_key_bytes() -> bytes:
    secret = str(getattr(settings, "JWT_SECRET_KEY", "") or "lumio-colab-fallback-key").encode("utf-8")
    return hashlib.sha256(b"lumio-colab-profile-v1:" + secret).digest()


def _encrypt_blob(raw: bytes) -> str:
    """Encrypt raw profile archive bytes using Fernet when available, else authenticated SHA-256 stream cipher."""
    key = _derive_key_bytes()
    try:
        from cryptography.fernet import Fernet  # type: ignore

        f = Fernet(base64.urlsafe_b64encode(key))
        return "fernet:" + f.encrypt(raw).decode("ascii")
    except Exception:
        nonce = os.urandom(16)
        out = bytearray(len(raw))
        counter = 0
        pos = 0
        while pos < len(raw):
            block = hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest()
            take = min(len(block), len(raw) - pos)
            for i in range(take):
                out[pos + i] = raw[pos + i] ^ block[i]
            pos += take
            counter += 1
        tag = hmac.new(key, nonce + bytes(out), hashlib.sha256).digest()
        return "s256:" + base64.b64encode(nonce + tag + bytes(out)).decode("ascii")


def _decrypt_blob(token: str) -> bytes:
    """Decrypt profile archive bytes stored in MongoDB."""
    key = _derive_key_bytes()
    if token.startswith("fernet:"):
        from cryptography.fernet import Fernet  # type: ignore

        f = Fernet(base64.urlsafe_b64encode(key))
        return f.decrypt(token[len("fernet:") :].encode("ascii"))
    if token.startswith("s256:"):
        blob = base64.b64decode(token[len("s256:") :].encode("ascii"))
        if len(blob) < 48:
            raise ValueError("Corrupted encrypted profile payload.")
        nonce, tag, ciphertext = blob[:16], blob[16:48], blob[48:]
        expected = hmac.new(key, nonce + ciphertext, hashlib.sha256).digest()
        if not hmac.compare_digest(tag, expected):
            raise ValueError("Encrypted profile integrity check failed.")
        out = bytearray(len(ciphertext))
        counter = 0
        pos = 0
        while pos < len(ciphertext):
            block = hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest()
            take = min(len(block), len(ciphertext) - pos)
            for i in range(take):
                out[pos + i] = ciphertext[pos + i] ^ block[i]
            pos += take
            counter += 1
        return bytes(out)
    raise ValueError("Unsupported encrypted profile format.")


def _enforce_strict_permissions(profile_dir: Path) -> None:
    """Set 0700 on profile directories and 0600 on credential/keyring files."""
    if os.name != "posix":
        return
    try:
        os.chmod(profile_dir, 0o700)
    except OSError:
        pass
    for root, dirs, files in os.walk(profile_dir):
        for d in dirs:
            try:
                os.chmod(os.path.join(root, d), 0o700)
            except OSError:
                pass
        for f in files:
            try:
                os.chmod(os.path.join(root, f), 0o600)
            except OSError:
                pass


def build_isolated_colab_env(profile_dir: Path) -> Tuple[Dict[str, str], Path]:
    """Construct headless isolated environment + sessions.json config path for one Google AI account."""
    profile_dir.mkdir(parents=True, exist_ok=True)
    cfg_dir = profile_dir / ".config"
    data_dir = profile_dir / ".local" / "share"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)
    config_path = profile_dir / "sessions.json"

    env = dict(os.environ)
    env["HOME"] = str(profile_dir)
    env["USERPROFILE"] = str(profile_dir)
    env["XDG_CONFIG_HOME"] = str(cfg_dir)
    env["XDG_DATA_HOME"] = str(data_dir)
    env["PYTHON_KEYRING_BACKEND"] = "keyrings.alt.file.PlaintextKeyring"
    env["COLAB_CLI_ASSIGN_RETRIES"] = "0"
    env["PYTHONUNBUFFERED"] = "1"
    env["NO_COLOR"] = "1"
    # Prevent google-colab-cli from attempting to launch a browser on a headless VPS
    env["BROWSER"] = "true"
    _enforce_strict_permissions(profile_dir)
    return env, config_path


def _pack_profile_dir(profile_dir: Path) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for item in profile_dir.rglob("*"):
            if item.is_file():
                rel = item.relative_to(profile_dir)
                tf.add(item, arcname=str(rel).replace("\\", "/"))
    return buf.getvalue()


_STATE_LOCK = asyncio.Lock()


def _unpack_profile_dir(profile_dir: Path, raw_tgz: bytes) -> None:
    profile_dir.mkdir(parents=True, exist_ok=True)
    base_resolved = profile_dir.resolve()
    with tarfile.open(fileobj=io.BytesIO(raw_tgz), mode="r:gz") as tf:
        for member in tf.getmembers():
            if not member.isfile():
                continue
            target = (profile_dir / member.name).resolve()
            if not target.is_relative_to(base_resolved):
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            src = tf.extractfile(member)
            if src is not None:
                target.write_bytes(src.read())
    _enforce_strict_permissions(profile_dir)


async def _load_state(repo: Any) -> Dict[str, Any]:
    if repo is not None:
        try:
            doc = await repo.get_setting(_STATE_SETTING_KEY)
            if isinstance(doc, dict):
                return {
                    "accounts": [dict(a) for a in (doc.get("accounts") or []) if isinstance(a, dict)],
                    "gpu_preference": str(doc.get("gpu_preference") or "auto_best"),
                    "active_account_id": str(doc.get("active_account_id") or ""),
                    "auto_fallback": bool(doc.get("auto_fallback", True)),
                }
        except Exception as exc:
            logger.debug("Could not load Colab AI state from DB: %s", exc)
    return {
        "accounts": [dict(a) for a in _MEMORY_STATE.get("accounts", [])],
        "gpu_preference": str(_MEMORY_STATE.get("gpu_preference") or "auto_best"),
        "active_account_id": str(_MEMORY_STATE.get("active_account_id") or ""),
        "auto_fallback": bool(_MEMORY_STATE.get("auto_fallback", True)),
    }


async def _save_state(repo: Any, state: Dict[str, Any]) -> None:
    clean = {
        "accounts": [dict(a) for a in state.get("accounts") or []],
        "gpu_preference": state.get("gpu_preference") if state.get("gpu_preference") in VALID_GPU_PREFERENCES else "auto_best",
        "active_account_id": str(state.get("active_account_id") or ""),
        "auto_fallback": bool(state.get("auto_fallback", True)),
    }
    _MEMORY_STATE.clear()
    _MEMORY_STATE.update(clean)
    if repo is not None:
        try:
            await repo.save_setting(_STATE_SETTING_KEY, clean)
        except Exception as exc:
            logger.warning("Failed to save Colab AI state to MongoDB: %s", exc)


async def persist_account_profile(repo: Any, account_id: str, profile_dir: Path) -> None:
    """Encrypt and persist isolated profile keyring/session files to MongoDB."""
    raw = await asyncio.to_thread(_pack_profile_dir, profile_dir)
    enc = _encrypt_blob(raw)
    _MEMORY_PROFILES[account_id] = enc
    if repo is not None:
        try:
            await repo.save_setting(
                f"{_PROFILE_SETTING_PREFIX}{account_id}",
                {"account_id": account_id, "blob": enc, "updated_at": datetime.now(timezone.utc).isoformat()},
            )
        except Exception as exc:
            logger.warning("Failed to persist encrypted Colab profile %s: %s", account_id, exc)


async def hydrate_account_profile(repo: Any, account_id: str) -> Path:
    """Ensure local isolated profile directory exists and is hydrated from MongoDB if missing."""
    profile_dir = get_colab_profiles_root() / account_id
    has_files = profile_dir.is_dir() and any(profile_dir.rglob("*"))
    if has_files:
        _enforce_strict_permissions(profile_dir)
        return profile_dir

    enc = _MEMORY_PROFILES.get(account_id)
    if not enc and repo is not None:
        try:
            doc = await repo.get_setting(f"{_PROFILE_SETTING_PREFIX}{account_id}")
            if isinstance(doc, dict) and isinstance(doc.get("blob"), str):
                enc = doc["blob"]
        except Exception as exc:
            logger.debug("Could not read Colab profile %s from DB: %s", account_id, exc)

    if enc:
        raw = _decrypt_blob(enc)
        await asyncio.to_thread(_unpack_profile_dir, profile_dir, raw)
    else:
        profile_dir.mkdir(parents=True, exist_ok=True)
        _enforce_strict_permissions(profile_dir)
    return profile_dir


async def hydrate_all_profiles_on_boot(repo: Any) -> int:
    """Restore all connected Google AI account profiles from MongoDB on server startup."""
    state = await _load_state(repo)
    count = 0
    for acct in state.get("accounts") or []:
        aid = str(acct.get("account_id") or "").strip()
        if not aid:
            continue
        try:
            await hydrate_account_profile(repo, aid)
            count += 1
        except Exception as exc:
            logger.warning("Failed hydrating Colab profile %s: %s", aid, exc)
    return count


async def run_colab_cmd(
    args: List[str],
    *,
    env: Dict[str, str],
    config_path: Path,
    timeout: float = 45.0,
    include_config: bool = True,
) -> Tuple[int, str, str]:
    """Run a google-colab-cli command in an isolated account environment."""
    colab_bin = shutil.which("colab")
    if not colab_bin:
        raise RuntimeError("google-colab-cli ('colab') is not installed on this server.")
    cmd = [colab_bin]
    if include_config:
        cmd.extend(["--config", str(config_path)])
    cmd.extend(args)

    safe_env = dict(env)
    safe_env["COLAB_CLI_ASSIGN_RETRIES"] = "0"
    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=safe_env,
    )
    try:
        out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except Exception:
            pass
        try:
            await proc.wait()
        except Exception:
            pass
        raise RuntimeError(f"colab {' '.join(args[:2])} timed out after {int(timeout)}s.")
    return (
        int(proc.returncode or 0),
        (out_b or b"").decode("utf-8", errors="replace").strip(),
        (err_b or b"").decode("utf-8", errors="replace").strip(),
    )


async def check_colab_cli_status() -> Dict[str, Any]:
    """Check whether `colab` (google-colab-cli), `ffmpeg`, and `keyrings.alt` are installed."""
    colab_bin = shutil.which("colab")
    ffmpeg_bin = shutil.which("ffmpeg")
    colab_version = ""
    ffmpeg_version = ""
    keyring_alt_ok = False
    # Check isolated /opt/colab-cli-venv first (Docker bundle), then current Python
    venv_py = Path("/opt/colab-cli-venv/bin/python")
    if venv_py.is_file():
        try:
            proc = await asyncio.create_subprocess_exec(
                str(venv_py),
                "-c",
                "import keyrings.alt.file; print('ok')",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            out_b, _ = await asyncio.wait_for(proc.communicate(), timeout=8)
            keyring_alt_ok = proc.returncode == 0 and b"ok" in (out_b or b"")
        except Exception:
            keyring_alt_ok = False
    if not keyring_alt_ok:
        try:
            import keyrings.alt.file  # type: ignore  # noqa: F401

            keyring_alt_ok = True
        except Exception:
            keyring_alt_ok = False

    if colab_bin:
        for ver_arg in ("version", "--version"):
            try:
                proc = await asyncio.create_subprocess_exec(
                    colab_bin, ver_arg, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
                )
                out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=10)
                if proc.returncode == 0:
                    colab_version = ((out_b or err_b or b"").decode("utf-8", errors="replace").strip().splitlines() or [""])[0]
                    if colab_version:
                        break
            except Exception:
                continue
        if not colab_version:
            colab_version = "installed"

    if ffmpeg_bin:
        try:
            proc = await asyncio.create_subprocess_exec(
                ffmpeg_bin, "-version", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
            )
            out_b, _ = await asyncio.wait_for(proc.communicate(), timeout=10)
            ffmpeg_version = ((out_b or b"").decode("utf-8", errors="replace").strip().splitlines() or [""])[0]
        except Exception:
            ffmpeg_version = "installed"

    return {
        "colab_installed": bool(colab_bin),
        "colab_version": colab_version,
        "ffmpeg_installed": bool(ffmpeg_bin),
        "ffmpeg_version": ffmpeg_version,
        "keyring_alt_installed": keyring_alt_ok,
        "ready": bool(colab_bin and ffmpeg_bin),
        "gpu_ladder": list(GPU_FALLBACK_LADDER),
    }


def _parse_usage_output(raw: str) -> Tuple[Optional[float], str]:
    """Parse compute units and plan tier hint from `colab usage` output."""
    cu: Optional[float] = None
    m = _CU_RE.search(raw or "")
    if m:
        try:
            cu = round(float(m.group(1)), 2)
        except ValueError:
            cu = None
    if cu is None:
        # Fallback: look for any decimal/number right next to "CU"
        m2 = re.search(r"(\d+(?:\.\d+)?)\s*CUs?\b", raw or "", re.IGNORECASE)
        if m2:
            try:
                cu = round(float(m2.group(1)), 2)
            except ValueError:
                cu = None
    plan = ""
    low = (raw or "").lower()
    if "pro+" in low or "pro plus" in low or "ai ultra" in low:
        plan = "Pro+"
    elif "pro" in low or "ai plus" in low:
        plan = "Pro"
    elif "free" in low:
        plan = "Free"
    return cu, plan


def _cleanup_expired_oauth_sessions() -> None:
    now = time.monotonic()
    expired = [sid for sid, sess in _PENDING_OAUTH.items() if now - float(sess.get("created_at") or 0) > _OAUTH_TIMEOUT_SECONDS]
    for sid in expired:
        sess = _PENDING_OAUTH.pop(sid, None)
        if not sess:
            continue
        _terminate_pending_oauth(sess)


def _terminate_pending_oauth(sess: Dict[str, Any]) -> None:
    proc = sess.get("proc")
    if proc is not None and proc.returncode is None:
        try:
            proc.kill()
        except Exception:
            pass
    master_fd = sess.get("master_fd")
    if isinstance(master_fd, int):
        try:
            os.close(master_fd)
        except OSError:
            pass
    tmp_dir = sess.get("temp_dir")
    if tmp_dir and os.path.isdir(tmp_dir):
        shutil.rmtree(tmp_dir, ignore_errors=True)


async def start_colab_oauth_session() -> Dict[str, Any]:
    """Spawn headless `colab usage` in an isolated temp profile to capture the Google OAuth URL."""
    _cleanup_expired_oauth_sessions()
    colab_bin = shutil.which("colab")
    if not colab_bin:
        raise RuntimeError(
            "google-colab-cli ('colab') is not installed on the VPS. Install it with: pip install google-colab-cli keyrings.alt"
        )

    session_id = f"colab_oauth_{uuid.uuid4().hex[:12]}"
    temp_dir = Path(tempfile.mkdtemp(prefix="lumio_colab_oauth_"))
    env, config_path = build_isolated_colab_env(temp_dir)

    cmd = [colab_bin, "--config", str(config_path), "usage"]
    captured_text = ""
    auth_url = ""

    if pty is not None and os.name == "posix":
        master_fd, slave_fd = pty.openpty()
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                stdin=slave_fd,
                stdout=slave_fd,
                stderr=slave_fd,
                env=env,
                close_fds=True,
            )
        except Exception:
            try:
                os.close(master_fd)
            except OSError:
                pass
            try:
                os.close(slave_fd)
            except OSError:
                pass
            shutil.rmtree(temp_dir, ignore_errors=True)
            raise
        os.close(slave_fd)

        deadline = time.monotonic() + 20.0
        os.set_blocking(master_fd, False)
        while time.monotonic() < deadline:
            try:
                chunk = os.read(master_fd, 4096)
                if chunk:
                    captured_text += chunk.decode("utf-8", errors="replace")
                    m = _OAUTH_URL_RE.search(captured_text)
                    if m:
                        auth_url = m.group(1).strip().rstrip(".,)")
                        break
            except BlockingIOError:
                pass
            except OSError:
                break
            if proc.returncode is not None:
                break
            await asyncio.sleep(0.12)

        if not auth_url:
            _terminate_pending_oauth({"proc": proc, "master_fd": master_fd, "temp_dir": str(temp_dir)})
            raise RuntimeError(
                f"Could not capture Google OAuth URL from google-colab-cli. Output: {captured_text[:280]}"
            )

        _PENDING_OAUTH[session_id] = {
            "session_id": session_id,
            "proc": proc,
            "master_fd": master_fd,
            "temp_dir": str(temp_dir),
            "env": env,
            "config_path": str(config_path),
            "created_at": time.monotonic(),
        }
    else:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            env=env,
        )
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline and proc.stdout is not None:
            try:
                chunk = await asyncio.wait_for(proc.stdout.read(2048), timeout=0.5)
            except asyncio.TimeoutError:
                chunk = b""
            if chunk:
                captured_text += chunk.decode("utf-8", errors="replace")
                m = _OAUTH_URL_RE.search(captured_text)
                if m:
                    auth_url = m.group(1).strip().rstrip(".,)")
                    break
            if proc.returncode is not None:
                break

        if not auth_url:
            _terminate_pending_oauth({"proc": proc, "temp_dir": str(temp_dir)})
            raise RuntimeError(
                f"Could not capture Google OAuth URL from google-colab-cli. Output: {captured_text[:280]}"
            )

        _PENDING_OAUTH[session_id] = {
            "session_id": session_id,
            "proc": proc,
            "master_fd": None,
            "temp_dir": str(temp_dir),
            "env": env,
            "config_path": str(config_path),
            "created_at": time.monotonic(),
        }

    return {
        "session_id": session_id,
        "auth_url": auth_url,
        "expires_in": int(_OAUTH_TIMEOUT_SECONDS),
    }


async def complete_colab_oauth_session(
    repo: Any,
    session_id: str,
    auth_code: str,
    label: str = "",
) -> Dict[str, Any]:
    """Feed the pasted Google OAuth authorization code into the waiting CLI process and persist the account."""
    _cleanup_expired_oauth_sessions()
    clean_code = str(auth_code or "").strip()
    if not clean_code:
        raise ValueError("Authorization code is required.")

    sess = _PENDING_OAUTH.pop(session_id, None)
    if not sess:
        raise KeyError("OAuth session expired or not found. Start the sign-in flow again.")

    proc = sess["proc"]
    master_fd = sess.get("master_fd")
    temp_dir = Path(sess["temp_dir"])

    try:
        if isinstance(master_fd, int):
            try:
                os.write(master_fd, (clean_code + "\n").encode("utf-8"))
                deadline = time.monotonic() + 30.0
                output_buf = ""
                while time.monotonic() < deadline:
                    try:
                        chunk = os.read(master_fd, 4096)
                        if chunk:
                            output_buf += chunk.decode("utf-8", errors="replace")
                    except BlockingIOError:
                        pass
                    except OSError:
                        break
                    if proc.returncode is not None:
                        break
                    await asyncio.sleep(0.15)
                try:
                    await asyncio.wait_for(proc.wait(), timeout=5.0)
                except asyncio.TimeoutError:
                    proc.kill()
                    try:
                        await proc.wait()
                    except Exception:
                        pass
            finally:
                try:
                    os.close(master_fd)
                except OSError:
                    pass
                if proc.returncode is None:
                    try:
                        proc.kill()
                    except Exception:
                        pass
                    try:
                        await proc.wait()
                    except Exception:
                        pass
        else:
            if proc.stdin is not None:
                proc.stdin.write((clean_code + "\n").encode("utf-8"))
                await proc.stdin.drain()
            try:
                await asyncio.wait_for(proc.communicate(), timeout=30.0)
            except asyncio.TimeoutError:
                proc.kill()
                try:
                    await proc.wait()
                except Exception:
                    pass

        # Verify login & inspect identity + live compute units in the isolated profile
        env, cfg_path = build_isolated_colab_env(temp_dir)
        rc_who, out_who, err_who = await run_colab_cmd(["whoami"], env=env, config_path=cfg_path, timeout=25.0)
        rc_use, out_use, err_use = await run_colab_cmd(["usage"], env=env, config_path=cfg_path, timeout=25.0)

        combined_who = f"{out_who}\n{err_who}"
        email_m = _EMAIL_RE.search(combined_who) or _EMAIL_RE.search(out_use)
        if rc_who != 0 and not email_m:
            raise RuntimeError("Google OAuth verification failed. Double-check the authorization code and try again.")

        email = (email_m.group(1).strip().lower() if email_m else "")
        cu_balance, plan_hint = _parse_usage_output(f"{out_use}\n{err_use}")

        async with _STATE_LOCK:
            state = await _load_state(repo)
            accounts = state["accounts"]

            # Reuse account_id if same email is re-authenticating
            existing = next((a for a in accounts if email and str(a.get("email") or "").lower() == email), None)
            account_id = str(existing["account_id"]) if existing else f"ai_{uuid.uuid4().hex[:10]}"

            final_dir = get_colab_profiles_root() / account_id
            if final_dir.exists():
                shutil.rmtree(final_dir, ignore_errors=True)
            shutil.move(str(temp_dir), str(final_dir))
            _enforce_strict_permissions(final_dir)
            await persist_account_profile(repo, account_id, final_dir)

            now_iso = datetime.now(timezone.utc).isoformat()
            clean_label = str(label or "").strip() or (existing.get("label") if existing else "") or email or "Google AI Account"
            record = {
                "account_id": account_id,
                "email": email,
                "label": clean_label,
                "plan": plan_hint or (existing.get("plan") if existing else ""),
                "is_active": bool(existing.get("is_active")) if existing else len(accounts) == 0,
                "token_status": "connected",
                "cached_compute_units": cu_balance,
                "ineligible_gpus": [],
                "last_checked_at": now_iso,
                "created_at": (existing.get("created_at") if existing else now_iso),
            }

            if existing:
                existing.update(record)
            else:
                accounts.append(record)

            if not state.get("active_account_id") or record["is_active"]:
                state["active_account_id"] = account_id
                for a in accounts:
                    a["is_active"] = a["account_id"] == account_id

            await _save_state(repo, state)
            return dict(record)
    except Exception:
        if temp_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)
        raise


async def list_ai_accounts_and_settings(repo: Any) -> Dict[str, Any]:
    """Return all connected Google AI accounts and global GPU/fallback settings."""
    state = await _load_state(repo)
    active_id = str(state.get("active_account_id") or "")
    accounts = []
    for a in state.get("accounts") or []:
        copy = dict(a)
        copy["is_active"] = bool(active_id and copy.get("account_id") == active_id)
        accounts.append(copy)
    return {
        "accounts": accounts,
        "gpu_preference": state.get("gpu_preference") or "auto_best",
        "active_account_id": active_id,
        "auto_fallback": bool(state.get("auto_fallback", True)),
        "gpu_ladder": list(GPU_FALLBACK_LADDER),
    }


async def update_ai_settings(
    repo: Any,
    *,
    gpu_preference: Optional[str] = None,
    active_account_id: Optional[str] = None,
    auto_fallback: Optional[bool] = None,
) -> Dict[str, Any]:
    """Update GPU selector, active Google AI account, or auto-fallback toggle."""
    async with _STATE_LOCK:
        state = await _load_state(repo)
        if gpu_preference is not None:
            clean_gpu = str(gpu_preference).strip()
            if clean_gpu not in VALID_GPU_PREFERENCES:
                raise ValueError(f"Invalid GPU option '{clean_gpu}'. Choose one of: {', '.join(VALID_GPU_PREFERENCES)}")
            state["gpu_preference"] = clean_gpu
        if active_account_id is not None:
            clean_aid = str(active_account_id).strip()
            if clean_aid and not any(a.get("account_id") == clean_aid for a in state["accounts"]):
                raise KeyError(f"AI account '{clean_aid}' not found.")
            state["active_account_id"] = clean_aid
            for a in state["accounts"]:
                a["is_active"] = a.get("account_id") == clean_aid
        if auto_fallback is not None:
            state["auto_fallback"] = bool(auto_fallback)
        await _save_state(repo, state)
    return await list_ai_accounts_and_settings(repo)


async def refresh_ai_account(repo: Any, account_id: str) -> Dict[str, Any]:
    """Re-verify OAuth health and live Compute Unit balance via `colab whoami` and `colab usage`."""
    state_snap = await _load_state(repo)
    if not any(a.get("account_id") == account_id for a in state_snap["accounts"]):
        raise KeyError(f"AI account '{account_id}' not found.")

    profile_dir = await hydrate_account_profile(repo, account_id)
    env, cfg_path = build_isolated_colab_env(profile_dir)
    rc_who, out_who, err_who = await run_colab_cmd(["whoami"], env=env, config_path=cfg_path, timeout=25.0)
    rc_use, out_use, err_use = await run_colab_cmd(["usage"], env=env, config_path=cfg_path, timeout=25.0)

    now_iso = datetime.now(timezone.utc).isoformat()
    combined = f"{out_who}\n{err_who}\n{out_use}\n{err_use}"
    email_m = _EMAIL_RE.search(combined)
    cu_balance, plan_hint = _parse_usage_output(f"{out_use}\n{err_use}")

    auth_failed = rc_who != 0 or any(
        m in combined.lower() for m in ("not logged in", "expired", "invalid_grant", "re-authenticate", "unauthorized")
    )
    if not auth_failed:
        await persist_account_profile(repo, account_id, profile_dir)

    async with _STATE_LOCK:
        state = await _load_state(repo)
        acct = next((a for a in state["accounts"] if a.get("account_id") == account_id), None)
        if not acct:
            raise KeyError(f"AI account '{account_id}' not found.")
        acct["token_status"] = "reauth_required" if auth_failed else "connected"
        if email_m:
            acct["email"] = email_m.group(1).strip().lower()
        if cu_balance is not None:
            acct["cached_compute_units"] = cu_balance
        if plan_hint:
            acct["plan"] = plan_hint
        acct["last_checked_at"] = now_iso
        await _save_state(repo, state)
        return dict(acct)


async def mark_gpu_ineligible(repo: Any, account_id: str, gpu_tier: str) -> None:
    """Remember that `account_id` is not entitled to `gpu_tier` so future runs skip it."""
    if gpu_tier not in GPU_FALLBACK_LADDER:
        return
    async with _STATE_LOCK:
        state = await _load_state(repo)
        acct = next((a for a in state["accounts"] if a.get("account_id") == account_id), None)
        if not acct:
            return
        inel = list(acct.get("ineligible_gpus") or [])
        if gpu_tier not in inel:
            inel.append(gpu_tier)
            acct["ineligible_gpus"] = inel
            await _save_state(repo, state)


async def mark_account_token_status(repo: Any, account_id: str, token_status: str) -> None:
    async with _STATE_LOCK:
        state = await _load_state(repo)
        acct = next((a for a in state["accounts"] if a.get("account_id") == account_id), None)
        if acct:
            acct["token_status"] = token_status
            acct["last_checked_at"] = datetime.now(timezone.utc).isoformat()
            await _save_state(repo, state)


async def delete_ai_account(
    repo: Any,
    account_id: str,
    *,
    active_job_account_ids: Optional[Set[str]] = None,
) -> Dict[str, Any]:
    """Logout, remove local isolated profile, and delete DB record (blocked while used by an active job)."""
    if active_job_account_ids and account_id in active_job_account_ids:
        raise ValueError("Cannot delete this AI account while a subtitle job is actively running on it.")

    async with _STATE_LOCK:
        state = await _load_state(repo)
        target = next((a for a in state["accounts"] if a.get("account_id") == account_id), None)
        if not target:
            raise KeyError(f"AI account '{account_id}' not found.")

        profile_dir = get_colab_profiles_root() / account_id
        if profile_dir.exists():
            try:
                env, cfg_path = build_isolated_colab_env(profile_dir)
                await run_colab_cmd(["logout"], env=env, config_path=cfg_path, timeout=15.0)
            except Exception:
                pass
            shutil.rmtree(profile_dir, ignore_errors=True)

        _MEMORY_PROFILES.pop(account_id, None)
        if repo is not None:
            try:
                await repo.save_setting(f"{_PROFILE_SETTING_PREFIX}{account_id}", {"deleted": True})
            except Exception:
                pass

        remaining = [a for a in state["accounts"] if a.get("account_id") != account_id]
        state["accounts"] = remaining
        if state.get("active_account_id") == account_id:
            next_active = remaining[0]["account_id"] if remaining else ""
            state["active_account_id"] = next_active
            for a in remaining:
                a["is_active"] = a.get("account_id") == next_active

        await _save_state(repo, state)
        return {"deleted": True, "account_id": account_id}


def build_gpu_ladder(gpu_preference: str, ineligible_gpus: Optional[List[str]] = None) -> List[str]:
    """Compute anti-ban GPU attempts: strictly 1 preferred tier + at most 1 fallback step to T4.

    Never cascades across 4-5 GPUs in a single job.
    """
    skip = set(ineligible_gpus or [])
    pref = str(gpu_preference or "auto_best").strip()

    if pref in GPU_FALLBACK_LADDER:
        primary = pref if pref not in skip else next((g for g in ("L4", "T4") if g not in skip), "T4")
    else:
        # auto_best: prefer fast-booting L4 -> T4 (high availability, 24 GB VRAM, avoids slow A100 503 delays)
        primary = next((g for g in ("L4", "T4") if g not in skip), "T4")

    if primary == "T4":
        return ["T4"]
    return [primary, "T4"]


async def get_active_colab_env(repo: Any) -> Dict[str, Any]:
    """Return active + fallback hydrated Colab environments, config paths, and GPU preference."""
    state = await _load_state(repo)
    accounts = list(state.get("accounts") or [])
    if not accounts:
        raise RuntimeError(
            "No Google AI account connected. Open Admin Console -> AI Generation & Compute to connect one."
        )

    active_id = str(state.get("active_account_id") or "")
    auto_fallback = bool(state.get("auto_fallback", True))
    gpu_pref = str(state.get("gpu_preference") or "auto_best")

    ordered: List[Dict[str, Any]] = []
    primary = next((a for a in accounts if a.get("account_id") == active_id), accounts[0])
    ordered.append(primary)
    if auto_fallback:
        for a in accounts:
            if a.get("account_id") != primary.get("account_id") and a.get("token_status") != "reauth_required":
                ordered.append(a)

    hydrated_candidates: List[Dict[str, Any]] = []
    for acct in ordered:
        aid = str(acct["account_id"])
        pdir = await hydrate_account_profile(repo, aid)
        env, cfg_path = build_isolated_colab_env(pdir)
        hydrated_candidates.append(
            {
                "account_id": aid,
                "email": str(acct.get("email") or ""),
                "label": str(acct.get("label") or acct.get("email") or aid),
                "env": env,
                "config_path": cfg_path,
                "profile_dir": pdir,
                "ineligible_gpus": list(acct.get("ineligible_gpus") or []),
                "cached_compute_units": acct.get("cached_compute_units"),
            }
        )

    first = hydrated_candidates[0]
    return {
        "active": first,
        "candidates": hydrated_candidates,
        "gpu_preference": gpu_pref,
        "auto_fallback": auto_fallback,
        "env": first["env"],
        "config_path": first["config_path"],
    }
