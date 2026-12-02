import { describe, expect, it } from 'vitest';
import { codeProblem, validHead, validPersonal } from '../src/cloud-schema';
import { defaultConfig, type Library, type Observation } from '../src/model';
import { emptyPersonal, eventUnion, mergePersonal, type PersonalState } from '../src/sync-model';
import { GitHub, file } from '../worker/github';
import { MemoryGit, syncFixture, testRepo } from './helpers/sync-fixture';

const library: Library = {
  id: 'fixture-lib', name: '専門用語', updatedAt: 20, words: ['キャッシュ', 'サーバー'],
  details: { キャッシュ: { meanings: ['缓存'], origins: [{ language: 'en', word: 'cache', ipa: '/kæʃ/' }] } },
};
const event: Observation = {
  id: 'event-1', runId: 'run-1', at: 1796169600000, day: '2026-12-02', type: 'answer',
  mode: 'kana', item: 'シ', kind: 'kana', source: 'kana', device: '手机', hit: false,
  input: '触屏', familiar: true, confusions: [['シ', 'ツ']], ms: 345,
};
const stateWith = (libraries: Library[]): PersonalState => ({ ...emptyPersonal(), libraries });

describe('personal three-way merge', () => {
  it('merges independent settings and word fields without using device clocks to settle conflicts', () => {
    const base = stateWith([library]);
    base.preferences = { ...base.preferences, configs: { flash: defaultConfig('flash') } };
    const ours = structuredClone(base);
    ours.preferences.theme = 'dark';
    ours.preferences.configs.flash!.direction = 'vertical';
    ours.libraries[0].details!.キャッシュ.meanings = ['高速缓存'];
    ours.libraries[0].name = '设备甲';
    ours.libraries[0].updatedAt = 99_999;
    const published = structuredClone(base);
    published.preferences.configs.flash!.ratio = 25;
    published.libraries[0].details!.キャッシュ.origins[0].ipa = '/kæːʃ/';
    published.libraries[0].name = '设备乙';
    published.libraries[0].words.push('プログラム');
    const { personal, conflicts } = mergePersonal(base, ours, published);
    expect(conflicts).toBe(true);
    expect(personal.preferences).toMatchObject({ theme: 'dark', configs: { flash: { ratio: 25, direction: 'vertical' } } });
    expect(personal.libraries[0]).toMatchObject({ name: '设备乙', words: ['キャッシュ', 'サーバー', 'プログラム'],
      details: { キャッシュ: { meanings: ['高速缓存'], origins: [{ ipa: '/kæːʃ/' }] } } });
    expect(validPersonal(personal)).toBe(true);
  });

  it('holds deleted words and libraries against a stale device and allows observed word re-adds', () => {
    const base = stateWith([library]);
    const removed = { ...library, words: ['キャッシュ'] };
    const remote = mergePersonal(base, stateWith([removed]), base).personal;
    expect(remote.deletedWords).toEqual({ 'fixture-lib': ['サーバー'] });
    const stale = { ...library, name: '本机编辑', words: [...library.words, 'メモリー'] };
    const result = mergePersonal(base, stateWith([stale]), remote).personal;
    expect(result.libraries[0].words).toEqual(['キャッシュ', 'メモリー']);
    expect(mergePersonal(remote, stateWith([library]), remote).personal.libraries[0].words).toEqual(library.words);
    const deleted = mergePersonal(base, stateWith([]), base).personal;
    expect(mergePersonal(base, stateWith([stale]), deleted).personal).toMatchObject({
      libraries: [], deletedLibraries: ['fixture-lib'],
    });
  });

  it('preserves a local edit arriving during transport and deduplicates event IDs', () => {
    const base = stateWith([library]);
    const local = stateWith([{ ...library, name: '传输期间编辑' }]);
    const remote = stateWith([{ ...library, name: '已提交', words: [...library.words, 'メモリー'] }]);
    expect(mergePersonal(base, local, remote, true).personal.libraries[0]).toMatchObject({
      name: '传输期间编辑', words: [...library.words, 'メモリー'],
    });
    expect(eventUnion([event], [event, { ...event, id: 'second' }])).toHaveLength(2);
  });

  it('holds an explicit local deletion even when the initial upload response was lost', () => {
    const prior = emptyPersonal();
    const remote = stateWith([library]);
    const removed = { ...emptyPersonal(), deletedLibraries: [library.id] };
    expect(mergePersonal(prior, removed, remote).personal).toEqual(removed);
    const local = { ...stateWith([{ ...library, words: ['キャッシュ'] }]), deletedWords: { [library.id]: ['サーバー'] } };
    expect(mergePersonal(prior, local, remote).personal).toEqual(local);
  });
});

describe('worker with the Git REST contract fixture', () => {
  const code = '夕方-Café-東京2026';
  const normalized = code.normalize('NFC');
  const nextCode = '青い-ホテル-夕暮れ';
  const alternate = '独立-開発-ノート';

  it('retries the same Git object write after a transient response', async () => {
    const storage = new MemoryGit();
    const writes: (BodyInit | null | undefined)[] = [];
    const github = new GitHub(testRepo, 'main', 'fixture-token', async (input, init) => {
      if (String(input).endsWith('/git/trees') && init?.method === 'POST') {
        writes.push(init.body);
        if (writes.length === 1) return new Response(null, { status: 502 });
      }
      return storage.fetch(input, init);
    });
    await github.update(async () => ({
      value: null, message: 'Verify retry', changes: [file('verification.json', { text: '日本語' })],
    }));
    expect(writes).toHaveLength(2);
    expect(writes[0]).toBe(writes[1]);
    expect(storage.writes).toBe(1);
  });

  it('rejects GitHub redirects without forwarding authorization', async () => {
    const requests: (RequestRedirect | undefined)[] = [];
    const github = new GitHub(testRepo, 'main', 'fixture-token', async (_input, init) => {
      requests.push(init?.redirect);
      return new Response(null, { status: 302, headers: { Location: 'https://example.invalid' } });
    });
    await expect(github.verifyPrivate()).rejects.toMatchObject({ status: 503, code: 'upstream' });
    expect(requests).toEqual(['manual']);
  });

  it('enforces normalization, rejects common codes and makes concurrent registration unique', async () => {
    const { call, git } = syncFixture();
    expect(codeProblem('password123')).toBeTruthy();
    expect(codeProblem('１２３４５６７８')).toBeTruthy();
    expect(codeProblem('Ａbc獨特-番号')).toBe('');
    expect(codeProblem('abc\t商店カメラ')).toBeTruthy();
    const register = () => call('register', { code, confirmation: normalized });
    const responses = await Promise.all([register(), register()]);
    expect(responses.map(item => item.status).sort()).toEqual([201, 409]);
    const issued = responses.find(res => res.status === 201)!.body;
    expect(issued).not.toHaveProperty('loginHash');
    expect([...git.files().values()].join('')).not.toContain(normalized);
    const login = await call('login', { code: normalized });
    expect(login.body.accountId).toBe(issued.accountId);
    expect(login.body.token).not.toBe(issued.token);
    expect((await call('login', { code: alternate })).status).toBe(401);
  });

  it('isolates accounts, verifies revisions, deduplicates batches and rejects raw fields', async () => {
    const { call, git } = syncFixture();
    const a = (await call('register', { code, confirmation: code })).body;
    const b = (await call('register', { code: alternate, confirmation: alternate })).body;
    const personal = stateWith([library]);
    const first = await call('sync', { revision: 0, personal, events: [event] }, a.token);
    expect(first.status).toBe(200);
    expect(validHead(first.body)).toBe(true);
    const batch = 'batch?' + new URLSearchParams({ month: first.body.batches[0].month, id: first.body.batches[0].id });
    expect((await call(batch, undefined, a.token)).body).toEqual([event]);
    expect((await call(batch, undefined, b.token)).status).toBe(404);
    expect((await call('sync', undefined, b.token)).body.personal.libraries).toEqual([]);
    expect((await call('sync', { revision: 0, personal }, a.token)).status).toBe(409);
    const writes = git.writes;
    const replay = await call('sync', { revision: 1, events: [event] }, a.token);
    expect(replay.body).toEqual(first.body);
    expect(git.writes).toBe(writes);
    expect((await call('sync', { revision: 1, personal, article: 'raw' }, a.token)).status).toBe(400);
    expect((await call('sync', { revision: 1, events: [{ ...event, raw: 'source' }] }, a.token)).status).toBe(400);
  });

  it('keeps v2-only settings and event fields safe for legacy clients', async () => {
    const { call, callV2 } = syncFixture();
    expect((await call('health')).body.protocol).toBe(1);
    expect((await callV2('health')).body.protocol).toBe(2);
    const code = '协议兼容-闪读-新设置';
    const session = (await callV2('register', { code, confirmation: code })).body;
    const personal = structuredClone(emptyPersonal());
    personal.preferences = {
      ...personal.preferences,
      flashAutoSpeech: true,
      flowAutoSpeech: true,
      configs: { flash: { ...defaultConfig('flash'), smartSources: ['marked'] } },
    };
    const base = { runId: 'v2-run', at: event.at, day: event.day, mode: 'flash' as const, device: '手机' as const };
    const marks: Observation[] = [
      { ...base, id: 'v2-mark-1', type: 'mark', item: 'カメラ', kind: 'real', source: 'public', markRevision: 1, marked: true },
      { ...base, id: 'v2-mark-2', type: 'mark', item: 'カメラ', kind: 'real', source: 'custom', markRevision: 2, marked: false },
      { ...base, id: 'v2-timeout', type: 'flash', item: 'カメラ', kind: 'real', source: 'public', result: 'timeout', ms: 1000, targetMs: 1500 },
      { ...base, id: 'v2-time', type: 'time', ms: 4000, targetMs: 1500, sessionMode: 'flash' },
    ];
    const first = await callV2('sync', { revision: 0, personal, events: marks }, session.token);
    expect(first.status).toBe(200);
    expect(first.body.personal.preferences).toMatchObject({ flashAutoSpeech: true, flowAutoSpeech: true,
      configs: { flash: { smartSources: ['marked'] } } });
    expect(first.body.batches[0].format).toBe(2);
    const descriptor = first.body.batches[0];
    const archivePath = 'batch?' + new URLSearchParams({ month: descriptor.month, id: descriptor.id });
    expect((await callV2(archivePath, undefined, session.token)).body).toEqual(marks);
    expect((await call('sync', undefined, session.token)).body).toMatchObject({
      personal: { preferences: { theme: 'system', lastMode: 'flash', configs: { flash: {} } } }, batches: [],
    });
    expect((await call(archivePath, undefined, session.token)).status).toBe(404);

    const oldConfig = defaultConfig('flash');
    const { smartSources: _sources, untrainedScope: _scope, ...legacyConfig } = oldConfig;
    const legacyPersonal: PersonalState = {
      ...emptyPersonal(),
      preferences: { theme: 'light', lastMode: 'flash', configs: { flash: legacyConfig } },
    };
    const oldWrite = await call('sync', { revision: first.body.revision, personal: legacyPersonal }, session.token);
    expect(oldWrite.status).toBe(200);
    expect((await callV2('sync', undefined, session.token)).body.personal.preferences).toMatchObject({
      theme: 'light', flashAutoSpeech: true, flowAutoSpeech: true,
      configs: { flash: { smartSources: ['marked'] } },
    });
  });

  it('atomically rotates credentials, invalidates earlier sessions and deletes only the verified account', async () => {
    const { call, git } = syncFixture();
    const original = (await call('register', { code, confirmation: code })).body;
    const other = (await call('register', { code: alternate, confirmation: alternate })).body;
    await call('sync', { revision: 0, personal: stateWith([library]), events: [event] }, original.token);
    const occupied = await call('rotate', { code, newCode: alternate, confirmation: alternate }, original.token);
    expect(occupied.status).toBe(409);
    expect((await call('sync', undefined, original.token)).status).toBe(200);
    const changed = await call('rotate', { code, newCode: nextCode, confirmation: nextCode }, original.token);
    expect(changed.status).toBe(200);
    expect(changed.body.accountId).toBe(original.accountId);
    expect((await call('sync', undefined, original.token)).status).toBe(401);
    expect((await call('login', { code })).status).toBe(401);
    expect((await call('sync', undefined, changed.body.token)).body.personal.libraries).toEqual([library]);
    expect((await call('delete', { code: alternate }, changed.body.token)).status).toBe(401);
    expect((await call('delete', { code: nextCode }, changed.body.token)).body).toEqual({ deleted: true });
    expect([...git.files().keys()].some(path => path.includes(original.accountId))).toBe(false);
    expect((await call('delete', { code: nextCode }, changed.body.token)).body).toEqual({ deleted: true });
    expect((await call('sync', undefined, changed.body.token)).status).toBe(401);
    expect((await call('login', { code: nextCode })).status).toBe(401);
    expect((await call('sync', undefined, other.token)).status).toBe(200);
  });

  it('enforces origin, private storage, registration capacity and platform rate limits', async () => {
    const { call, env, git } = syncFixture();
    expect((await call('health', undefined, undefined, 'https://elsewhere.test')).status).toBe(403);
    git.visibility = false;
    expect((await call('health')).body.code).toBe('repository_visibility');
    git.visibility = true;
    env.MAX_ACCOUNTS = '1';
    env.INVITE_CODE = 'fixture-invite';
    expect((await call('register', { code, confirmation: code })).body.code).toBe('invite');
    const invite = env.INVITE_CODE;
    expect((await call('register', { code, confirmation: code, invite })).status).toBe(201);
    expect((await call('register', { code: alternate, confirmation: alternate, invite })).body.code).toBe('capacity');
    env.AUTH_LIMITER = { limit: async () => ({ success: false }) };
    const blocked = await call('login', { code });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Retry-After')).toBe('60');
  });
});
