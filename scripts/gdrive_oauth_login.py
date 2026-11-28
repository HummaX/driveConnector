#!/usr/bin/env python3
"""One-time Personal Gmail OAuth helper for driveConnector.

Opens your local browser to sign in with Google and generates a reusable
`gdrive-oauth-token.json` with full read/write Drive access (`drive` scope).
Paste or upload `gdrive-oauth-token.json` into Drive Sync -> Gmail OAuth.

Usage:
    python scripts/gdrive_oauth_login.py path/to/client_secret.json
"""

from pathlib import Path
import sys

from google_auth_oauthlib.flow import InstalledAppFlow

SCOPES = ["https://www.googleapis.com/auth/drive"]


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: python scripts/gdrive_oauth_login.py <client_secret.json> [output_token.json]")
        return 1

    client_secret_path = Path(sys.argv[1]).expanduser().resolve()
    if not client_secret_path.is_file():
        print(f"Error: client_secret file not found: {client_secret_path}")
        return 1

    out_path = Path(sys.argv[2] if len(sys.argv) > 2 else "gdrive-oauth-token.json").resolve()
    flow = InstalledAppFlow.from_client_secrets_file(str(client_secret_path), SCOPES)
    creds = flow.run_local_server(port=0, access_type="offline", prompt="consent")
    out_path.write_text(creds.to_json(), encoding="utf-8")

    print("")
    print(f"Saved OAuth token to: {out_path}")
    print("Next step: Open driveConnector -> Drive Sync -> 'Gmail OAuth' tab -> Upload .json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
