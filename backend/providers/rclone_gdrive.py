"""rclone-backed Google Drive OAuth credentials and interactive UI auth manager."""

import asyncio
import configparser
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from typing import Any, Callable, Dict, List, Optional, Union
from urllib.parse import parse_qs, urlparse
import uuid

from google.auth.credentials import Credentials as GoogleCredentials
import httpx

try:
    from backend.config import settings
except ImportError:
    from config import settings

logger = logging.getLogger(__name__)

_ALLOWED_CALLBACK_PARAMS = ("code", "state", "scope", "authuser", "prompt")
_LOCAL_AUTH_URL_RE = re.compile(r"http://127\.0\.0\.1:(\d+)/auth\?state=([^\s\"'<>]+)")
_EXPIRY_FRAC_RE = re.compile(r"\.(\d+)(?=(?:Z|[+-]\d{2}:\d{2})$)")


def _parse_rclone_expiry(raw: Optional[str]) -> Optional[datetime]:
    """Parse an rclone RFC3339 timestamp (with up to 9 fractional digits) into naive UTC datetime."""
    if not raw or not isinstance(raw, str):
        return None
    text = raw.strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    text = _EXPIRY_FRAC_RE.sub(lambda m: "." + m.group(1)[:6].ljust(6, "0"), text)
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def extract_rclone_token_json(output: str) -> Dict[str, Any]:
    """Extract and validate an rclone OAuth token JSON object from rclone authorize output."""
    if not output or not isinstance(output, str):
        raise ValueError("Empty rclone authorization output.")

    candidates: List[str] = []
    marker_match = re.search(r"--->\s*(\{.*?\})\s*<---End paste", output, re.DOTALL)
    if marker_match:
        candidates.append(marker_match.group(1).strip())

    stripped = output.strip()
    if stripped.startswith("{") and stripped.endswith("}"):
        candidates.append(stripped)

    decoder = json.JSONDecoder()
    for idx, ch in enumerate(output):
        if ch != "{":
            continue
        try:
            obj, _ = decoder.raw_decode(output[idx:])
            if isinstance(obj, dict) and (obj.get("refresh_token") or obj.get("access_token")):
                return obj
        except Exception:
            continue

    for cand in candidates:
        try:
            obj = json.loads(cand)
            if isinstance(obj, dict) and (obj.get("refresh_token") or obj.get("access_token")):
                return obj
        except Exception:
            continue

    raise ValueError("Could not find a valid rclone OAuth token JSON in authorization output.")


def write_rclone_config(config_path: Path, token_dict: Dict[str, Any]) -> Path:
    """Atomically write an rclone config file for the [gdrive] remote with restricted permissions."""
    target = Path(config_path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target.with_name(f".{target.name}.{uuid.uuid4().hex}.tmp")
    compact_token = json.dumps(token_dict, separators=(",", ":"))
    content = f"[gdrive]\ntype = drive\nscope = drive\ntoken = {compact_token}\n"
    tmp_path.write_text(content, encoding="utf-8")
    if os.name == "posix":
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
    os.replace(str(tmp_path), str(target))
    if os.name == "posix":
        try:
            os.chmod(target, 0o600)
        except OSError:
            pass
    return target


class RcloneGoogleCredentials(GoogleCredentials):
    """Google Auth Credentials backed by rclone's built-in OAuth refresh mechanism."""

    def __init__(
        self,
        rclone_token: Union[Dict[str, Any], str],
        config_path: Optional[Path] = None,
        rclone_bin: Optional[str] = None,
        on_token_refreshed: Optional[Callable[[str], None]] = None,
    ):
        super().__init__()
        if isinstance(rclone_token, str):
            token_dict = json.loads(rclone_token)
        elif isinstance(rclone_token, dict):
            token_dict = dict(rclone_token)
        else:
            raise ValueError("rclone_token must be a JSON string or dict.")

        if not (token_dict.get("refresh_token") or token_dict.get("access_token")):
            raise ValueError("rclone token must contain 'refresh_token' or 'access_token'.")

        self._token_dict: Dict[str, Any] = token_dict
        self._config_path = Path(config_path) if config_path else (settings.storage_dir / "config" / "rclone.conf")
        self._rclone_bin = rclone_bin
        self._on_token_refreshed = on_token_refreshed
        self.token = token_dict.get("access_token")
        self.expiry = _parse_rclone_expiry(token_dict.get("expiry"))

    def refresh(self, request: Any) -> None:
        rclone_exe = self._rclone_bin or shutil.which("rclone")
        if not rclone_exe:
            raise RuntimeError(
                "rclone binary is not installed in this environment. Rebuild the container or install rclone."
            )

        cfg_path = write_rclone_config(self._config_path, self._token_dict)
        proc = subprocess.run(
            [rclone_exe, "about", "gdrive:", "--json", "--config", str(cfg_path)],
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode != 0:
            err_msg = (proc.stderr or proc.stdout or "").strip()
            raise RuntimeError(f"rclone token refresh failed: {err_msg or f'exit code {proc.returncode}'}")

        parser = configparser.ConfigParser(interpolation=None)
        parser.read(str(cfg_path), encoding="utf-8")
        if parser.has_section("gdrive") and parser.has_option("gdrive", "token"):
            refreshed_raw = parser.get("gdrive", "token").strip()
            if refreshed_raw:
                refreshed_dict = json.loads(refreshed_raw)
                if isinstance(refreshed_dict, dict):
                    self._token_dict = refreshed_dict
                    self.token = refreshed_dict.get("access_token") or self.token
                    self.expiry = _parse_rclone_expiry(refreshed_dict.get("expiry")) or self.expiry
                    if self._on_token_refreshed:
                        try:
                            self._on_token_refreshed(json.dumps(self._token_dict))
                        except Exception as cb_exc:
                            logger.warning("Failed to persist refreshed rclone token: %s", cb_exc)


class RcloneAuthManager:
    """Manages interactive in-UI `rclone authorize drive` OAuth sessions without a Google Cloud account."""

    SESSION_TTL_SECONDS = 900.0

    def __init__(self, rclone_bin: Optional[str] = None):
        self._rclone_bin = rclone_bin
        self._lock = asyncio.Lock()
        self._session: Optional[Dict[str, Any]] = None

    async def _terminate_session_unlocked(self) -> None:
        sess = self._session
        self._session = None
        if not sess:
            return
        proc = sess.get("proc")
        if proc and proc.returncode is None:
            try:
                proc.terminate()
                await asyncio.wait_for(proc.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                try:
                    proc.kill()
                    await proc.wait()
                except Exception:
                    pass
            except Exception:
                pass

    async def cancel_auth(self, username: Optional[str] = None) -> None:
        async with self._lock:
            if username and self._session and self._session.get("owner_username") not in (None, username):
                return
            await self._terminate_session_unlocked()

    async def get_status(self, username: Optional[str] = None) -> Dict[str, Any]:
        async with self._lock:
            sess = self._session
            if not sess:
                return {"active": False, "session_id": None, "auth_url": None, "expires_in_seconds": 0}
            if username and sess.get("owner_username") not in (None, username):
                return {"active": False, "session_id": None, "auth_url": None, "expires_in_seconds": 0}
            elapsed = time.monotonic() - float(sess["created_at"])
            proc = sess.get("proc")
            if elapsed > self.SESSION_TTL_SECONDS or not proc or proc.returncode is not None:
                await self._terminate_session_unlocked()
                return {"active": False, "session_id": None, "auth_url": None, "expires_in_seconds": 0}
            return {
                "active": True,
                "session_id": sess["session_id"],
                "auth_url": sess.get("auth_url"),
                "expires_in_seconds": max(0, int(self.SESSION_TTL_SECONDS - elapsed)),
            }

    async def start_auth(self, username: Optional[str] = None) -> Dict[str, Any]:
        async with self._lock:
            rclone_exe = self._rclone_bin or shutil.which("rclone")
            if not rclone_exe:
                raise RuntimeError(
                    "rclone binary is not installed on the server. Rebuild the container to install rclone."
                )

            await self._terminate_session_unlocked()

            proc = await asyncio.create_subprocess_exec(
                rclone_exe,
                "authorize",
                "drive",
                "--auth-no-open-browser",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
            )

            output_lines: List[str] = []
            local_url: Optional[str] = None
            port: Optional[int] = None
            state_val: Optional[str] = None

            async def _read_until_auth_url() -> None:
                nonlocal local_url, port, state_val
                assert proc.stdout is not None
                while True:
                    raw_line = await proc.stdout.readline()
                    if not raw_line:
                        break
                    line = raw_line.decode("utf-8", errors="replace")
                    output_lines.append(line)
                    m = _LOCAL_AUTH_URL_RE.search(line)
                    if m:
                        local_url = m.group(0)
                        port = int(m.group(1))
                        state_val = m.group(2)
                        return

            try:
                await asyncio.wait_for(_read_until_auth_url(), timeout=15.0)
            except asyncio.TimeoutError:
                self._session = {"proc": proc, "drain_task": None}
                await self._terminate_session_unlocked()
                raise RuntimeError("Timed out waiting for rclone to start local OAuth listener.")

            if not local_url or not port or not state_val:
                self._session = {"proc": proc, "drain_task": None}
                await self._terminate_session_unlocked()
                tail = "".join(output_lines[-5:]).strip()
                raise RuntimeError(f"rclone authorize did not emit a local auth URL. {tail}".strip())

            async with httpx.AsyncClient(follow_redirects=False, timeout=10.0) as client:
                resp = await client.get(local_url)

            google_url = resp.headers.get("location") or resp.headers.get("Location") or ""
            if resp.status_code not in (301, 302, 303, 307, 308) or not google_url.startswith("https://accounts.google.com/"):
                self._session = {"proc": proc, "drain_task": None}
                await self._terminate_session_unlocked()
                raise RuntimeError("Failed to obtain Google Sign-In URL from local rclone listener.")

            session_id = uuid.uuid4().hex
            self._session = {
                "session_id": session_id,
                "owner_username": username,
                "auth_url": google_url,
                "proc": proc,
                "port": port,
                "state": state_val,
                "output_lines": output_lines,
                "created_at": time.monotonic(),
            }
            return {
                "session_id": session_id,
                "auth_url": google_url,
                "redirect_prefix": f"http://127.0.0.1:{port}/",
            }

    async def finish_auth(
        self, callback_url: str, session_id: Optional[str] = None, username: Optional[str] = None
    ) -> Dict[str, Any]:
        raw = (callback_url or "").strip()
        if not raw:
            raise ValueError("Paste the redirected http://127.0.0.1:53682/... URL from your browser.")

        # Direct token JSON fallback if user ran `rclone authorize drive` manually
        if raw.startswith("{") and raw.endswith("}"):
            tok = extract_rclone_token_json(raw)
            async with self._lock:
                if not username or not self._session or self._session.get("owner_username") in (None, username):
                    await self._terminate_session_unlocked()
            return {"token_dict": tok, "token_json": json.dumps(tok)}

        async with self._lock:
            sess = self._session
            if not sess:
                raise RuntimeError("No active Google Sign-In session. Click 'Sign in with Google' first.")
            if username and sess.get("owner_username") not in (None, username):
                raise RuntimeError("No active Google Sign-In session for your account. Click 'Sign in with Google' first.")
            if (time.monotonic() - float(sess["created_at"])) > self.SESSION_TTL_SECONDS:
                await self._terminate_session_unlocked()
                raise RuntimeError("Google Sign-In session expired. Click '1. Start Google Sign-In' again.")
            if session_id and session_id != sess["session_id"]:
                raise ValueError("Sign-in session mismatch. Click '1. Start Google Sign-In' again.")

            proc = sess["proc"]
            if proc.returncode is not None:
                await self._terminate_session_unlocked()
                raise RuntimeError("rclone sign-in process exited early. Click '1. Start Google Sign-In' again.")

            # Parse query string safely; never request user-supplied host/path
            if raw.startswith("http://") or raw.startswith("https://"):
                qs = urlparse(raw).query
            elif raw.startswith("?"):
                qs = raw[1:]
            else:
                qs = raw.split("?", 1)[1] if "?" in raw else raw

            parsed = parse_qs(qs, keep_blank_values=False)
            if "error" in parsed and parsed["error"]:
                err_code = parsed["error"][0]
                raise ValueError(f"Google Sign-In was cancelled or denied ({err_code}).")

            code_vals = parsed.get("code") or []
            state_vals = parsed.get("state") or []
            if not code_vals or not state_vals:
                raise ValueError("Invalid redirect URL: missing 'code' or 'state' query parameter.")
            if state_vals[0] != sess["state"]:
                raise ValueError("OAuth state mismatch. Make sure you pasted the URL from this sign-in attempt.")

            forward_params = {
                k: parsed[k][0]
                for k in _ALLOWED_CALLBACK_PARAMS
                if k in parsed and parsed[k]
            }

            loopback_url = f"http://127.0.0.1:{sess['port']}/"
            loopback_err: Optional[str] = None
            try:
                async with httpx.AsyncClient(follow_redirects=False, timeout=20.0) as client:
                    await client.get(loopback_url, params=forward_params)
            except httpx.HTTPError as exc:
                # rclone may close the loopback HTTP socket immediately after receiving the code
                loopback_err = str(exc)

            async def _read_remaining() -> None:
                if proc.stdout is None:
                    return
                while True:
                    raw_line = await proc.stdout.readline()
                    if not raw_line:
                        break
                    sess["output_lines"].append(raw_line.decode("utf-8", errors="replace"))

            try:
                await asyncio.wait_for(asyncio.gather(proc.wait(), _read_remaining()), timeout=25.0)
            except asyncio.TimeoutError:
                await self._terminate_session_unlocked()
                hint = f" ({loopback_err})" if loopback_err else ""
                raise RuntimeError(
                    f"Timed out waiting for rclone to exchange the Google authorization code{hint}."
                )

            full_output = "".join(sess["output_lines"])
            self._session = None

        try:
            tok = extract_rclone_token_json(full_output)
        except ValueError as exc:
            err_lines = [
                ln.strip()
                for ln in full_output.splitlines()
                if any(k in ln.lower() for k in ("error", "failed", "fatal", "notice"))
                and "access_token" not in ln
                and "refresh_token" not in ln
            ]
            detail = f" ({err_lines[-1][:200]})" if err_lines else ""
            raise ValueError(f"{exc}{detail}") from exc
        return {"token_dict": tok, "token_json": json.dumps(tok)}
