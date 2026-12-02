export class Fault extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: string) {
    super(message);
  }
}

export interface GitFile {
  path: string;
  mode: '100644' | '040000';
  type: 'blob' | 'tree';
  content?: string;
  sha?: null;
}
export const file = (path: string, value: unknown): GitFile =>
  ({ path, mode: '100644', type: 'blob', content: JSON.stringify(value) });
export const remove = (path: string, directory = false): GitFile =>
  ({ path, mode: directory ? '040000' : '100644', type: directory ? 'tree' : 'blob', sha: null });
export const retryConflict = () => new Fault(409, 'conflict', '云端数据刚有更新，请重新同步。');

export class GitHub {
  constructor(private repo: string, private branch: string, private token: string,
    private send: typeof fetch = (input, init) => fetch(input, init)) {}
  private url(path: string) { return 'https://api.github.com/repos/' + this.repo + path; }

  private async request(path: string, method = 'GET', body?: unknown, raw = false): Promise<Response> {
    const headers = {
      Authorization: 'Bearer ' + this.token,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'User-Agent': 'Katakana-Trainer-Sync',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(path.startsWith('/git/ref/') ? { 'Cache-Control': 'no-cache' } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    };
    const bodyText = body === undefined ? undefined : JSON.stringify(body);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this.send(this.url(path), {
          method, headers, body: bodyText,
          // Keep authorization on the original request across Worker compatibility dates.
          redirect: 'manual', signal: AbortSignal.timeout(10_000),
        });
        if (attempt || ![502, 503, 504].includes(response.status)) return response;
        void response.body?.cancel().catch(() => undefined);
      } catch {
        // A retry repeats an immutable object write or the same non-forced ref update.
      }
    }
    throw new Fault(503, 'upstream', '云端仓库连接超时，请稍后再试。');
  }

  private async read<T>(response: Response, missing = false): Promise<T | null> {
    if (response.ok) {
      try { return await response.json() as T; }
      catch { throw new Fault(503, 'upstream', '云端仓库返回了无法读取的数据。'); }
    }
    if (response.status === 404 && missing) return null;
    const remaining = response.headers.get('x-ratelimit-remaining');
    const retry = response.headers.get('retry-after');
    if (response.status === 429 || (response.status === 403 && (remaining === '0' || retry))) {
      const until = Number(response.headers.get('x-ratelimit-reset')) * 1000;
      const seconds = Number(retry) || Math.max(60, Math.ceil((until - Date.now()) / 1000));
      throw new Fault(429, 'upstream_rate', '云端仓库正在限流，未确认的数据仍保存在本机。', String(seconds));
    }
    throw new Fault(503, 'upstream', '云端仓库暂时不可用。');
  }

  async verifyPrivate() {
    const repo = await this.read<{ private: boolean; full_name: string }>(await this.request(''));
    if (!repo?.private || repo.full_name.toLowerCase() !== this.repo.toLowerCase()) {
      throw new Fault(503, 'repository_visibility', '云同步需要配置专用的私有数据仓库。');
    }
  }

  async version(): Promise<string> {
    const result = await this.read<{ object: { sha: string } }>(await this.request('/git/ref/heads/' + this.branch));
    if (!result || !/^[0-9a-f]{40}$/u.test(result.object.sha)) throw new Fault(503, 'upstream', '无法确认云端版本。');
    return result.object.sha;
  }

  async get<T>(path: string, version: string): Promise<T | null> {
    return this.read<T>(await this.request('/contents/' + path + '?ref=' + version, 'GET', undefined, true), true);
  }

  async list(path: string, version: string) {
    const entries = await this.read<unknown>(await this.request('/contents/' + path + '?ref=' + version), true);
    if (entries === null) return [];
    if (!Array.isArray(entries)) throw new Fault(503, 'upstream', '账户索引格式异常。');
    return entries;
  }

  async commit(parent: string, changes: GitFile[], message: string): Promise<boolean> {
    const base = await this.read<{ tree: { sha: string } }>(await this.request('/git/commits/' + parent));
    const tree = await this.read<{ sha: string }>(await this.request('/git/trees', 'POST', {
      base_tree: base!.tree.sha, tree: changes,
    }));
    const commit = await this.read<{ sha: string }>(await this.request('/git/commits', 'POST', {
      tree: tree!.sha, parents: [parent], message,
    }));
    const response = await this.request('/git/refs/heads/' + this.branch, 'PATCH', {
      sha: commit!.sha, force: false,
    });
    if (response.status === 409 || response.status === 422) return false;
    await this.read(response);
    return true;
  }

  async update<T>(produce: (version: string) => Promise<{ value: T; changes: GitFile[]; message: string }>): Promise<T> {
    await this.verifyPrivate();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const version = await this.version();
      const { value, changes, message } = await produce(version);
      if (!changes.length || await this.commit(version, changes, message)) return value;
    }
    throw retryConflict();
  }
}
