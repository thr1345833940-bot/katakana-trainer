import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';

const endpoint = new URL(process.env.KATAKANA_SYNC_URL ?? 'https://katakana-trainer-sync.katakana-trainer.workers.dev');
const origin = process.env.KATAKANA_SITE_ORIGIN ?? 'https://thr1345833940-bot.github.io';
if (endpoint.protocol !== 'https:') throw new Error('Use the Worker HTTPS address for real service verification.');

async function request(path, { data, session, requestOrigin = origin, method } = {}) {
  const response = await fetch(new URL('/v1/' + path, endpoint), {
    method: method ?? (data === undefined ? 'GET' : 'POST'),
    headers: {
      Origin: requestOrigin, ...(method === 'OPTIONS' ? { 'Access-Control-Request-Method': 'POST' } : {}),
      ...(session ? { Authorization: 'Bearer ' + session.token } : {}),
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: AbortSignal.timeout(45_000), redirect: 'error',
  });
  const body = response.status === 204 ? undefined : await response.json();
  return { status: response.status, body, headers: response.headers };
}

function expectStatus(result, expected, check) {
  assert.equal(result.status, expected, check + ' (' + (result.body?.code ?? 'HTTP') + ')');
  return result.body;
}

function event() {
  return {
    id: randomUUID(), runId: randomUUID(), at: Date.now(), day: new Date().toISOString().slice(0, 10),
    type: 'answer', mode: 'kana', item: 'ヌ', kind: 'kana', source: 'kana', device: '手机', hit: false,
    input: '触屏', familiar: true, confusions: [['ヌ', 'ス']], ms: 345,
  };
}

const privateCode = () => '検証-Cafe\u0301-' + randomBytes(18).toString('hex');
const alice = { code: privateCode(), session: undefined };
const bob = { code: privateCode(), session: undefined };
const invite = process.env.KATAKANA_TEST_INVITE;
const asRegistration = account => ({ code: account.code, confirmation: account.code.normalize('NFC'), ...(invite ? { invite } : {}) });
const call = (path, session, data) => request(path, { data, session });

const health = await request('health');
expectStatus(health, 200, 'Worker and private repository availability');
assert.equal(health.headers.get('Access-Control-Allow-Origin'), origin);
assert.equal(health.body.protocol, 1);
assert.equal(health.body.registrationOpen, true, 'Temporary test registration must be enabled');
const preflight = await request('sync', { method: 'OPTIONS' });
assert.equal(preflight.status, 204);
assert.match(preflight.headers.get('Access-Control-Allow-Headers') ?? '', /Authorization/iu);
expectStatus(await request('health', { requestOrigin: 'https://foreign.invalid' }), 403, 'Reject foreign browser origin');

try {
  const registerAlice = () => request('register', { data: asRegistration(alice) });
  const registrations = await Promise.allSettled([registerAlice(), registerAlice()]);
  for (const result of registrations) {
    if (result.status === 'fulfilled' && result.value.status === 201) alice.session = result.value.body;
  }
  const actual = registrations.map(item => item.status === 'fulfilled' ? item.value.status : 0).sort();
  assert.deepEqual(actual, [201, 409], 'Exactly one concurrent registration with the same NFC code');
  bob.session = expectStatus(await request('register', { data: asRegistration(bob) }), 201, 'Second isolated account');
  assert.notEqual(alice.session.accountId, bob.session.accountId);
  assert.deepEqual(Object.keys(alice.session).sort(), ['accountId', 'expiresAt', 'token']);
  expectStatus(await request('login', { data: { code: privateCode() } }), 401, 'Reject unknown code');
  const second = expectStatus(await request('login', { data: { code: alice.code.normalize('NFC') } }), 200, 'Independent login');
  assert.equal(second.accountId, alice.session.accountId);
  console.log('Registration, duplicate prevention, NFC login and session issuance verified.');

  const events = [event(), event()];
  const personal = {
    preferences: { theme: 'dark', lastMode: 'flash', configs: {} }, deletedLibraries: [], deletedWords: {},
    libraries: [{
      id: randomUUID(), name: '云同步验收 · 日本語', updatedAt: Date.now(), words: ['キャッシュ', 'サーバー'],
      details: { キャッシュ: { meanings: ['高速缓存'], origins: [{ language: 'en', word: 'cache', ipa: '/kæʃ/' }] } },
    }],
  };
  const original = expectStatus(await call('sync', alice.session, { revision: 0, personal, events: [events[0]] }), 200, 'First device persists data');
  assert.deepEqual(original.personal, personal);
  assert.equal(original.batches.length, 1);
  const batch = id => 'batch?' + new URLSearchParams({ month: id.month, id: id.id });
  assert.deepEqual(expectStatus(await call(batch(original.batches[0]), second), 200, 'Second device reads archive'), [events[0]]);
  expectStatus(await call(batch(original.batches[0]), bob.session), 404, 'Account cannot read another batch');
  const separate = expectStatus(await call('sync', bob.session), 200, 'Other account state');
  assert.equal(separate.personal.libraries.length, 0);
  expectStatus(await call('sync', second, { revision: 0, events: [events[1]] }), 409, 'Stale state revision');
  const retry = expectStatus(await call('sync', second, { revision: 1, events: [events[1]] }), 200, 'Commit after state refresh');
  const replay = expectStatus(await call('sync', second, { revision: 2, events: [events[1]] }), 200, 'Retry an acknowledged upload');
  assert.equal(replay.revision, retry.revision);
  assert.equal(replay.batches.length, 2);
  const downloaded = await Promise.all(replay.batches.map(async id =>
    expectStatus(await call(batch(id), alice.session), 200, 'Reload each archive')));
  assert.equal(new Set(downloaded.flat().map(item => item.id)).size, 2);
  expectStatus(await call('sync', alice.session, { revision: 2, personal, rawArticle: 'fixture' }), 400, 'Reject unexpected article field');
  console.log('Isolated private writes, Chinese and Japanese metadata, conflict retry and event replay verified.');

  const oldCode = alice.code;
  const oldSession = alice.session;
  const next = privateCode();
  alice.session = expectStatus(await call('rotate', oldSession, { code: oldCode, newCode: next, confirmation: next }), 200, 'Rotate login code');
  alice.code = next;
  expectStatus(await call('sync', oldSession), 401, 'Old token disabled');
  expectStatus(await call('sync', second), 401, 'Second session disabled');
  expectStatus(await request('login', { data: { code: oldCode } }), 401, 'Old login code disabled');
  const after = expectStatus(await call('sync', alice.session), 200, 'Read with changed login code');
  assert.deepEqual(after.personal, personal);
  assert.equal(after.batches.length, 2);
  console.log('Credential rotation preserves data and invalidates prior sessions.');
} finally {
  const accounts = [alice, bob].filter(account => account.session);
  const remaining = [];
  for (const account of accounts) {
    let deleted = false;
    for (let attempt = 0; attempt < 2 && !deleted; attempt += 1) {
      try {
        const result = await call('delete', account.session, { code: account.code });
        deleted = result.status === 200 && result.body?.deleted === true &&
          (await call('sync', account.session)).status === 401;
        if (!deleted) console.log('Synthetic deletion or verification returned HTTP', result.status);
      } catch { console.log('Synthetic deletion request did not receive a response.'); }
    }
    if (!deleted) remaining.push(account.session.accountId);
  }
  console.log('Synthetic accounts removed from active storage:', accounts.length - remaining.length, '/', accounts.length);
  if (remaining.length) {
    console.error('Inspect the remaining synthetic account IDs:', remaining.join(', '));
    process.exitCode = 1;
  }
}
