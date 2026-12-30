export const TAVI_GITHUB_REPO = 'ByteKen/tavi';
export const TAVI_FALLBACK_VERSION = '0.10.1';

export type UpdateCheckOutcome =
  | { status: 'up-to-date'; current: string; latest: string; checkedAt: string }
  | { status: 'update-available'; current: string; latest: string; url: string; notes: string; publishedAt: string | null; checkedAt: string }
  | { status: 'no-releases'; current: string; checkedAt: string }
  | { status: 'error'; current: string; message: string; checkedAt: string };

export function parseSemver(raw: string): [number, number, number] {
  const withoutBuild = raw.trim().replace(/^v/i, '').split('+')[0] ?? '0.0.0';
  const cleaned = withoutBuild.split('-')[0] ?? '0.0.0';
  const parts = cleaned.split('.').map((n) => Number.parseInt(n, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0,
  ];
}

function extractPrerelease(raw: string): string[] {
  const withoutBuild = raw.trim().replace(/^v/i, '').split('+')[0] ?? '';
  const dash = withoutBuild.indexOf('-');
  if (dash < 0) return [];
  const rest = withoutBuild.slice(dash + 1).trim();
  return rest ? rest.split('.') : [];
}

/** SemVer 2.0.0 precedence comparison: returns `1` if `a > b`, `-1` if `a < b`, or `0` if equal. */
export function compareSemver(a: string, b: string): number {
  const [a0, a1, a2] = parseSemver(a);
  const [b0, b1, b2] = parseSemver(b);
  if (a0 !== b0) return a0 > b0 ? 1 : -1;
  if (a1 !== b1) return a1 > b1 ? 1 : -1;
  if (a2 !== b2) return a2 > b2 ? 1 : -1;

  const preA = extractPrerelease(a);
  const preB = extractPrerelease(b);
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;

  const len = Math.max(preA.length, preB.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= preA.length) return -1;
    if (i >= preB.length) return 1;
    const idA = preA[i];
    const idB = preB[i];
    if (idA === idB) continue;
    const numA = /^\d+$/.test(idA);
    const numB = /^\d+$/.test(idB);
    if (numA && numB) return Number(idA) > Number(idB) ? 1 : -1;
    if (numA !== numB) return numA ? -1 : 1;
    return idA > idB ? 1 : -1;
  }
  return 0;
}

function nowClock(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export async function checkLatestGithubRelease(
  currentVersion: string,
  repo = TAVI_GITHUB_REPO,
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateCheckOutcome> {
  const checkedAt = nowClock();
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (res.status === 404) {
      return { status: 'no-releases', current: currentVersion, checkedAt };
    }
    if (!res.ok) {
      return {
        status: 'error',
        current: currentVersion,
        message: `GitHub API returned HTTP ${res.status}`,
        checkedAt,
      };
    }
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      published_at?: string;
    };
    const latest = (data.tag_name ?? '').trim().replace(/^v/i, '');
    if (!latest) {
      return { status: 'no-releases', current: currentVersion, checkedAt };
    }
    if (compareSemver(latest, currentVersion) > 0) {
      return {
        status: 'update-available',
        current: currentVersion,
        latest,
        url: data.html_url || `https://github.com/${repo}/releases`,
        notes: (data.body ?? '').trim(),
        publishedAt: data.published_at ?? null,
        checkedAt,
      };
    }
    return { status: 'up-to-date', current: currentVersion, latest, checkedAt };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Request timed out — check your network connection.'
        : 'Unable to reach GitHub Releases — check your network connection.';
    return { status: 'error', current: currentVersion, message: msg, checkedAt };
  } finally {
    globalThis.clearTimeout(timer);
  }
}
