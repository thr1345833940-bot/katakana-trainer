import {
  ACCOUNT_ID, DIGEST, MAX_BATCH_BYTES, MAX_BATCHES, MAX_PERSONAL_BYTES, MAX_REQUEST_BYTES, MONTH,
  extendedEvent, normalizeCode, only, utf8, validBatch, validPersonal,
} from '../src/cloud-schema';
import { MODES, type Preferences } from '../src/model';
import { emptyHead, type CloudHead, type TrainingBatch } from '../src/sync-model';
import type { Observation } from '../src/model';
import { count } from '../src/validation';
import { authenticate, hex, inviteMatches, issueSession, loginHash, unauthorized, type Claims, type Profile } from './auth';
import { Fault, GitHub, file, remove, retryConflict } from './github';

interface Limiter { limit(input: { key: string }): Promise<{ success: boolean }> }
export interface Env {
  LOGIN_HMAC_SECRET: string;
  SESSION_SIGNING_SECRET: string;
  GITHUB_TOKEN: string;
  INVITE_CODE?: string;
  GITHUB_DATA_REPO: string;
  GITHUB_DATA_BRANCH?: string;
  ALLOWED_ORIGIN: string;
  PUBLIC_REGISTRATION: string;
  REQUIRE_INVITE?: string;
  MAX_ACCOUNTS: string;
  MAX_ACCOUNT_BYTES: string;
  AUTH_LIMITER: Limiter;
  AUTH_TOTAL_LIMITER: Limiter;
  READ_LIMITER: Limiter;
  WRITE_LIMITER: Limiter;
}

const keys = (accountId: string) => ({
  directory: 'users/' + accountId, profile: 'users/' + accountId + '/profile.json',
  state: 'users/' + accountId + '/state.json',
});
const accountPath = (hash: string) => 'accounts/' + hash + '.json';
const batchPath = (accountId: string, month: string, id: string) =>
  keys(accountId).directory + '/training/' + month + '/' + id + '.json';

async function payload(request: Request, max: number) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json') || !request.body) {
    throw new Fault(415, 'body_type', '请提交 JSON 请求。');
  }
  const tooLarge = () => new Fault(413, 'payload_limit', '本次同步数据超过容量限制，资料仍保存在本机。');
  if (Number(request.headers.get('content-length')) > max) throw tooLarge();
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > max) {
        void reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      chunks.push(decoder.decode(part.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join('')) as unknown;
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault(400, 'json', '请求 JSON 无法读取。');
  } finally { reader.releaseLock(); }
}

async function limit(binding: Limiter, key: string) {
  if (!(await binding.limit({ key })).success) {
    throw new Fault(429, 'rate', '请求过于频繁，请稍后再试。', '60');
  }
}

function verifiedProfile(profile: Profile | null, claims: Claims) {
  if (!profile || profile.schemaVersion !== 1 || profile.accountId !== claims.sub ||
      profile.credentialVersion !== claims.cv || !DIGEST.test(profile.loginHash)) throw unauthorized();
  return profile;
}

async function getProfile(git: GitHub, claims: Claims, parent: string) {
  return verifiedProfile(await git.get<Profile>(keys(claims.sub).profile, parent), claims);
}

async function head(git: GitHub, accountId: string, parent: string) {
  const stored = await git.get<CloudHead>(keys(accountId).state, parent);
  return stored ?? emptyHead();
}

const invalid = () => new Fault(400, 'input', '请求内容不完整或格式不正确。');
const occupied = () => new Fault(409, 'code_taken', '这个登录码已被使用。请登录已有账户，或选用其他登录码。');

function sameCode(first: unknown, second: unknown) {
  return typeof first === 'string' && typeof second === 'string' &&
    first.length <= 256 && second.length <= 256 && normalizeCode(first) === normalizeCode(second);
}

async function connect(request: Request, env: Env, git: GitHub, path: string) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  await limit(env.AUTH_LIMITER, ip);
  await limit(env.AUTH_TOTAL_LIMITER, 'account-entry');
  const body = await payload(request, 4096);
  if (!only(body, path === '/register' ? 'code confirmation invite' : 'code')) throw invalid();
  if (path === '/login') {
    const hash = await loginHash(body.code, env.LOGIN_HMAC_SECRET);
    await git.verifyPrivate();
    const parent = await git.version();
    const account = await git.get<Profile>(accountPath(hash), parent);
    if (!account || account.schemaVersion !== 1 || !ACCOUNT_ID.test(account.accountId)) throw unauthorized();
    const profile = await getProfile(git, { sub: account.accountId, cv: account.credentialVersion, exp: 0, jti: '' }, parent);
    if (profile.loginHash !== hash) throw unauthorized();
    return issueSession(profile, env.SESSION_SIGNING_SECRET);
  }

  if (env.PUBLIC_REGISTRATION !== 'true') throw new Fault(403, 'registration_closed', '当前未开放注册。');
  if ((env.REQUIRE_INVITE === 'true' || env.INVITE_CODE) &&
      !(env.INVITE_CODE && await inviteMatches(body.invite, env.INVITE_CODE, env.LOGIN_HMAC_SECRET)))
    throw new Fault(403, 'invite', '邀请码无法通过验证。');
  if (!sameCode(body.code, body.confirmation)) throw new Fault(400, 'confirmation', '两次登录码不一致。');
  const hash = await loginHash(body.code, env.LOGIN_HMAC_SECRET, true);
  const profile: Profile = {
    schemaVersion: 1, accountId: crypto.randomUUID(), credentialVersion: 1,
    createdAt: new Date().toISOString(), loginHash: hash,
  };
  await git.update(async (parent) => {
    const [existing, accounts] = await Promise.all([
      git.get(accountPath(hash), parent), git.list('accounts', parent),
    ]);
    if (existing) throw occupied();
    const maximum = Math.max(1, Math.min(500, Number(env.MAX_ACCOUNTS) || 300));
    if (accounts.length >= maximum) throw new Fault(403, 'capacity', '已达到网站账户上限。');
    return { value: null, changes: [file(accountPath(hash), profile), file(keys(profile.accountId).profile, profile)],
      message: 'Create anonymous account' };
  });
  return issueSession(profile, env.SESSION_SIGNING_SECRET);
}

async function editAccount(request: Request, env: Env, git: GitHub, claims: Claims, path: string) {
  await limit(env.AUTH_LIMITER, request.headers.get('CF-Connecting-IP') ?? 'unknown');
  const body = await payload(request, 4096);
  if (!only(body, path === '/rotate' ? 'code newCode confirmation' : 'code')) throw invalid();
  const current = await loginHash(body.code, env.LOGIN_HMAC_SECRET);
  if (path === '/delete') {
    return git.update(async (parent) => {
      const saved = await git.get<Profile>(keys(claims.sub).profile, parent);
      if (!saved) return { value: { deleted: true }, changes: [], message: '' };
      const profile = verifiedProfile(saved, claims);
      if (profile.loginHash !== current) throw unauthorized();
      return { value: { deleted: true }, changes: [remove(accountPath(current)), remove(keys(claims.sub).directory, true)],
        message: 'Delete current anonymous account data' };
    });
  }
  if (!sameCode(body.newCode, body.confirmation)) throw new Fault(400, 'confirmation', '两次新登录码不一致。');
  const hash = await loginHash(body.newCode, env.LOGIN_HMAC_SECRET, true);
  if (hash === current) throw new Fault(400, 'same_code', '请输入与当前不同的新登录码。');
  const updated = await git.update(async (parent) => {
    const profile = await getProfile(git, claims, parent);
    if (profile.loginHash !== current) throw unauthorized();
    if (await git.get(accountPath(hash), parent)) throw occupied();
    const next = { ...profile, loginHash: hash, credentialVersion: profile.credentialVersion + 1 };
    return { value: next, changes: [remove(accountPath(current)), file(accountPath(hash), next),
      file(keys(claims.sub).profile, next)], message: 'Rotate anonymous account login code' };
  });
  return issueSession(updated, env.SESSION_SIGNING_SECRET);
}

function legacyHead(head: CloudHead): CloudHead {
  const { configs, theme, lastMode } = head.personal.preferences;
  const legacy: Preferences = { theme, lastMode, configs: {} };
  for (const mode of MODES) {
    const config = configs[mode];
    if (!config) continue;
    const { smartSources, untrainedScope, ...rest } = config;
    legacy.configs[mode] = rest;
  }
  return { ...head, batches: head.batches.filter(batch => batch.format !== 2),
    personal: { ...head.personal, preferences: legacy } };
}

function mergeLegacyPreferences(incoming: Preferences, current: Preferences): Preferences {
  const configs = { ...incoming.configs };
  for (const mode of MODES) {
    const saved = current.configs[mode];
    if (saved?.smartSources?.length || saved?.untrainedScope) {
      configs[mode] = { ...(configs[mode] ?? saved), smartSources: saved.smartSources, untrainedScope: saved.untrainedScope };
    }
  }
  return { ...incoming, configs, flashAutoSpeech: current.flashAutoSpeech, flowAutoSpeech: current.flowAutoSpeech };
}

async function updateState(request: Request, env: Env, git: GitHub, claims: Claims, modern: boolean) {
  await limit(env.WRITE_LIMITER, claims.sub);
  const body = await payload(request, MAX_REQUEST_BYTES);
  if (!only(body, 'revision personal events') || !count(body.revision) ||
      (body.personal !== undefined && !validPersonal(body.personal)) ||
      (body.events !== undefined && !validBatch(body.events)) ||
      (body.personal === undefined && body.events === undefined)) throw invalid();
  const personal = body.personal;
  const events = body.events;
  const encoded = events === undefined ? undefined : utf8.encode(JSON.stringify(events));
  let descriptor: TrainingBatch | undefined;
  if (events && encoded) {
    const extended = events.some(extendedEvent);
    if (extended && !modern) throw invalid();
    if (encoded.byteLength > MAX_BATCH_BYTES) throw new Fault(413, 'batch_limit', '本批训练记录超过容量。');
    descriptor = {
      month: events[0].day.slice(0, 7), id: hex(await crypto.subtle.digest('SHA-256', encoded)), bytes: encoded.byteLength,
      ...(extended ? { format: 2 } : {}),
    };
  }
  return git.update(async (parent) => {
    await getProfile(git, claims, parent);
    const prior = await head(git, claims.sub, parent);
    if (prior.revision !== body.revision) throw retryConflict();
    const newBatch = descriptor && !prior.batches.some(batch => batch.id === descriptor?.id) ? descriptor : undefined;
    if (!personal && !newBatch) return { value: prior, changes: [], message: '' };
    const next: CloudHead = {
      revision: prior.revision + 1, personal: personal && !modern
        ? { ...personal, preferences: mergeLegacyPreferences(personal.preferences, prior.personal.preferences) }
        : personal ?? prior.personal,
      batches: newBatch ? [...prior.batches, newBatch] : prior.batches,
    };
    const personalBytes = utf8.encode(JSON.stringify(next.personal)).byteLength;
    const maximum = Math.max(MAX_PERSONAL_BYTES, Math.min(32 * 1024 * 1024, Number(env.MAX_ACCOUNT_BYTES) || 12 * 1024 * 1024));
    if (personalBytes > MAX_PERSONAL_BYTES || next.batches.length > MAX_BATCHES ||
        personalBytes + next.batches.reduce((bytes, batch) => bytes + batch.bytes, 0) > maximum)
      throw new Fault(413, 'capacity', '云端账户容量已满。请先导出备份，本机记录仍可使用。');
    const changes = [file(keys(claims.sub).state, next)];
    if (newBatch) changes.push(file(batchPath(claims.sub, newBatch.month, newBatch.id), events));
    return { value: next, changes, message: 'Sync anonymous training data' };
  });
}

export function worker(send?: typeof fetch) {
  return {
    async fetch(request: Request, env: Env) {
      const origin = request.headers.get('Origin');
      const headers = new Headers({
        'Cache-Control': 'no-store', 'Vary': 'Origin', 'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      if (origin === env.ALLOWED_ORIGIN) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Expose-Headers', 'Retry-After');
      }
      const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
      if (origin && origin !== env.ALLOWED_ORIGIN) return reply({ code: 'origin', message: '此来源未配置云同步。' }, 403);
      if (request.method === 'OPTIONS') {
        headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        headers.set('Access-Control-Max-Age', '600');
        return new Response(null, { status: 204, headers });
      }
      const url = new URL(request.url);
      const modern = url.pathname.startsWith('/v2/');
      const path = modern || url.pathname.startsWith('/v1/') ? url.pathname.slice(3) : '';
      const replyHead = (data: CloudHead) => reply(modern ? data : legacyHead(data));
      try {
        const branch = env.GITHUB_DATA_BRANCH ?? 'main';
        if (!env.GITHUB_TOKEN || !env.LOGIN_HMAC_SECRET || !env.SESSION_SIGNING_SECRET ||
            env.LOGIN_HMAC_SECRET.length < 32 || env.SESSION_SIGNING_SECRET.length < 32 ||
            env.LOGIN_HMAC_SECRET === env.SESSION_SIGNING_SECRET ||
            !env.ALLOWED_ORIGIN || !/^[a-z0-9-]+\/katakana-trainer-data$/iu.test(env.GITHUB_DATA_REPO) ||
            !/^[\w.-]+$/u.test(branch))
          throw new Fault(503, 'unconfigured', '云同步服务尚未配置。');
        const git = new GitHub(env.GITHUB_DATA_REPO, branch, env.GITHUB_TOKEN, send);
        if (request.method === 'GET' && path === '/health') {
          await limit(env.READ_LIMITER, 'health:' + (request.headers.get('CF-Connecting-IP') ?? 'unknown'));
          await limit(env.AUTH_TOTAL_LIMITER, 'diagnostics');
          await git.verifyPrivate();
          return reply({ ok: true, protocol: modern ? 2 : 1, registrationOpen: env.PUBLIC_REGISTRATION === 'true',
            inviteRequired: env.REQUIRE_INVITE === 'true' || !!env.INVITE_CODE });
        }
        if (request.method === 'POST' && (path === '/login' || path === '/register')) {
          return reply(await connect(request, env, git, path), path === '/register' ? 201 : 200);
        }
        const claims = await authenticate(request, env.SESSION_SIGNING_SECRET);
        if (request.method === 'POST' && (path === '/rotate' || path === '/delete'))
          return reply(await editAccount(request, env, git, claims, path));
        if (request.method === 'POST' && path === '/sync') return replyHead(await updateState(request, env, git, claims, modern));

        await limit(env.READ_LIMITER, claims.sub);
        await git.verifyPrivate();
        const parent = await git.version();
        const profile = await getProfile(git, claims, parent);
        if (request.method === 'POST' && path === '/refresh') return reply(await issueSession(profile, env.SESSION_SIGNING_SECRET));
        if (request.method === 'GET' && path === '/sync') return replyHead(await head(git, claims.sub, parent));
        if (request.method === 'GET' && path === '/batch') {
          const id = url.searchParams.get('id') ?? '';
          const month = url.searchParams.get('month') ?? '';
          if (!DIGEST.test(id) || !MONTH.test(month)) throw invalid();
          const data = await git.get<Observation[]>(batchPath(claims.sub, month, id), parent);
          if (data === null || (!modern && data.some(extendedEvent)))
            throw new Fault(404, 'missing_batch', '云端记录批次不存在。');
          return reply(data);
        }
        return reply({ code: 'not_found', message: '服务路径不存在。' }, 404);
      } catch (error) {
        const fault = error instanceof Fault ? error : new Fault(503, 'service', '云同步暂时不可用。');
        if (fault.retryAfter) headers.set('Retry-After', fault.retryAfter);
        return reply({ code: fault.code, message: fault.message }, fault.status);
      }
    },
  };
}
export default worker();
