"""Tests for weekly remote adblock feed and MongoDB-backed video timestamp bookmarks."""

from datetime import datetime
from fastapi.testclient import TestClient

from backend.adblock_feed import (
    FEED_SETTING_KEY,
    compute_feed_version,
    parse_adblock_domains_text,
)
from backend.app import create_app
from backend.config import Settings


def _make_client():
    app = create_app(settings=Settings(DISABLE_AUTH=True, REDIS_URL=""), testing=True)
    return app, TestClient(app)


def test_parse_adblock_domains_text_filters_formats_and_allowlist():
    raw = """
    # Comment line
    0.0.0.0 ads.badtracker.com
    127.0.0.1 www.popunder.xyz
    ||telemetry.evil.net^
    *.pixel.spy.io
    driveconnector.site
    app.driveconnector.site
    api.redgifs.com
    not a valid domain
    """
    parsed = parse_adblock_domains_text(raw)
    assert "ads.badtracker.com" in parsed
    assert "popunder.xyz" in parsed
    assert "telemetry.evil.net" in parsed
    assert "pixel.spy.io" in parsed
    assert "driveconnector.site" not in parsed
    assert "app.driveconnector.site" not in parsed
    assert "api.redgifs.com" not in parsed


def test_adblock_feed_endpoint_serves_cached_and_delta_checks():
    app, client = _make_client()
    domains = ["ads.one.com", "tracker.two.net"]
    ver = compute_feed_version(domains)

    import asyncio

    asyncio.run(
        app.state.repository.save_setting(
            FEED_SETTING_KEY,
            {
                "version": ver,
                "refreshed_at": datetime.utcnow().isoformat() + "Z",
                "sources": ["peter-lowe"],
                "count": len(domains),
                "domains": domains,
            },
        )
    )

    r1 = client.get("/api/media/adblock/feed")
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["up_to_date"] is False
    assert body1["version"] == ver
    assert body1["domains"] == domains

    r2 = client.get(f"/api/media/adblock/feed?since={ver}")
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["up_to_date"] is True
    assert body2["domains"] == []
    assert body2["count"] == 2


def test_video_timestamp_bookmarks_roundtrip_and_sort():
    _app, client = _make_client()
    put_res = client.put(
        "/api/media/video-bookmarks",
        json={
            "video_key": "vid-123",
            "bookmarks": [
                {"id": "b2", "timeSec": 1455.2, "label": "Best scene", "createdAt": 200},
                {"id": "b1", "timeSec": 522.0, "label": "Intro done", "createdAt": 100},
            ],
        },
    )
    assert put_res.status_code == 200
    saved = put_res.json()["bookmarks"]
    assert [b["id"] for b in saved] == ["b1", "b2"]

    get_res = client.get("/api/media/video-bookmarks?video_key=vid-123")
    assert get_res.status_code == 200
    loaded = get_res.json()["bookmarks"]
    assert len(loaded) == 2
    assert loaded[0]["timeSec"] == 522.0
    assert loaded[1]["label"] == "Best scene"

    # Clearing bookmarks removes the entry cleanly
    clr_res = client.put("/api/media/video-bookmarks", json={"video_key": "vid-123", "bookmarks": []})
    assert clr_res.status_code == 200
    assert clr_res.json()["bookmarks"] == []
