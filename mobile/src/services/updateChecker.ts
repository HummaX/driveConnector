import { APP_GIT_COMMIT, APP_VERSION } from '../buildInfo';

export interface AppUpdateStatus {
  updateAvailable: boolean;
  latestLabel: string;
  downloadUrl: string | null;
  checkedCommit?: string;
}

const RELEASE_ENDPOINT = 'https://api.github.com/repos/HummaX/driveConnector/releases/tags/android-latest';

export async function checkForAppUpdate(): Promise<AppUpdateStatus> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(RELEASE_ENDPOINT, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {
      tag_name?: string;
      name?: string;
      body?: string;
      target_commitish?: string;
      html_url?: string;
      published_at?: string;
      assets?: Array<{ name?: string; browser_download_url?: string }>;
    };

    const apkAsset = (data.assets || []).find((a) => (a.name || '').toLowerCase().endsWith('.apk'));
    const rawDownloadUrl = apkAsset?.browser_download_url || data.html_url || null;
    const isSafeGithubUrl = Boolean(
      rawDownloadUrl &&
        /^https:\/\/(?:github\.com\/HummaX\/driveConnector\/|objects\.githubusercontent\.com\/|release-assets\.githubusercontent\.com\/)/i.test(
          rawDownloadUrl
        )
    );
    const downloadUrl = isSafeGithubUrl
      ? rawDownloadUrl
      : 'https://github.com/HummaX/driveConnector/releases/tag/android-latest';

    const searchBlob = `${data.name || ''} ${data.body || ''} ${data.tag_name || ''}`;
    const commitMatch = searchBlob.match(/\b([0-9a-f]{7,40})\b/i);
    const remoteCommit = (commitMatch?.[1] || data.target_commitish || '').slice(0, 8).toLowerCase();
    const localCommit = String(APP_GIT_COMMIT || '').slice(0, 8).toLowerCase();

    const looksLikeCommit = /^[0-9a-f]{7,8}$/i.test(remoteCommit);
    const commitDiffers =
      looksLikeCommit &&
      Boolean(localCommit) &&
      localCommit !== 'dev' &&
      localCommit !== 'unknown' &&
      remoteCommit !== localCommit;

    const verMatch = `${data.name || ''} ${data.body || ''}`.match(/v(\d+\.\d+\.\d+)/i);
    const remoteVersion = verMatch?.[1];
    const versionDiffers = Boolean(remoteVersion && remoteVersion !== APP_VERSION);

    const updateAvailable = Boolean(commitDiffers || versionDiffers);
    const latestLabel = data.name || (remoteCommit ? `Build ${remoteCommit}` : data.tag_name || `v${APP_VERSION}`);

    return {
      updateAvailable,
      latestLabel,
      downloadUrl,
      checkedCommit: remoteCommit || undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}
