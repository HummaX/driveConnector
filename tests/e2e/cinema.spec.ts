import { expect, test } from '@playwright/test';

test.describe('Cloud Cinema E2E Flow', () => {
  test('login -> connect Drive -> sync -> play video -> upload to Drive', async ({ page }) => {
    // Route API calls so this E2E spec runs deterministically against mocked backend responses or live server
    let synced = false;
    let uploadedToDrive = false;

    await page.route('**/api/auth/status', (route) =>
      route.fulfill({ json: { auth_required: true } })
    );
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({ status: 401, json: { detail: 'Not authenticated' } })
    );
    await page.route('**/api/auth/token', (route) =>
      route.fulfill({
        json: { access_token: 'e2e-jwt-token', username: 'alice', role: 'user', display_name: 'Alice' },
      })
    );
    await page.route('**/api/client/session', (route) =>
      route.fulfill({ json: { browser_name: 'Chromium', continue_watching: [] } })
    );
    await page.route('**/api/playlists', (route) => route.fulfill({ json: { playlists: [] } }));
    await page.route('**/api/media/transfers/active', (route) =>
      route.fulfill({ json: { transfers: [] } })
    );
    await page.route('**/api/discover/catalog*', (route) => route.fulfill({ json: { items: [] } }));
    await page.route('**/api/media?**', (route) =>
      route.fulfill({
        json: {
          page: 1,
          limit: 24,
          total: synced ? 1 : 0,
          total_pages: 1,
          items: synced
            ? [
                {
                  video_id: 'e2e-vid-1',
                  title: 'Holiday Trip.mp4',
                  source: uploadedToDrive ? 'GDRIVE' : 'LOCAL',
                  status: 'LOCAL_READY',
                  drive_file_id: uploadedToDrive ? 'drive-1' : null,
                  file_size_bytes: 10485760,
                },
              ]
            : [],
        },
      })
    );
    await page.route('**/api/media/e2e-vid-1', (route) =>
      route.fulfill({
        json: {
          video_id: 'e2e-vid-1',
          title: 'Holiday Trip.mp4',
          status: 'LOCAL_READY',
          direct_play_compatible: true,
        },
      })
    );
    await page.route('**/api/media/e2e-vid-1/signed-urls', (route) =>
      route.fulfill({
        json: {
          video_id: 'e2e-vid-1',
          expires_in: 900,
          direct_play_compatible: true,
          stream_url: '/api/media/e2e-vid-1/stream?sig=ok',
          poster_url: null,
          vtt_url: '/api/media/e2e-vid-1/thumbnails.vtt',
          audio_urls: {},
          subtitle_urls: {},
        },
      })
    );
    await page.route('**/api/sync/config', (route) =>
      route.fulfill({
        json: {
          configured: true,
          drive_account: { display_name: 'Alice Drive', email: 'alice@gmail.com' },
        },
      })
    );
    await page.route('**/api/sync/drive-info', (route) =>
      route.fulfill({
        json: {
          connected: true,
          drive_account: { display_name: 'Alice Drive', email: 'alice@gmail.com' },
        },
      })
    );
    await page.route('**/api/sync/oauth/status', (route) =>
      route.fulfill({ json: { configured: true, redirect_uri: 'http://localhost/api/sync/oauth/callback' } })
    );
    await page.route('**/api/sync/trigger', (route) => {
      synced = true;
      return route.fulfill({ json: { status: 'success', total_cataloged: 1 } });
    });
    await page.route('**/api/media/e2e-vid-1/upload-drive', (route) => {
      uploadedToDrive = true;
      return route.fulfill({ json: { status: 'uploading', video_id: 'e2e-vid-1' } });
    });

    await page.goto('/');

    // 1. Login
    await page.fill('#auth-username-input', 'alice');
    await page.fill('#auth-password-input', 'alice_secret');
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({ json: { username: 'alice', role: 'user', display_name: 'Alice' } })
    );
    await page.click('button:has-text("Sign In")');

    // 2. Open Drive Modal & Sync
    await page.click('button:has-text("Google Drive")');
    await expect(page.locator('text=alice@gmail.com')).toBeVisible();
    await page.click('button:has-text("Sync Videos Now")');
    await page.click('button[aria-label="Close Google Drive modal"]');

    // 3. Verify synced video card appears & play video
    await expect(page.locator('text=Holiday Trip.mp4')).toBeVisible();
    await page.click('button:has-text("Stream")');
    await expect(page.locator('video')).toBeVisible();
    await page.click('button[aria-label="Close player"]');

    // 4. Upload to Drive
    await page.click('button[title="Upload to Google Drive"]');
  });
});
