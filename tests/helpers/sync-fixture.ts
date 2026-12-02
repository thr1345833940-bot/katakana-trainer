import { worker, type Env } from '../../worker/index';

export const testRepo = 'fixture/katakana-trainer-data';
export const testOrigin = 'http://localhost:4173';
export const testEndpoint = 'https://katakana-trainer-sync.katakana-trainer.workers.dev';
type Files = Map<string, string>;

export class MemoryGit {
  private seq = 1;
  private tip = '1'.padStart(40, '0');
  private commits = new Map([[this.tip, { tree: this.tip, parent: '' }]]);
  private trees = new Map<string, Files>([[this.tip, new Map()]]);
  visibility = true;
  writes = 0;

  files() { return this.trees.get(this.commits.get(this.tip)!.tree)!; }

  private sha() { return (++this.seq).toString(16).padStart(40, '0'); }

  fetch: typeof fetch = async (input, options) => {
    const url = new URL(String(input));
    const prefix = '/repos/' + testRepo;
    const reply = (body: unknown, status = 200) => Response.json(body, { status });
    if (url.origin !== 'https://api.github.com' || !url.pathname.startsWith(prefix)) return reply({}, 403);
    const path = url.pathname.slice(prefix.length);
    const method = options?.method ?? 'GET';
    if (!path && method === 'GET') return reply({ private: this.visibility, full_name: testRepo });
    if (path === '/git/ref/heads/main' && method === 'GET') return reply({ object: { sha: this.tip } });
    if (path.startsWith('/contents/') && method === 'GET') {
      const name = path.slice('/contents/'.length);
      const commit = this.commits.get(url.searchParams.get('ref') ?? '');
      const files = commit && this.trees.get(commit.tree);
      const content = files?.get(name);
      if (content) return new Response(content);
      const children = [...(files?.keys() ?? [])].filter(key => key.startsWith(name + '/'));
      return children.length ? reply(children.map(key => ({ name: key.slice(name.length + 1) }))) : reply({}, 404);
    }
    if (path.startsWith('/git/commits/') && method === 'GET') {
      const commit = this.commits.get(path.slice('/git/commits/'.length));
      return commit ? reply({ tree: { sha: commit.tree } }) : reply({}, 404);
    }
    if (path === '/git/trees' && method === 'POST') {
      const body = JSON.parse(String(options?.body));
      const sha = this.sha();
      const files = new Map(this.trees.get(body.base_tree));
      for (const entry of body.tree) {
        if (entry.sha !== null) files.set(entry.path, entry.content);
        else if (entry.type === 'tree') {
          for (const name of files.keys()) if (name.startsWith(entry.path + '/')) files.delete(name);
        } else files.delete(entry.path);
      }
      this.trees.set(sha, files);
      return reply({ sha }, 201);
    }
    if (path === '/git/commits' && method === 'POST') {
      const body = JSON.parse(String(options?.body));
      const sha = this.sha();
      this.commits.set(sha, { tree: body.tree, parent: body.parents[0] });
      return reply({ sha }, 201);
    }
    if (path === '/git/refs/heads/main' && method === 'PATCH') {
      const body = JSON.parse(String(options?.body));
      if (body.force !== false || this.commits.get(body.sha)?.parent !== this.tip) return reply({}, 422);
      this.tip = body.sha;
      this.writes += 1;
      return reply({ object: { sha: this.tip } });
    }
    return reply({}, 404);
  };
}

export function syncFixture() {
  const git = new MemoryGit();
  const allow = { limit: async () => ({ success: true }) };
  const env: Env = {
    GITHUB_DATA_REPO: testRepo, ALLOWED_ORIGIN: testOrigin, GITHUB_TOKEN: 'fixture-token',
    LOGIN_HMAC_SECRET: 'fixture-only-login-key-aaaaaaaaaaaa', SESSION_SIGNING_SECRET: 'fixture-only-session-key-bbbbbbbbb',
    PUBLIC_REGISTRATION: 'true', MAX_ACCOUNTS: '8', MAX_ACCOUNT_BYTES: '12582912',
    AUTH_LIMITER: allow, AUTH_TOTAL_LIMITER: allow, READ_LIMITER: allow, WRITE_LIMITER: allow,
  };
  const edge = worker(git.fetch);
  async function callVersion(version: 'v1' | 'v2', path: string, body?: unknown, token?: string, origin = testOrigin) {
    const response = await edge.fetch(new Request(testEndpoint + '/' + version + '/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    return { status: response.status, body: await response.json(), headers: response.headers };
  }
  const call = (path: string, body?: unknown, token?: string, origin = testOrigin) =>
    callVersion('v1', path, body, token, origin);
  const callV2 = (path: string, body?: unknown, token?: string, origin = testOrigin) =>
    callVersion('v2', path, body, token, origin);
  return { git, env, edge, call, callV2 };
}
