"""Compatibility entrypoint that re-exports the hardened Lumio ASGI application.

All security middleware, RBAC, CSRF protection, Vault isolation, and routers live in
`backend.app:app`. This shim ensures accidental launches of `backend.main:app` or
`python backend/main.py` run the exact same production application.
"""

from backend.app import app, create_app

__all__ = ["app", "create_app"]

if __name__ == "__main__":
    import uvicorn
    from backend.config import settings

    uvicorn.run("backend.app:app", host=settings.HOST, port=settings.PORT, access_log=False)
