import { APP_GIT_COMMIT, APP_VERSION } from '../buildInfo';
import {
  AppUpdateStatus,
  GitHubReleaseAsset,
  GitHubReleasePayload,
  parseReleaseUpdateStatus,
} from '../utils/updateParser';

export type { AppUpdateStatus, GitHubReleaseAsset, GitHubReleasePayload };
export { parseReleaseUpdateStatus };

const RELEASE_ENDPOINT =
  'https://api.github.com/repos/HummaX/driveConnector/releases/tags/android-latest';

export async function checkForAppUpdate(): Promise<AppUpdateStatus> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(RELEASE_ENDPOINT, {
      headers: {
        Accept: 'application/vnd.github+json',
        'Cache-Control': 'no-cache',
      },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as GitHubReleasePayload;
    return parseReleaseUpdateStatus(data, APP_GIT_COMMIT, APP_VERSION);
  } finally {
    clearTimeout(timer);
  }
}
