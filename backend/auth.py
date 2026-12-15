"""Authentication, Argon2id/bcrypt password hashing, refresh rotation, Redis rate limiting, and signed media URLs."""

import asyncio
from collections import defaultdict
from datetime import datetime, timedelta
import hashlib
import hmac
import ipaddress
import json
import os
import secrets
import time
from typing import Any, Dict, List, Optional
import uuid

import bcrypt
from fastapi import Depends, HTTPException, Query, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer


def extract_client_ip(request: Request) -> str:
    """Resolve real client IP across Cloudflare, nginx X-Forwarded-For, X-Real-IP, or peer socket."""
    cf_ip = (request.headers.get("CF-Connecting-IP") or "").strip()
    if cf_ip:
        return cf_ip
    fwd = (request.headers.get("X-Forwarded-For") or "").strip()
    if fwd:
        candidates = [part.strip() for part in fwd.split(",") if part.strip()]
        for cand in candidates:
            try:
                ip_obj = ipaddress.ip_address(cand)
                if not (ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local):
                    return cand
            except ValueError:
                continue
        if candidates:
            return candidates[0]
    real_ip = (request.headers.get("X-Real-IP") or "").strip()
    if real_ip:
        return real_ip
    if request.client and request.client.host:
        return str(request.client.host).strip()
    return "unknown"
import jwt
from pydantic import BaseModel

try:
    from argon2 import PasswordHasher, Type as Argon2Type
    from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

    _ARGON2_HASHER: Optional[PasswordHasher] = PasswordHasher(
        time_cost=2,
        memory_cost=65536,
        parallelism=2,
        hash_len=32,
        salt_len=16,
        type=Argon2Type.ID,
    )
except ImportError:  # pragma: no cover
    _ARGON2_HASHER = None
    InvalidHashError = ValueError  # type: ignore[assignment,misc]
    VerificationError = ValueError  # type: ignore[assignment,misc]
    VerifyMismatchError = ValueError  # type: ignore[assignment,misc]

try:
    from config import settings
except ImportError:
    from backend.config import settings

try:
    from database import get_db
except ImportError:
    from backend.database import get_db

security = HTTPBearer(auto_error=False)


class UserLogin(BaseModel):
    username: str
    password: str


class UserResponse(BaseModel):
    username: str
    role: str
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class LoginRateLimiter:
    """Sliding-window IP/route rate limiter with optional Redis backing."""

    def __init__(self, max_attempts: int = 10, window_seconds: int = 300):
        self.max_attempts = max_attempts
        self.window_seconds = window_seconds
        self._attempts: Dict[str, List[float]] = defaultdict(list)
        self._redis: Any = None

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    def is_allowed(self, client_ip: str) -> bool:
        now = time.time()
        window_start = now - self.window_seconds
        self._attempts[client_ip] = [t for t in self._attempts[client_ip] if t > window_start]
        return len(self._attempts[client_ip]) < self.max_attempts

    def record_attempt(self, client_ip: str) -> None:
        self._attempts[client_ip].append(time.time())

    def reset(self, client_ip: str) -> None:
        if client_ip in self._attempts:
            del self._attempts[client_ip]

    async def is_allowed_async(self, client_ip: str, bucket: str = "login") -> bool:
        if self._redis is not None:
            key = f"dc:rl:{bucket}:{client_ip}"
            try:
                count_raw = await self._redis.get(key)
                if count_raw is not None and int(count_raw) >= self.max_attempts:
                    return False
                return True
            except Exception:
                pass
        return self.is_allowed(f"{bucket}:{client_ip}" if bucket != "login" else client_ip)

    async def record_attempt_async(self, client_ip: str, bucket: str = "login") -> None:
        self.record_attempt(f"{bucket}:{client_ip}" if bucket != "login" else client_ip)
        if self._redis is not None:
            key = f"dc:rl:{bucket}:{client_ip}"
            try:
                cnt = await self._redis.incr(key)
                if cnt == 1:
                    await self._redis.expire(key, self.window_seconds)
            except Exception:
                pass

    async def reset_async(self, client_ip: str, bucket: str = "login") -> None:
        self.reset(f"{bucket}:{client_ip}" if bucket != "login" else client_ip)
        if self._redis is not None:
            key = f"dc:rl:{bucket}:{client_ip}"
            try:
                await self._redis.delete(key)
            except Exception:
                pass


rate_limiter = LoginRateLimiter()


class RefreshTokenStore:
    """Tracks active refresh token JTIs in Redis & DB repository (with in-memory fallback)."""

    def __init__(self) -> None:
        self._redis: Any = None
        self._repo: Any = None
        self._active: Dict[str, float] = {}

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    def attach_repository(self, repo: Any) -> None:
        self._repo = repo

    async def _load_repo_tokens(self) -> Dict[str, float]:
        if self._repo is None:
            return {}
        try:
            doc = await self._repo.get_setting("refresh_tokens_store") or {}
            raw = doc.get("tokens")
            if not isinstance(raw, dict):
                return {}
            now = time.time()
            return {
                str(k): float(v)
                for k, v in raw.items()
                if k and v is not None and float(v) >= now
            }
        except Exception:
            return {}

    async def _save_repo_tokens(self, tokens: Dict[str, float]) -> None:
        if self._repo is None:
            return
        try:
            now = time.time()
            cleaned = {
                k: v for k, v in tokens.items() if float(v) >= now
            }
            if len(cleaned) > 5000:
                sorted_items = sorted(cleaned.items(), key=lambda kv: kv[1], reverse=True)[:5000]
                cleaned = dict(sorted_items)
            await self._repo.save_setting("refresh_tokens_store", {"tokens": cleaned})
        except Exception:
            pass

    async def issue(self, jti: str, username: str, ttl_seconds: int) -> None:
        exp_ts = time.time() + max(60, ttl_seconds)
        self._active[jti] = exp_ts
        if self._redis is not None:
            try:
                await self._redis.set(f"dc:refresh:{jti}", username, ex=max(60, ttl_seconds))
            except Exception:
                pass
        if self._repo is not None:
            tokens = await self._load_repo_tokens()
            tokens[jti] = exp_ts
            await self._save_repo_tokens(tokens)

    async def consume(self, jti: str) -> bool:
        """Atomically consume a refresh token JTI; returns False if missing, expired, or already rotated."""
        if not jti:
            return False
        if self._redis is not None:
            key = f"dc:refresh:{jti}"
            try:
                pipe = self._redis.pipeline()
                pipe.get(key)
                pipe.delete(key)
                val, _ = await pipe.execute()
                self._active.pop(jti, None)
                if self._repo is not None:
                    tokens = await self._load_repo_tokens()
                    if jti in tokens:
                        tokens.pop(jti, None)
                        await self._save_repo_tokens(tokens)
                return bool(val)
            except Exception:
                pass
        exp_ts = self._active.pop(jti, None)
        if self._repo is not None:
            tokens = await self._load_repo_tokens()
            repo_exp = tokens.pop(jti, None)
            if repo_exp is not None:
                await self._save_repo_tokens(tokens)
                if exp_ts is None:
                    exp_ts = repo_exp
        return bool(exp_ts and float(exp_ts) >= time.time())

    async def revoke(self, jti: str) -> None:
        self._active.pop(jti, None)
        if self._redis is not None and jti:
            try:
                await self._redis.delete(f"dc:refresh:{jti}")
            except Exception:
                pass
        if self._repo is not None and jti:
            tokens = await self._load_repo_tokens()
            if jti in tokens:
                tokens.pop(jti, None)
                await self._save_repo_tokens(tokens)


refresh_token_store = RefreshTokenStore()


def detect_device_info(request: Request) -> tuple[str, str]:
    """Infer human-readable device name and platform ('android' | 'ios' | 'web') from request."""
    explicit = str(request.headers.get("x-device-name") or "").strip()[:80]
    ua = str(request.headers.get("user-agent") or "")
    low = ua.lower()
    if explicit:
        platform = "android" if "android" in explicit.lower() else ("ios" if "ios" in explicit.lower() else "web")
        return explicit, platform
    if "android" in low:
        return "Android · Browser", "android"
    if "iphone" in low or "ipad" in low or "ios" in low:
        return "iPhone/iPad · Safari", "ios"
    browser = "Browser"
    if "edg/" in low:
        browser = "Edge"
    elif "firefox" in low:
        browser = "Firefox"
    elif "chrome" in low or "crios" in low:
        browser = "Chrome"
    elif "safari" in low:
        browser = "Safari"
    os_name = "Windows" if "windows" in low else ("macOS" if "macintosh" in low or "mac os" in low else ("Linux" if "linux" in low else "Web"))
    return f"{browser} · {os_name}", "web"


class DeviceSessionStore:
    """Tracks per-device authenticated sessions in Redis & DB repository (with memory fallback)."""

    def __init__(self) -> None:
        self._redis: Any = None
        self._repo: Any = None
        self._sessions: Dict[str, Dict[str, Any]] = {}
        self._revoked: Dict[str, float] = {}
        self._revoked_synced_at: float = 0.0

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    def attach_repository(self, repo: Any) -> None:
        self._repo = repo
        self._revoked_synced_at = 0.0

    async def _load_repo_state(self) -> tuple[Dict[str, Dict[str, Any]], Dict[str, float]]:
        if self._repo is None:
            return {}, {}
        try:
            doc = await self._repo.get_setting("device_sessions_store") or {}
            now = time.time()
            raw_sess = doc.get("sessions")
            raw_rev = doc.get("revoked")
            sessions: Dict[str, Dict[str, Any]] = {}
            if isinstance(raw_sess, dict):
                for sid, item in raw_sess.items():
                    if isinstance(item, dict) and float(item.get("exp_ts") or 0) >= now:
                        sessions[str(sid)] = dict(item)
            revoked: Dict[str, float] = {}
            if isinstance(raw_rev, dict):
                for sid, exp in raw_rev.items():
                    if exp is not None and float(exp) >= now:
                        revoked[str(sid)] = float(exp)
            return sessions, revoked
        except Exception:
            return {}, {}

    async def _save_repo_state(
        self, sessions: Dict[str, Dict[str, Any]], revoked: Dict[str, float]
    ) -> None:
        if self._repo is None:
            return
        try:
            now = time.time()
            clean_sess = {
                sid: doc
                for sid, doc in sessions.items()
                if float(doc.get("exp_ts") or 0) >= now and sid not in revoked
            }
            if len(clean_sess) > 1000:
                ordered = sorted(
                    clean_sess.items(),
                    key=lambda kv: str(kv[1].get("last_seen") or ""),
                    reverse=True,
                )[:1000]
                clean_sess = dict(ordered)
            clean_rev = {sid: float(exp) for sid, exp in revoked.items() if float(exp) >= now}
            await self._repo.save_setting(
                "device_sessions_store",
                {"sessions": clean_sess, "revoked": clean_rev},
            )
        except Exception:
            pass

    async def register(
        self,
        *,
        session_id: str,
        username: str,
        role: str,
        device_label: str,
        platform: str,
        ip: str,
        refresh_jti: str,
        ttl_seconds: int,
    ) -> Dict[str, Any]:
        now_iso = datetime.utcnow().isoformat()
        exp_ts = time.time() + max(60, int(ttl_seconds))
        doc: Dict[str, Any] = {
            "session_id": session_id,
            "username": username,
            "role": role,
            "device_label": device_label[:80] or "Device",
            "platform": platform or "web",
            "ip": ip or "unknown",
            "refresh_jti": refresh_jti,
            "created_at": now_iso,
            "last_seen": now_iso,
            "exp_ts": exp_ts,
        }
        self._sessions[session_id] = doc
        self._revoked.pop(session_id, None)
        if self._redis is not None:
            try:
                await self._redis.set(f"dc:sess:{session_id}", json.dumps(doc), ex=max(60, int(ttl_seconds)))
                await self._redis.sadd("dc:sess_ids", session_id)
                await self._redis.delete(f"dc:sess_revoked:{session_id}")
            except Exception:
                pass
        if self._repo is not None:
            sessions, revoked = await self._load_repo_state()
            sessions[session_id] = doc
            revoked.pop(session_id, None)
            await self._save_repo_state(sessions, revoked)
        return doc

    async def get(self, session_id: str) -> Optional[Dict[str, Any]]:
        if not session_id:
            return None
        if self._redis is not None:
            try:
                raw = await self._redis.get(f"dc:sess:{session_id}")
                if raw:
                    if isinstance(raw, bytes):
                        raw = raw.decode("utf-8")
                    return json.loads(raw)
            except Exception:
                pass
        doc = self._sessions.get(session_id)
        if doc and float(doc.get("exp_ts") or 0) >= time.time():
            return doc
        if doc:
            self._sessions.pop(session_id, None)
        if self._repo is not None:
            sessions, revoked = await self._load_repo_state()
            if session_id not in revoked:
                repo_doc = sessions.get(session_id)
                if repo_doc and float(repo_doc.get("exp_ts") or 0) >= time.time():
                    self._sessions[session_id] = repo_doc
                    return repo_doc
        return None

    async def list_all(self) -> List[Dict[str, Any]]:
        now = time.time()
        items: Dict[str, Dict[str, Any]] = {}
        if self._repo is not None:
            sessions, revoked = await self._load_repo_state()
            for sid, doc in sessions.items():
                if sid not in revoked and sid not in self._revoked and float(doc.get("exp_ts") or 0) >= now:
                    items[sid] = doc
        for sid, doc in list(self._sessions.items()):
            if float(doc.get("exp_ts") or 0) >= now and sid not in self._revoked:
                items[sid] = doc
            elif float(doc.get("exp_ts") or 0) < now:
                self._sessions.pop(sid, None)
        if self._redis is not None:
            try:
                sids = await self._redis.smembers("dc:sess_ids")
                for raw_sid in sids or []:
                    sid = raw_sid.decode("utf-8") if isinstance(raw_sid, bytes) else str(raw_sid)
                    raw = await self._redis.get(f"dc:sess:{sid}")
                    if not raw:
                        await self._redis.srem("dc:sess_ids", sid)
                        continue
                    if isinstance(raw, bytes):
                        raw = raw.decode("utf-8")
                    doc = json.loads(raw)
                    items[sid] = doc
            except Exception:
                pass
        out = [
            {
                "session_id": d["session_id"],
                "username": d["username"],
                "role": d.get("role", "user"),
                "device_label": d.get("device_label", "Device"),
                "platform": d.get("platform", "web"),
                "ip": d.get("ip", "unknown"),
                "created_at": d.get("created_at"),
                "last_seen": d.get("last_seen"),
            }
            for d in items.values()
        ]
        out.sort(key=lambda x: str(x.get("last_seen") or ""), reverse=True)
        return out

    async def list_for_user(self, username: str) -> List[Dict[str, Any]]:
        all_items = await self.list_all()
        clean = str(username or "").strip().lower()
        return [d for d in all_items if str(d.get("username") or "").lower() == clean]

    async def revoke(self, session_id: str) -> bool:
        if not session_id:
            return False
        doc = await self.get(session_id)
        existed = doc is not None or session_id in self._sessions
        if doc and doc.get("refresh_jti"):
            await refresh_token_store.revoke(str(doc["refresh_jti"]))
        self._sessions.pop(session_id, None)
        ttl = max(3600, settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60)
        rev_exp = time.time() + ttl
        self._revoked[session_id] = rev_exp
        if self._redis is not None:
            try:
                await self._redis.delete(f"dc:sess:{session_id}")
                await self._redis.srem("dc:sess_ids", session_id)
                await self._redis.set(f"dc:sess_revoked:{session_id}", "1", ex=ttl)
            except Exception:
                pass
        if self._repo is not None:
            sessions, revoked = await self._load_repo_state()
            if session_id in sessions:
                existed = True
                sessions.pop(session_id, None)
            revoked[session_id] = rev_exp
            await self._save_repo_state(sessions, revoked)
        self._revoked_synced_at = time.time()
        return existed

    async def revoke_all_for_user(self, username: str) -> int:
        clean = str(username or "").strip().lower()
        if not clean:
            return 0
        items = await self.list_for_user(clean)
        count = 0
        for item in items:
            sid = str(item.get("session_id") or "")
            if sid and await self.revoke(sid):
                count += 1
        return count

    async def is_revoked(self, session_id: str) -> bool:
        if not session_id:
            return False
        now = time.time()
        exp = self._revoked.get(session_id)
        if exp is not None:
            if exp >= now:
                return True
            self._revoked.pop(session_id, None)
        if self._redis is not None:
            try:
                flag = await self._redis.get(f"dc:sess_revoked:{session_id}")
                if flag is not None:
                    self._revoked[session_id] = now + max(3600, settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60)
                    return True
            except Exception:
                pass
        if self._repo is not None and (now - self._revoked_synced_at) >= 15.0:
            _, revoked = await self._load_repo_state()
            self._revoked_synced_at = now
            for rsid, r_exp in revoked.items():
                if r_exp >= now:
                    self._revoked[rsid] = r_exp
            repo_exp = revoked.get(session_id)
            if repo_exp is not None and repo_exp >= now:
                return True
        return False


device_session_store = DeviceSessionStore()


class WebLoginCodeStore:
    """Short-lived single-use 6-digit login code store (Redis-backed with in-memory fallback)."""

    def __init__(self) -> None:
        self._redis: Any = None
        self._codes: Dict[str, tuple[Dict[str, Any], float]] = {}

    def attach_redis(self, redis_client: Any) -> None:
        self._redis = redis_client

    async def generate(self, payload: Dict[str, Any], ttl_seconds: int = 180) -> tuple[str, int]:
        ttl = max(60, int(ttl_seconds))
        now = time.time()
        # Evict expired in-memory codes cleanly
        expired = [k for k, (_, exp_ts) in self._codes.items() if exp_ts < now]
        for k in expired:
            self._codes.pop(k, None)

        code = ""
        for _ in range(16):
            candidate = f"{secrets.randbelow(1_000_000):06d}"
            if self._redis is not None:
                try:
                    exists = await self._redis.get(f"dc:webcode:{candidate}")
                    if exists is None:
                        code = candidate
                        break
                except Exception:
                    pass
            elif candidate not in self._codes:
                code = candidate
                break
        if not code:
            code = f"{secrets.randbelow(1_000_000):06d}"

        entry = dict(payload)
        self._codes[code] = (entry, now + ttl)
        if self._redis is not None:
            try:
                await self._redis.set(f"dc:webcode:{code}", json.dumps(entry), ex=ttl)
            except Exception:
                pass
        return code, ttl

    async def consume(self, code: str) -> Optional[Dict[str, Any]]:
        clean = "".join(ch for ch in str(code or "") if ch.isdigit())
        if len(clean) != 6:
            return None
        if self._redis is not None:
            key = f"dc:webcode:{clean}"
            try:
                pipe = self._redis.pipeline()
                pipe.get(key)
                pipe.delete(key)
                raw, _ = await pipe.execute()
                self._codes.pop(clean, None)
                if raw:
                    if isinstance(raw, bytes):
                        raw = raw.decode("utf-8")
                    loaded = json.loads(raw)
                    return loaded if isinstance(loaded, dict) else None
                return None
            except Exception:
                pass
        rec = self._codes.pop(clean, None)
        if not rec:
            return None
        entry, exp_ts = rec
        if exp_ts < time.time():
            return None
        return dict(entry)


web_code_store = WebLoginCodeStore()


def hash_password(password: str) -> str:
    """Hash plain password using Argon2id (falling back to bcrypt if argon2-cffi is unavailable)."""
    if _ARGON2_HASHER is not None:
        return _ARGON2_HASHER.hash(password)
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify Argon2id or legacy bcrypt password hashes safely."""
    if not hashed_password or not isinstance(hashed_password, str):
        return False
    if hashed_password.startswith("$argon2"):
        if _ARGON2_HASHER is None:
            return False
        try:
            return bool(_ARGON2_HASHER.verify(hashed_password, plain_password))
        except (VerifyMismatchError, VerificationError, InvalidHashError, ValueError, TypeError):
            return False
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except (ValueError, TypeError, AttributeError):
        return False


def password_needs_rehash(hashed_password: str) -> bool:
    """Return True when a stored hash uses legacy bcrypt or outdated Argon2 parameters."""
    if not hashed_password or _ARGON2_HASHER is None:
        return False
    if not hashed_password.startswith("$argon2id$"):
        return True
    try:
        return bool(_ARGON2_HASHER.check_needs_rehash(hashed_password))
    except Exception:
        return False


def create_access_token(data: Dict[str, Any], expires_delta: Optional[timedelta] = None) -> str:
    """Create a signed JWT access token."""
    to_encode = data.copy()
    expire = datetime.utcnow() + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "iat": datetime.utcnow(), "typ": "access"})
    return jwt.encode(to_encode, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def create_refresh_token(
    username: str,
    role: str,
    expires_days: Optional[int] = None,
    session_id: Optional[str] = None,
) -> tuple[str, str, int]:
    """Create a rotating JWT refresh token and return (token_str, jti, ttl_seconds)."""
    days = int(expires_days or getattr(settings, "REFRESH_TOKEN_EXPIRE_DAYS", 30))
    ttl_seconds = max(300, days * 86400)
    jti = uuid.uuid4().hex
    now = datetime.utcnow()
    payload: Dict[str, Any] = {
        "sub": username,
        "role": role,
        "typ": "refresh",
        "jti": jti,
        "iat": now,
        "exp": now + timedelta(seconds=ttl_seconds),
    }
    if session_id:
        payload["sid"] = session_id
    token = jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    return token, jti, ttl_seconds


def decode_refresh_token(token: str) -> Dict[str, Any]:
    """Decode and validate a refresh JWT."""
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired refresh token",
        ) from exc
    if payload.get("typ") != "refresh" or not payload.get("sub") or not payload.get("jti"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token",
        )
    return payload


def decode_access_token(token: str) -> Dict[str, Any]:
    """Decode and validate a signed JWT token."""
    try:
        payload = jwt.decode(token, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if payload.get("typ") == "refresh":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token cannot be used as an access token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return payload


def _media_sig_digest(video_id: str, username: str, exp: str, scope: str = "media") -> str:
    msg = f"{video_id}:{username}:{scope}:{exp}".encode("utf-8")
    return hmac.new(settings.JWT_SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def create_signed_media_params(
    video_id: str,
    username: str,
    scope: str = "media",
    ttl_seconds: Optional[int] = None,
) -> Dict[str, str]:
    """Generate short-lived HMAC signature parameters scoped to one media item and user."""
    ttl = max(30, int(ttl_seconds or getattr(settings, "SIGNED_MEDIA_URL_TTL_SECONDS", 900)))
    exp = str(int(time.time()) + ttl)
    sig = _media_sig_digest(video_id, username, exp, scope=scope)
    return {"u": username, "exp": exp, "sig": sig}


def verify_signed_media_params(
    video_id: str,
    username: Optional[str],
    exp: Optional[str],
    sig: Optional[str],
    scope: str = "media",
) -> bool:
    """Verify a short-lived HMAC media signature strictly for the target video_id & user."""
    if not video_id or not username or not exp or not sig:
        return False
    try:
        exp_ts = int(exp)
    except (TypeError, ValueError):
        return False
    if exp_ts < int(time.time()):
        return False
    expected = _media_sig_digest(video_id, username, str(exp_ts), scope=scope)
    return hmac.compare_digest(expected, str(sig))


def generate_csrf_token() -> str:
    """Generate an opaque random CSRF token for double-submit cookie validation."""
    return secrets.token_urlsafe(24)


async def get_user_by_username(username: str) -> Optional[Dict[str, Any]]:
    """Look up an existing user; a database failure must never authenticate anyone."""
    try:
        col = get_db()["users"]
        return await col.find_one({"username": username})
    except HTTPException:
        raise
    except Exception as exc:
        if "Database not initialized" in str(exc):
            try:
                from backend.database import get_repository

                repo = get_repository()
                return await repo.get_user_by_username(username)
            except Exception:
                pass
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is temporarily unavailable",
        ) from exc


async def init_admin_user(repo: Optional[Any] = None):
    """Seed an administrator only for an empty, explicitly configured installation."""
    active_repo = repo
    if active_repo is None:
        try:
            col = get_db()["users"]
        except Exception:
            try:
                from backend.database import get_repository
                active_repo = get_repository()
            except Exception:
                return
        else:
            admin = await col.find_one({"username": settings.ADMIN_USERNAME})
            if admin or await col.find_one({}):
                return
            explicit_fields = getattr(settings, "model_fields_set", set())
            password_is_configured = (
                "ADMIN_DEFAULT_PASSWORD" in os.environ or "ADMIN_DEFAULT_PASSWORD" in explicit_fields
            )
            if not password_is_configured or not settings.ADMIN_DEFAULT_PASSWORD:
                raise RuntimeError(
                    "An initial administrator password must be configured privately for a new database."
                )
            hashed = await asyncio.to_thread(hash_password, settings.ADMIN_DEFAULT_PASSWORD)
            await col.insert_one(
                {
                    "username": settings.ADMIN_USERNAME,
                    "password_hash": hashed,
                    "role": "admin",
                    "created_at": datetime.utcnow(),
                }
            )
            return

    if active_repo is None:
        return
    if await active_repo.get_user_by_username(settings.ADMIN_USERNAME):
        return
    existing_users = await active_repo.list_users()
    if existing_users:
        return
    explicit_fields = getattr(settings, "model_fields_set", set())
    password_is_configured = (
        "ADMIN_DEFAULT_PASSWORD" in os.environ or "ADMIN_DEFAULT_PASSWORD" in explicit_fields
    )
    if not password_is_configured or not settings.ADMIN_DEFAULT_PASSWORD:
        raise RuntimeError(
            "An initial administrator password must be configured privately for a new database."
        )
    hashed = await asyncio.to_thread(hash_password, settings.ADMIN_DEFAULT_PASSWORD)
    await active_repo.save_user(
        {
            "username": settings.ADMIN_USERNAME,
            "password_hash": hashed,
            "role": "admin",
            "created_at": datetime.utcnow().isoformat(),
        }
    )


async def _lookup_user_for_request(request: Request, username: str) -> Optional[Dict[str, Any]]:
    """Resolve user from request.app.state.repository when available, else DB/global repo."""
    app_state = getattr(getattr(request, "app", None), "state", None)
    repo = getattr(app_state, "repository", None) if app_state else None
    if repo is not None:
        user = await repo.get_user_by_username(username)
        if user:
            return user
    return await get_user_by_username(username)


async def get_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Dict[str, Any]:
    """Enforce authentication via Bearer header or httponly cookie (or bypass if DISABLE_AUTH)."""
    app_settings = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_settings, "settings", settings) if app_settings else settings

    raw_token = credentials.credentials if credentials else request.cookies.get("access_token")
    if getattr(current_settings, "DISABLE_AUTH", False) and not raw_token:
        return {"username": current_settings.ADMIN_USERNAME, "role": "admin"}
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(raw_token)
    sid = str(payload.get("sid") or "")
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device session has been signed out",
            headers={"WWW-Authenticate": "Bearer"},
        )
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )

    user = await _lookup_user_for_request(request, username)
    if not user:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": username, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User no longer exists"
        )
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )
    return user


async def get_current_user_strict(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Dict[str, Any]:
    """Enforce real Bearer JWT or cookie auth regardless of DISABLE_AUTH (used for mobile/code auth)."""
    raw_token = credentials.credentials if credentials else request.cookies.get("access_token")
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_access_token(raw_token)
    sid = str(payload.get("sid") or "")
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device session has been signed out",
            headers={"WWW-Authenticate": "Bearer"},
        )
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )
    user = await _lookup_user_for_request(request, username)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="User no longer exists"
        )
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )
    return user


async def require_admin(
    current_user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Ensure the authenticated user has the admin role."""
    if current_user.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )
    return current_user


async def get_current_user_flexible(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    token: Optional[str] = Query(None),
    sig: Optional[str] = Query(None),
    exp: Optional[str] = Query(None),
    u: Optional[str] = Query(None),
) -> Dict[str, Any]:
    """Flexible auth for video streams & media assets (supports short-lived HMAC signed URLs)."""
    app_settings = getattr(getattr(request, "app", None), "state", None)
    current_settings = getattr(app_settings, "settings", settings) if app_settings else settings

    # 1. Check short-lived HMAC signed media URL first (never leaks session JWT in URLs)
    video_id_param = request.path_params.get("video_id")
    if sig and exp and u and video_id_param:
        if verify_signed_media_params(str(video_id_param), u, exp, sig, scope="media"):
            user = await _lookup_user_for_request(request, u)
            if user:
                if user.get("disabled"):
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Account is disabled",
                    )
                return user
            if getattr(current_settings, "DISABLE_AUTH", False):
                return {"username": u, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired signed media URL",
        )

    session_id_param = request.path_params.get("session_id")
    if sig and exp and u and session_id_param:
        if verify_signed_media_params(str(session_id_param), u, exp, sig, scope="hls"):
            user = await _lookup_user_for_request(request, u)
            if user:
                if user.get("disabled"):
                    raise HTTPException(
                        status_code=status.HTTP_403_FORBIDDEN,
                        detail="Account is disabled",
                    )
                return user
            if getattr(current_settings, "DISABLE_AUTH", False):
                return {"username": u, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired signed HLS URL",
        )

    raw_token = None
    if credentials:
        raw_token = credentials.credentials
    elif token:
        raw_token = token
    elif "access_token" in request.cookies:
        raw_token = request.cookies["access_token"]

    if not raw_token:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": current_settings.ADMIN_USERNAME, "role": "admin"}
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to stream or access media",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(raw_token)
    sid = str(payload.get("sid") or "")
    if sid and await device_session_store.is_revoked(sid):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="This device session has been signed out",
            headers={"WWW-Authenticate": "Bearer"},
        )
    username = payload.get("sub")
    if not username:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject"
        )

    user = await _lookup_user_for_request(request, username)
    if not user:
        if getattr(current_settings, "DISABLE_AUTH", False):
            return {"username": username, "role": "admin"}
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    if user.get("disabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is disabled",
        )
    return user


async def validate_ws_token(token: Optional[str] = Query(None)) -> Optional[Dict[str, Any]]:
    """Validate token for WebSocket connections."""
    if getattr(settings, "DISABLE_AUTH", False):
        return {"username": settings.ADMIN_USERNAME, "role": "admin"}
    if not token:
        return None
    try:
        payload = decode_access_token(token)
        sid = str(payload.get("sid") or "")
        if sid and await device_session_store.is_revoked(sid):
            return None
        username = payload.get("sub")
        if username:
            user = await get_user_by_username(username)
            if user and not user.get("disabled"):
                return user
    except Exception:
        pass
    return None
