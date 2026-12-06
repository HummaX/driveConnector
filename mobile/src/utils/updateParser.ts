export interface GitHubReleaseAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

export interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  body?: string;
  target_commitish?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

export interface AppUpdateStatus {
  updateAvailable: boolean;
  latestLabel: string;
  downloadUrl: string | null;
  checkedCommit?: string;
  remoteVersion?: string;
  assetSizeBytes?: number;
  publishedAt?: string;
  releaseNotes?: string;
}

const SAFE_GITHUB_URL_RE =
  /^https:\/\/(?:github\.com\/HummaX\/driveConnector\/|objects\.githubusercontent\.com\/|release-assets\.githubusercontent\.com\/)/i;

function extractRemoteCommit(data: GitHubReleasePayload): string {
  const searchBlob = `${data.body || ''} ${data.name || ''} ${data.tag_name || ''}`;
  const backtickMatch = searchBlob.match(/`([0-9a-f]{7,40})`/i);
  if (backtickMatch?.[1]) return backtickMatch[1].slice(0, 7).toLowerCase();

  const gitMatch = searchBlob.match(/\bgit\s+([0-9a-f]{7,40})\b/i);
  if (gitMatch?.[1]) return gitMatch[1].slice(0, 7).toLowerCase();

  const hexMatch = searchBlob.match(/\b([0-9a-f]{7,40})\b/i);
  if (hexMatch?.[1]) return hexMatch[1].slice(0, 7).toLowerCase();

  const target = String(data.target_commitish || '').trim();
  if (/^[0-9a-f]{7,40}$/i.test(target)) {
    return target.slice(0, 7).toLowerCase();
  }
  return '';
}

function summarizeReleaseNotes(body?: string): string | undefined {
  if (!body) return undefined;
  const clean = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!clean) return undefined;
  return clean.length > 220 ? `${clean.slice(0, 217).trim()}...` : clean;
}

export function parseReleaseUpdateStatus(
  data: GitHubReleasePayload,
  localCommitInput: string,
  localVersionInput: string
): AppUpdateStatus {
  const apkAsset = (data.assets || []).find((a) =>
    (a.name || '').toLowerCase().endsWith('.apk')
  );
  const rawDownloadUrl = apkAsset?.browser_download_url || data.html_url || null;
  const isSafeGithubUrl = Boolean(rawDownloadUrl && SAFE_GITHUB_URL_RE.test(rawDownloadUrl));
  const downloadUrl = isSafeGithubUrl
    ? rawDownloadUrl
    : 'https://github.com/HummaX/driveConnector/releases/tag/android-latest';

  const remoteCommit = extractRemoteCommit(data);
  const localCommit = String(localCommitInput || '').slice(0, 7).toLowerCase();

  const looksLikeRemoteSha = /^[0-9a-f]{7}$/i.test(remoteCommit);
  const looksLikeLocalSha = /^[0-9a-f]{7}$/i.test(localCommit);
  const commitDiffers = Boolean(
    looksLikeRemoteSha && looksLikeLocalSha && remoteCommit !== localCommit
  );

  const verMatch = `${data.name || ''} ${data.body || ''}`.match(/\bv?(\d+\.\d+\.\d+)\b/i);
  const remoteVersion = verMatch?.[1];
  const localVersion = String(localVersionInput || '').trim();
  const versionDiffers = Boolean(remoteVersion && localVersion && remoteVersion !== localVersion);

  const updateAvailable = Boolean(commitDiffers || versionDiffers);

  let latestLabel = `v${localVersion || 'latest'}`;
  if (remoteVersion && remoteCommit) {
    latestLabel = `v${remoteVersion} · ${remoteCommit}`;
  } else if (remoteCommit) {
    latestLabel = `Build ${remoteCommit}`;
  } else if (remoteVersion) {
    latestLabel = `v${remoteVersion}`;
  } else if (data.name) {
    latestLabel = data.name.slice(0, 36);
  } else if (data.tag_name) {
    latestLabel = data.tag_name.slice(0, 36);
  }

  return {
    updateAvailable,
    latestLabel,
    downloadUrl,
    checkedCommit: remoteCommit || undefined,
    remoteVersion,
    assetSizeBytes:
      typeof apkAsset?.size === 'number' && apkAsset.size > 0 ? apkAsset.size : undefined,
    publishedAt: data.published_at || undefined,
    releaseNotes: summarizeReleaseNotes(data.body),
  };
}
