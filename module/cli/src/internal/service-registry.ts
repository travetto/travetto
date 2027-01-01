import fs from 'node:fs/promises';
import path from 'node:path';

export type ServiceStatus = 'success' | 'failure' | 'message';

const compareVersions = (left: string, right: string): number => {
  const leftParts = left.split('.').map(part => +part);
  const rightParts = right.split('.').map(part => +part);
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index += 1) {
    if ((leftParts[index] ?? 0) !== (rightParts[index] ?? 0)) {
      return (leftParts[index] ?? 0) - (rightParts[index] ?? 0);
    }
  }
  return 0;
};

async function fetchJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${url}`);
  }
  return (await response.json()) as T;
}

async function fetchTags(registry: string | undefined, repository: string): Promise<string[]> {
  if (!registry) {
    const [namespace, name] = repository.includes('/') ? repository.split('/', 2) : ['library', repository];
    const tags: string[] = [];
    let url: string | null = `https://hub.docker.com/v2/namespaces/${namespace}/repositories/${name}/tags?page_size=100`;
    for (let page = 0; page < 10 && url; page += 1) {
      const payload: { results?: { name: string }[]; next?: string | null } = await fetchJson(url);
      tags.push(...(payload.results ?? []).map(entry => entry.name));
      url = payload.next ?? null;
    }
    return tags;
  }

  const url = `https://${registry}/v2/${repository}/tags/list`;
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (response.ok) {
    return ((await response.json()) as { tags?: string[] }).tags ?? [];
  }
  const challenge = response.status === 401 ? response.headers.get('www-authenticate') : null;
  const realm = challenge?.match(/realm="([^"]+)"/)?.[1];
  if (realm) {
    const tokenUrl = new URL(realm);
    for (const key of ['service', 'scope']) {
      const value = challenge?.match(new RegExp(`${key}="([^"]+)"`))?.[1];
      if (value) {
        tokenUrl.searchParams.set(key, value);
      }
    }
    const tokenPayload = await fetchJson<{ token?: string; access_token?: string }>(tokenUrl.toString());
    const token = tokenPayload.token ?? tokenPayload.access_token;
    if (token) {
      return (await fetchJson<{ tags?: string[] }>(url, { Authorization: `Bearer ${token}` })).tags ?? [];
    }
  }
  throw new Error(`HTTP ${response.status} from ${url}`);
}

/**
 * Helper for checking Docker registries and updating local `support/service.*` files
 */
export class ServiceRegistryUtil {
  static async *checkVersion(
    image: string,
    version: string | number,
    options: { includeMajor?: boolean; upgrade?: boolean; sourceFilePath?: string } = {}
  ): AsyncIterable<[ServiceStatus, string]> {
    const current = `${version}`;
    const colonIndex = image.lastIndexOf(':');
    const tag = image.slice(colonIndex + 1);
    const suffix = tag.startsWith(current) ? tag.slice(current.length) : '';
    const fullRepository = image.slice(0, colonIndex);
    const firstSlash = fullRepository.indexOf('/');
    const hasRegistry = firstSlash > 0 && /[.:]/.test(fullRepository.slice(0, firstSlash));
    const registry = hasRegistry ? fullRepository.slice(0, firstSlash) : undefined;
    const repository = hasRegistry ? fullRepository.slice(firstSlash + 1) : fullRepository;

    if (!/^\d+(?:\.\d+)*$/.test(current)) {
      return yield ['message', current === 'latest' ? 'Pinned to latest' : `Non-numeric tag (${current})`];
    }

    yield ['message', 'Checking registry...'];
    const tags = await fetchTags(registry, repository);
    const precision = current.split('.').length;
    const escapedSuffix = suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`^(\\d+(?:\\.\\d+){${precision - 1}})${escapedSuffix}$`);
    const currentMajor = current.split('.')[0];

    const latestVersion = tags
      .map(candidate => candidate.match(pattern)?.[1])
      .filter((candidate): candidate is string => !!candidate && (options.includeMajor !== false || candidate.split('.')[0] === currentMajor))
      .toSorted((left, right) => compareVersions(right, left))[0];

    if (!latestVersion || compareVersions(latestVersion, current) <= 0) {
      return yield ['success', 'Up to date'];
    }

    if (!options.upgrade) {
      return yield ['message', `Update available: ${latestVersion}${suffix}`];
    }

    const filePath = options.sourceFilePath;
    if (!filePath || filePath.split(path.sep).includes('node_modules')) {
      return yield ['message', `${latestVersion}${suffix} available (source file not editable)`];
    }

    const content = await fs.readFile(filePath, 'utf8');
    const escapedCurrent = current.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const versionPattern = new RegExp(`(const\\s+version\\s*=\\s*(?:process\\.env\\.[A-Z0-9_]+\\s*\\|\\|\\s*)?')${escapedCurrent}('\\s*;)`);
    if (!versionPattern.test(content)) {
      return yield ['message', `${latestVersion}${suffix} available (version literal not found)`];
    }

    await fs.writeFile(filePath, content.replace(versionPattern, `$1${latestVersion}$2`), 'utf8');
    yield ['success', `Updated to ${latestVersion}${suffix}`];
  }
}
