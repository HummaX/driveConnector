"""Self-contained public Privacy Policy and Terms of Service HTML pages for OAuth verification."""


def _render_legal_page(
    *,
    title: str,
    heading: str,
    updated: str,
    body_html: str,
    alt_href: str,
    alt_label: str,
) -> str:
    """Render a responsive dark-themed legal HTML5 document with zero external dependencies."""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title}</title>
  <style>
    :root {{
      color-scheme: dark;
      --bg: #0b0b0e;
      --card: #131318;
      --border: rgba(255, 255, 255, 0.12);
      --text: #f4f4f5;
      --muted: #a1a1aa;
      --accent: #ffffff;
      --link: #e4e4e7;
    }}
    * {{ box-sizing: border-box; }}
    body {{
      margin: 0;
      padding: 2rem 1rem 4rem;
      background: radial-gradient(circle at top, #18181f 0%, var(--bg) 55%);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      line-height: 1.65;
    }}
    main {{
      max-width: 760px;
      margin: 0 auto;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 18px;
      padding: 2rem 1.75rem;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
    }}
    header {{
      border-bottom: 1px solid var(--border);
      padding-bottom: 1.25rem;
      margin-bottom: 1.5rem;
    }}
    .brand {{
      font-size: 0.78rem;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 0.35rem;
    }}
    h1 {{
      margin: 0 0 0.35rem;
      font-size: 1.65rem;
      font-weight: 700;
      color: var(--accent);
    }}
    .updated {{
      font-size: 0.85rem;
      color: var(--muted);
      margin: 0;
    }}
    h2 {{
      margin: 1.6rem 0 0.55rem;
      font-size: 1.05rem;
      font-weight: 600;
      color: var(--accent);
    }}
    p, li {{
      font-size: 0.94rem;
      color: #d4d4d8;
    }}
    ul {{
      padding-left: 1.25rem;
      margin: 0.45rem 0 0.9rem;
    }}
    li {{ margin-bottom: 0.35rem; }}
    a {{ color: var(--link); text-underline-offset: 3px; }}
    a:hover {{ color: #ffffff; }}
    code {{
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.84rem;
      background: rgba(255, 255, 255, 0.08);
      padding: 0.12rem 0.4rem;
      border-radius: 6px;
    }}
    nav {{
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      margin-top: 2rem;
      padding-top: 1.25rem;
      border-top: 1px solid var(--border);
      font-size: 0.88rem;
    }}
  </style>
</head>
<body>
  <main>
    <header>
      <div class="brand">DriveConnector &middot; driveconnector.site</div>
      <h1>{heading}</h1>
      <p class="updated">Last updated: {updated}</p>
    </header>
    {body_html}
    <nav>
      <a href="/">&larr; Back to DriveConnector</a>
      <a href="{alt_href}">{alt_label}</a>
    </nav>
  </main>
</body>
</html>
"""


PRIVACY_POLICY_HTML: str = _render_legal_page(
    title="Privacy Policy — DriveConnector",
    heading="Privacy Policy",
    updated="December 3, 2026",
    alt_href="/terms",
    alt_label="Terms of Service",
    body_html="""
    <p>
      This Privacy Policy explains how <strong>DriveConnector</strong> (<code>driveconnector.site</code>)
      accesses, uses, stores, and protects data when you connect your Google account.
    </p>

    <h2>1. Google Data Accessed</h2>
    <p>When you sign in with Google OAuth 2.0, DriveConnector requests access only to:</p>
    <ul>
      <li><code>https://www.googleapis.com/auth/drive</code> — to list your Google Drive media files, stream playback, upload media you initiate, and copy or move files you select between your connected Google Drives.</li>
      <li>Basic Google Drive account profile information (display name, email address, avatar URL, and Drive storage quota) to display which Drive account is connected.</li>
    </ul>

    <h2>2. How Google Data Is Used</h2>
    <ul>
      <li><strong>Library Sync &amp; Playback:</strong> Metadata of video files in your authorized Google Drive is cataloged solely in your server instance so you can browse and stream your own media.</li>
      <li><strong>User-Initiated Uploads &amp; Drive-to-Drive Transfers:</strong> File contents transferred between two Google Drives you connect are streamed chunk-by-chunk through RAM directly from source Drive to destination Drive and are never inspected, retained, or repurposed.</li>
      <li>No Google user data is used for advertising, profiling, analytics resale, or AI/ML model training.</li>
    </ul>

    <h2>3. Google API Limited Use Disclosure</h2>
    <p>
      DriveConnector's use and transfer to any other app of information received from Google APIs will adhere to the
      <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">
        Google API Services User Data Policy
      </a>, including the Limited Use requirements.
    </p>

    <h2>4. Storage, Security &amp; Data Sharing</h2>
    <ul>
      <li>OAuth access and refresh tokens are stored exclusively within your DriveConnector server database for the authenticated user account that linked them.</li>
      <li>We never sell, rent, or share your Google user data or OAuth tokens with third parties.</li>
    </ul>

    <h2>5. Revocation &amp; Deletion</h2>
    <p>
      You can disconnect any linked Google Drive at any time inside the DriveConnector UI, or revoke access directly from your
      <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account Permissions</a> page.
      Disconnecting immediately removes the stored OAuth credentials from the server.
    </p>
    """,
)


TERMS_OF_SERVICE_HTML: str = _render_legal_page(
    title="Terms of Service — DriveConnector",
    heading="Terms of Service",
    updated="December 3, 2026",
    alt_href="/privacy",
    alt_label="Privacy Policy",
    body_html="""
    <p>
      By accessing or using <strong>DriveConnector</strong> (<code>driveconnector.site</code>), you agree to be bound
      by these Terms of Service.
    </p>

    <h2>1. Description of Service</h2>
    <p>
      DriveConnector is a personal media library and cloud storage utility that lets you index, stream, upload, and
      transfer files across storage locations and Google Drive accounts you own or are authorized to access.
    </p>

    <h2>2. User Responsibilities</h2>
    <ul>
      <li>You are solely responsible for all media, files, and metadata you connect, upload, stream, or transfer through DriveConnector.</li>
      <li>You agree to use DriveConnector only with accounts and content you are legally permitted to access and in compliance with all applicable laws and the Google Terms of Service.</li>
      <li>You are responsible for safeguarding your login credentials and server access controls.</li>
    </ul>

    <h2>3. Account Termination &amp; Revocation</h2>
    <p>
      You may stop using DriveConnector and disconnect any linked Google Drive accounts at any time, or revoke OAuth access
      from your Google Account settings. Access may also be suspended if used for unlawful or abusive activity.
    </p>

    <h2>4. Disclaimer of Warranties &amp; Limitation of Liability</h2>
    <p>
      DriveConnector is provided on an &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; basis without warranties of any kind,
      express or implied. To the maximum extent permitted by law, the operators of DriveConnector shall not be liable for any
      indirect, incidental, or consequential damages, or any loss of data arising from your use of the service.
    </p>
    """,
)
