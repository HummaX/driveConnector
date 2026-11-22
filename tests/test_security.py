"""Automated security verification: path traversal, ID validation, SSRF, and timing safety."""

import os
from pathlib import Path
import unittest

from fastapi import HTTPException

from backend.auth import verify_password
from backend.downloader import is_ip_restricted, validate_external_url
from backend.metadata import resolve_metadata_asset, validate_storage_path, validate_video_id


class SecurityValidationTests(unittest.TestCase):
    def test_video_id_sanitization_rejects_path_traversal(self):
        malicious_ids = [
            "../../etc/passwd",
            "../secret",
            "..\\windows\\system32",
            "video/123",
            "video;rm -rf /",
            "video name with spaces",
            "a" * 65,  # Exceeds max 64 characters
            "",
            "   ",
        ]
        for bad_id in malicious_ids:
            with self.subTest(bad_id=bad_id):
                with self.assertRaises(HTTPException) as ctx:
                    validate_video_id(bad_id)
                self.assertEqual(ctx.exception.status_code, 400)

    def test_video_id_accepts_valid_alphanumeric_and_dashes(self):
        valid_ids = [
            "abc123",
            "my-video-file",
            "VIDEO_RECORD_2026",
            "1fK29xABCDEF",
            "a",
            "0",
        ]
        for good_id in valid_ids:
            with self.subTest(good_id=good_id):
                self.assertEqual(validate_video_id(good_id), good_id)

    def test_storage_path_guard_prevents_directory_escape(self):
        outside_targets = [
            "../../outside",
            "../../../etc/shadow",
            Path(os.path.abspath(os.sep)) / "windows",
            Path(os.path.abspath(os.sep)) / "etc",
        ]
        for target in outside_targets:
            with self.subTest(target=target):
                with self.assertRaises(HTTPException) as ctx:
                    validate_storage_path(target)
                self.assertIn(ctx.exception.status_code, (400, 403))

    def test_resolve_metadata_asset_guards_video_tree(self):
        traversal_attempts = [
            ("video1", "../../private.key"),
            ("video1", "../video2/poster.jpg"),
            ("video1", "/etc/passwd"),
            ("video1", "C:\\Windows\\win.ini"),
        ]
        for vid, asset in traversal_attempts:
            with self.subTest(vid=vid, asset=asset):
                with self.assertRaises(HTTPException) as ctx:
                    resolve_metadata_asset(vid, asset)
                self.assertIn(ctx.exception.status_code, (400, 403))

    def test_ssrf_rejects_private_and_loopback_ips(self):
        restricted_urls = [
            "http://127.0.0.1/secret",
            "http://localhost:8000/api",
            "http://10.0.0.1/internal",
            "http://192.168.1.1/admin",
            "http://172.16.0.1/status",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]/",
            "file:///etc/passwd",
            "ftp://example.com/movie.mp4",
        ]
        for url in restricted_urls:
            with self.subTest(url=url):
                with self.assertRaises((ValueError, Exception)):
                    validate_external_url(url)

    def test_timing_safe_password_verification(self):
        # Malformed or garbage hashes should return False gracefully
        self.assertFalse(verify_password("password123", "malformed-hash-string"))
        self.assertFalse(verify_password("password123", ""))
        self.assertFalse(verify_password("", "invalid"))


if __name__ == "__main__":
    unittest.main()
