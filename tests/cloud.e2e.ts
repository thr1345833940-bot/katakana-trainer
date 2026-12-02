import { readFile } from 'node:fs/promises';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { syncFixture, testEndpoint, testOrigin } from './helpers/sync-fixture';

const startUrl = testOrigin + '/katakana-trainer/';
const code = '試験-秋の公園-2026';
const rawMarker = '本文識別子-DO-NOT-SYNC-42';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const account = (page: Page) => page.getByRole('region', { name: '账户与同步' });

async function connectFixture(context: BrowserContext, fixture: ReturnType<typeof syncFixture>, bodies: string[],
  transport?: { loseNextWrite: boolean }) {
  await context.route(testEndpoint + '/**', async route => {
    const original = route.request();
    const body = original.postData();
    if (body) bodies.push(body);
    const request = new Request(original.url(), {
      method: original.method(), headers: await original.allHeaders(), body: body ?? undefined,
    });
    const response = await fixture.edge.fetch(request, fixture.env);
    if (transport?.loseNextWrite && response.ok && original.method() === 'POST' &&
        new URL(original.url()).pathname === '/v2/sync') {
      transport.loseNextWrite = false;
      await route.abort('failed');
      return;
    }
    await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
      body: response.status === 204 ? undefined : await response.text() });
  });
}

async function showSettings(page: Page) {
  await button(page, '设置').click();
  await expect(account(page)).toBeVisible();
}

async function register(page: Page, expected = '已同步') {
  await showSettings(page);
  await button(page, '创建匿名账户').click();
  await page.getByLabel('设定登录码', { exact: true }).fill(code);
  await page.getByLabel('确认登录码', { exact: true }).fill(code);
  await button(page, '确认创建').click();
  await expect(account(page).getByRole('status')).toHaveText(expected);
}

async function login(page: Page, value = code) {
  await showSettings(page);
  await button(page, '登录已有账户').click();
  await page.getByLabel('登录码', { exact: true }).fill(value);
  await button(page, '确认登录').click();
}

async function sync(page: Page) {
  await showSettings(page);
  await button(page, '立即同步').click();
  await expect(account(page).getByRole('status')).toHaveText('已同步');
}

async function library(page: Page, name: string) {
  await button(page, '词库').click();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function finishFlash(page: Page) {
  await button(page, '训练台').click();
  await button(page, '开始训练').click();
  await button(page, '下一个').click();
  await button(page, '结束').click();
  await expect(page.getByRole('heading', { name: '本次训练完成' })).toBeVisible();
}

test('two devices recover a guest library and merge offline training and a stale word edit', async ({ page, context, browser }) => {
  const fixture = syncFixture();
  const payloads: string[] = [];
  await connectFixture(context, fixture, payloads);
  const second = await browser.newContext();
  await connectFixture(second, fixture, payloads);
  try {
    await page.goto(startUrl);
    await button(page, '词库').click();
    await button(page, '导入词汇').click();
    await page.getByLabel('导入词库文件').setInputFiles({
      name: '基本技術.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
        format: 'katakana-trainer-wordlist', version: 1, name: '基本技術',
        words: [
          { word: 'ｷｬｯｼｭ', meanings: ['缓存'], origins: [{ language: 'en', word: 'cache', ipa: '/kæʃ/' }] },
          { word: 'サーバー', meanings: ['服务器'], origins: [] },
        ],
      })),
    });
    await button(page, '保存词库').click();
    await register(page);
    expect(await page.evaluate(value => Object.values(localStorage).includes(value), code)).toBe(false);
    await page.getByText(/^发布记录 v/u).click();
    await expect(page.getByRole('heading', { name: /片假名训练台/u })).toBeVisible();

    const other = await second.newPage();
    await other.goto(startUrl);
    await login(other);
    await expect(account(other).getByRole('status')).toHaveText('已同步');
    await library(other, '基本技術');
    const downloadPromise = other.waitForEvent('download');
    await button(other, '导出 JSON').click();
    const download = await downloadPromise;
    const data = JSON.parse(await readFile((await download.path())!, 'utf8'));
    expect(data.words[0]).toEqual({
      word: 'キャッシュ', meanings: ['缓存'], origins: [{ language: 'en', word: 'cache', ipa: '/kæʃ/' }],
    });

    await showSettings(other);
    await other.getByRole('checkbox', { name: /自动同步/u }).uncheck();
    await showSettings(page);
    await page.getByRole('checkbox', { name: /自动同步/u }).uncheck();
    await context.setOffline(true);
    await expect(account(page).getByRole('status')).toHaveText('离线');
    await library(page, '基本技術');
    await button(page, '移除 サーバー').click();
    await expect(button(page, '移除 サーバー')).toHaveCount(0);
    await finishFlash(page);
    await library(other, '基本技術');
    await other.getByLabel('添加片假名词').fill('モジュール');
    await button(other, '添加').click();
    await finishFlash(other);

    await context.setOffline(false);
    await sync(page);
    await sync(other);
    await library(other, '基本技術');
    await expect(button(other, '移除 サーバー')).toHaveCount(0);
    await expect(button(other, '移除 モジュール')).toBeVisible();
    const writes = fixture.git.writes;
    await sync(other);
    expect(fixture.git.writes).toBe(writes);
    const batches = [...fixture.git.files()].filter(([path]) => path.includes('/training/'));
    const events = batches.flatMap(([, contents]) => JSON.parse(contents));
    expect(new Set(events.map(event => event.runId)).size).toBe(2);
    expect(new Set(events.map(event => event.id)).size).toBe(events.length);

    await other.reload();
    await showSettings(other);
    await expect(account(other)).toContainText('匿名账户已登录');
    await button(other, '退出登录').click();
    await button(other, '退出并保留').click();
    await expect(account(other)).toContainText('创建匿名账户');
    await button(other, '词库').click();
    await expect(other.getByRole('button', { name: /基本技術/u })).toHaveCount(0);
  } finally {
    await second.close();
  }
});

test('only accepted extracted words sync and choosing cloud preserves the separate guest workspace', async ({ page, context }) => {
  const fixture = syncFixture();
  const payloads: string[] = [];
  await connectFixture(context, fixture, payloads);
  await page.goto(startUrl);
  await register(page);
  await button(page, '词库').click();
  await button(page, '导入词汇').click();
  await page.getByRole('textbox', { name: '原始材料' }).fill(rawMarker + '。ログとｶﾒﾗを使用する。');
  await button(page, '提取并预览').click();
  await expect(page.getByLabel('预览词表')).toHaveValue('ログ\nカメラ');
  await button(page, '立即专项训练').click();
  await button(page, '结束').click();
  await sync(page);
  const cloudState = [...fixture.git.files()].find(([path]) => path.endsWith('/state.json'))?.[1] ?? '';
  expect(cloudState).toContain('ログ');
  expect(cloudState).toContain('カメラ');
  expect(cloudState).not.toContain(rawMarker);
  expect(payloads.join('')).not.toContain(rawMarker);
  expect(cloudState).not.toContain('tempWords');

  await button(page, '退出登录').click();
  await button(page, '退出并清除本机账户资料').click();
  await button(page, '词库').click();
  await button(page, '新建').click();
  await page.getByLabel('词库名称').fill('访客专用');
  await button(page, '创建').click();
  await login(page);
  await expect(page.getByRole('heading', { name: '使用哪些数据？' })).toBeVisible();
  await expect(button(page, '先导出本机备份')).toBeVisible();
  await button(page, '使用云端数据').click();
  await expect(account(page).getByRole('status')).toHaveText('已同步');
  await button(page, '词库').click();
  await expect(page.getByRole('button', { name: /训练导入/u })).toBeVisible();
  await expect(page.getByRole('button', { name: /访客专用/u })).toHaveCount(0);
  await showSettings(page);
  await button(page, '退出登录').click();
  await button(page, '退出并保留').click();
  await button(page, '词库').click();
  await expect(page.getByRole('button', { name: /访客专用/u })).toBeVisible();
});

test('syncs independent auto speech settings and preserves mark cancellation across stale devices', async ({ page, context, browser }) => {
  const checkpoint = (label: string) => console.log('[speech-sync] ' + label);
  const fixture = syncFixture();
  const bodies: string[] = [];
  await connectFixture(context, fixture, bodies);
  const second = await browser.newContext();
  await connectFixture(second, fixture, bodies);
  try {
    await page.goto(startUrl);
    await button(page, '词库').click();
    await button(page, '导入词汇').click();
    await page.getByRole('textbox', { name: '原始材料' }).fill('カタログ');
    await button(page, '提取并预览').click();
    await page.getByLabel('新词库名称').fill('同步测试词库');
    await button(page, '保存词库').click();
    await register(page);
    checkpoint('registered first device');

    await button(page, '训练台').click();
    await page.locator('.mode-flash').click();
    await page.getByRole('checkbox', { name: '超时后自动发音' }).check();
    await button(page, '返回').click();
    await page.locator('.mode-flow').click();
    await page.getByRole('checkbox', { name: '双击查看词义时自动发音' }).check();
    await button(page, '返回').click();

    await page.locator('.mode-flash').click();
    await button(page, '5 秒').click();
    await button(page, '100%').click();
    await page.getByRole('checkbox', { name: /同步测试词库/u }).check();
    await button(page, '开始训练').click();
    await expect(page.locator('.reading-stage .prompt')).toHaveText('カタログ');
    await button(page, '暂停').click();
    await button(page, '标记难词').click();
    await expect(button(page, '标记难词')).toHaveAttribute('aria-pressed', 'true');
    await button(page, '返回训练台').click();
    await sync(page);
    checkpoint('synced speech preferences and marked word');

    const other = await second.newPage();
    await other.goto(startUrl);
    await login(other);
    await expect(account(other).getByRole('status')).toHaveText('已同步');
    checkpoint('logged in second device');
    await button(other, '训练台').click();
    await other.locator('.mode-flash').click();
    await expect(other.getByRole('checkbox', { name: '超时后自动发音' })).toBeChecked();
    await button(other, '返回').click();
    checkpoint('verified both preferences on second device');
    await other.locator('.mode-flow').click();
    await expect(other.getByRole('checkbox', { name: '双击查看词义时自动发音' })).toBeChecked();
    await button(other, '返回').click();

    await context.setOffline(true);
    await other.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '词库', exact: true }).click();
    checkpoint('opened library list on second device');
    await expect(other.getByRole('heading', { name: '词库', exact: true })).toBeVisible();
    await other.getByRole('button', { name: /已标记词汇/u }).click();
    checkpoint('opened marked list on second device');
    await expect(other.getByRole('heading', { name: '已标记词汇', exact: true })).toBeVisible();
    await expect(other.locator('.smart-word').filter({ hasText: 'カタログ' })).toBeVisible();
    await other.getByRole('button', { name: '取消标记 カタログ' }).click();
    checkpoint('cancelled mark on second device');
    await sync(other);
    checkpoint('synced cancellation on second device');

    await context.setOffline(false);
    await sync(page);
    checkpoint('synced stale first device');
    await button(page, '词库').click();
    await page.getByRole('button', { name: /已标记词汇/u }).click();
    await expect(page.getByText('当前范围内没有符合条件的词。', { exact: true })).toBeVisible();
    const markEvents = bodies.flatMap(body => {
      const value = JSON.parse(body) as { events?: { type: string; item: string; markRevision?: number; marked?: boolean }[] };
      return value.events ?? [];
    }).filter(event => event.type === 'mark' && event.item === 'カタログ');
    expect(markEvents.some(event => event.marked === true && event.markRevision === 1)).toBe(true);
    expect(markEvents.some(event => event.marked === false && event.markRevision === 2)).toBe(true);
    checkpoint('validated mark revisions');
  } finally {
    await second.close();
  }
});

test('migrates version-one browser data and retains deletion after a lost upload acknowledgement', async ({ page, context }) => {
  const fixture = syncFixture();
  const payloads: string[] = [];
  await connectFixture(context, fixture, payloads, { loseNextWrite: true });
  await page.goto(testOrigin + '/sibling/');
  await page.evaluate(async (marker) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('katakana-trainer:/katakana-trainer/', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const fields = db.createObjectStore('fields');
        fields.put({ theme: 'dark', lastMode: 'flash', configs: {} }, 'preferences');
        const libraries = db.createObjectStore('libraries', { keyPath: 'id' });
        libraries.put({ id: 'old-library', name: '旧版资料', words: ['カメラ'], updatedAt: 1, sourceText: marker });
        const events = db.createObjectStore('events', { keyPath: 'id' });
        events.put({ id: 'old-event', runId: 'old-run', day: '2026-11-30', mode: 'flash', device: '手机',
          type: 'time', ms: 4000, at: 1796000000000, sourceText: marker });
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
  }, rawMarker);
  await page.goto(startUrl);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await register(page, '同步失败');
  const state = () => JSON.parse([...fixture.git.files()].find(([name]) => name.endsWith('/state.json'))![1]);
  expect(state().personal.libraries[0].id).toBe('old-library');
  expect(state().batches).toHaveLength(1);
  expect(payloads.join('')).not.toContain(rawMarker);
  await page.getByRole('checkbox', { name: /自动同步/u }).uncheck();
  await library(page, '旧版资料');
  await button(page, '删除词库').click();
  await button(page, '确定删除').click();
  await expect(page.getByRole('button', { name: /旧版资料/u })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '词库', exact: true })).toBeVisible();
  await page.reload();
  await sync(page);
  expect(state().personal.libraries).toEqual([]);
  expect(state().personal.deletedLibraries).toEqual(['old-library']);
});
