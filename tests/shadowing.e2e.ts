import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';

const firstTitle = '鎖国と四つの口';
const firstAnswer = '鎖国といっても、日本が海外との交流を完全に断っていたわけではない。';
const secondAnswer = '長崎、対馬、薩摩、松前という四つの窓口を通じて、対外交流は続けられていた。';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const studyMode = (page: Page, name: string) => page.getByRole('group', { name: '材料模式' }).getByRole('button', { name, exact: true });

test('keeps the entry, playback position and draft across modes and hides dictation answers until requested', async ({ page }) => {
  await page.goto('./#shadowing');
  await expect(page.getByRole('heading', { name: '40 条材料' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(firstTitle) }).click();
  await expect(page.getByRole('heading', { name: firstTitle })).toBeVisible();
  await page.getByText('知识锚点', { exact: true }).click();
  await page.getByText('重点语法与表达', { exact: true }).click();
  await page.getByText('词汇及固定搭配', { exact: true }).click();
  await expect(page.getByText('四つの口（锁国时期的四个对外交流窗口）。', { exact: true })).toBeVisible();
  await expect(page.getByText('断绝交流', { exact: true })).toBeVisible();
  await button(page, '收藏').click();
  await page.getByLabel('熟练度').selectOption('familiar');

  await button(page, '播放设置').click();
  await button(page, firstAnswer).click();
  await expect(button(page, firstAnswer)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.locator('audio').evaluate(audio => (audio as HTMLAudioElement).currentTime)).toBeGreaterThan(.45);
  await expect(button(page, firstAnswer)).toHaveAttribute('data-current', 'true');

  await expect(page.getByText('虽说是锁国，但日本并没有完全断绝与海外的交流。', { exact: false })).toBeHidden();
  await button(page, '暂停').click();
  const position = Number(await page.getByLabel('播放位置').inputValue());
  expect(position).toBeGreaterThan(.2);
  await studyMode(page, '背诵').click();
  await expect(button(page, firstAnswer)).toHaveCount(0);
  await button(page, '检查原文').click();
  await expect(button(page, firstAnswer)).toBeVisible();

  await studyMode(page, '听写').click();
  await expect(page.getByRole('heading', { name: '材料 001' })).toBeVisible();
  await expect(page.getByText(firstAnswer, { exact: true })).toHaveCount(0);
  await expect(page.getByText('重点语法与表达', { exact: true })).toHaveCount(0);
  await expect(page.getByText('中文译文', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '听写题目', exact: true })).toHaveValue('0');
  expect(Number(await page.getByLabel('播放位置').inputValue())).toBeCloseTo(position, 1);
  await page.getByRole('textbox', { name: /听写答案/u }).fill(firstAnswer);

  await studyMode(page, '跟读').click();
  await studyMode(page, '听写').click();
  await expect(page.getByRole('textbox', { name: /听写答案/u })).toHaveValue(firstAnswer);
  await button(page, '查看答案').click();
  await expect(page.getByText('已查看答案', { exact: true })).toBeVisible();
  await button(page, '提交答案').click();
  await expect(page.getByText('和原文一致 · 提交前已查看答案')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: /^继续/u }).click();
  await expect(studyMode(page, '听写')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('熟练度')).toHaveValue('familiar');
  await expect(button(page, '已收藏')).toBeVisible();
  await expect(page.getByText('和原文一致 · 提交前已查看答案')).toBeVisible();
  await button(page, '重新听写').click();
  await expect(page.getByRole('textbox', { name: /听写答案/u })).toBeEmpty();
  await expect(page.getByText(firstAnswer, { exact: true })).toHaveCount(0);
});

test('plays the full text and individual sentences from the reading area', async ({ page }) => {
  await page.goto('./#shadowing');
  await page.getByRole('button', { name: new RegExp(firstTitle) }).click();
  await expect(studyMode(page, '跟读')).toHaveAttribute('aria-pressed', 'true');
  await expect(studyMode(page, '学习')).toHaveCount(0);
  await button(page, '播放设置').click();
  await expect(page.getByLabel('播放范围')).toHaveCount(0);
  await expect(button(page, '上一句')).toHaveCount(0);
  await expect(button(page, '下一句')).toHaveCount(0);
  const repeat = page.getByLabel('循环次数');
  await expect(repeat.locator('option')).toHaveText(['循环', ...Array.from({ length: 10 }, (_, i) => (i + 1) + '次')]);
  await expect(repeat).toHaveValue('1');

  const audio = page.locator('audio');
  await button(page, secondAnswer).click();
  await expect(button(page, secondAnswer)).toHaveAttribute('aria-pressed', 'true');
  await expect(audio).toHaveAttribute('src', /\/001\/s2\.mp3$/u);
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.1);
  await button(page, firstAnswer).click();
  await expect(audio).toHaveAttribute('src', /\/001\/s1\.mp3$/u);
  await button(page, '日语全文').click();
  await expect(button(page, firstAnswer)).toHaveAttribute('aria-pressed', 'false');
  await expect(audio).toHaveAttribute('src', /\/001\/all\.mp3$/u);
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.1);
});

test('searches detailed expressions and source information, saves a review set, and filters favorites', async ({ page }) => {
  await page.goto('./#shadowing');
  await expect(page.getByRole('heading', { name: '40 条材料' })).toBeVisible();
  const search = page.getByRole('searchbox', { name: '搜索学习材料' });
  await page.getByRole('checkbox', { name: '只搜语法与表达' }).check();
  await search.fill('～わけでは');
  await expect(page.getByRole('button', { name: /鎖国と四つの口/u })).toBeVisible();
  await expect(page.getByRole('button', { name: /日米和親条約/u })).toBeVisible();
  await search.fill('～わけではない');
  await expect(page.getByRole('button', { name: new RegExp(firstTitle) })).toBeVisible();
  await expect(page.getByRole('button', { name: /吾輩は猫である/u })).toHaveCount(0);
  await button(page, '保存为复习集合').click();
  await page.getByLabel('集合名称').fill('否定表达复习');
  await button(page, '保存').click();
  await expect(page.getByLabel('复习集合')).toContainText('否定表达复习');
  await page.getByRole('button', { name: new RegExp(firstTitle) }).click();
  await button(page, '收藏').click();
  await button(page, '材料库').click();
  await page.getByRole('checkbox', { name: '仅看收藏' }).check();
  await expect(page.getByRole('heading', { name: '1 条材料' })).toBeVisible();
  await page.getByLabel('复习集合').selectOption('');
  await page.getByRole('checkbox', { name: '仅看收藏' }).uncheck();
  await page.getByRole('checkbox', { name: '只搜语法与表达' }).uncheck();
  await search.fill('夏目漱石');
  await expect(page.getByRole('heading', { name: '1 条材料' })).toBeVisible();
  await page.getByRole('button', { name: /吾輩は猫である/u }).click();
  await page.getByText('补充说明与出处', { exact: true }).click();
  await expect(page.getByText('1905', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '打开原文来源' })).toHaveAttribute('href', /aozora\.gr\.jp/u);
});

test('imports an original batch locally and plays it offline without replacing its checked timing', async ({ page, context }) => {
  const folder = 'public/shadowing/batch-001/';
  const manifest = JSON.parse(await readFile(folder + 'manifest.json', 'utf8'));
  manifest.format = 'shadowing-test-fixture';
  for (const segment of manifest.segments) delete segment.timeline;
  const buffer = Buffer.from(zipSync({
    'batch-001/manifest.json': Buffer.from(JSON.stringify(manifest)),
    'batch-001/audio.mp3': await readFile(folder + 'audio.mp3'),
    'batch-001/ja.txt': await readFile(folder + 'ja.txt'),
    'batch-001/zh.txt': await readFile(folder + 'zh.txt'),
  }, { level: 0 }));
  await page.goto('./#shadowing');
  await expect(page.getByRole('heading', { name: '40 条材料' })).toBeVisible();
  await page.getByLabel('导入学习资源 ZIP').setInputFiles({ name: 'study.zip', mimeType: 'application/zip', buffer });
  await expect(page.getByText('已导入 10 条材料。')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '40 条材料' })).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('button', { name: new RegExp(firstTitle) }).click();
  await button(page, '播放设置').click();
  await button(page, firstAnswer).click();
  await expect.poll(() => page.locator('audio').evaluate(audio => (audio as HTMLAudioElement).currentTime)).toBeGreaterThan(.45);
});

const finishCurrentClip = (page: Page) => page.locator('audio').evaluate(audio => {
  const element = audio as HTMLAudioElement;
  element.currentTime = element.duration - .12;
});

test('uses an independent clip for the last paragraph and loops only that clip', async ({ page }) => {
  await page.goto('./#shadowing');
  await page.getByRole('combobox', { name: '批次' }).selectOption('batch-002');
  await page.getByRole('button', { name: /反対方向の電車/u }).click();
  const audio = page.locator('audio');
  await button(page, '播放设置').click();
  await page.getByLabel('列表连播').check();
  await expect(button(page, '下一条材料')).toBeDisabled();
  await page.getByLabel('循环次数').selectOption('unlimited');
  await button(page, '播放').click();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.3);
  await expect(audio).toHaveAttribute('src', /batch-002\/clips\/020\/all\.mp3/u);
  const duration = await audio.evaluate(element => (element as HTMLAudioElement).duration);
  expect(duration).toBeLessThan(30);
  await finishCurrentClip(page);
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeLessThan(2);
  await page.getByLabel('循环次数').selectOption('1');
  await finishCurrentClip(page);
  await expect(button(page, '播放')).toBeVisible();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeCloseTo(duration, 1);
});

test('pauses the repeat interval and advances a finite loop through the filtered queue', async ({ page }) => {
  await page.goto('./#shadowing');
  await page.getByRole('combobox', { name: '批次' }).selectOption('batch-001');
  await page.getByRole('button', { name: /鎖国と四つの口/u }).click();
  const audio = page.locator('audio');
  const repeat = page.getByLabel('循环次数');
  await repeat.selectOption('2');
  await button(page, '播放设置').click();
  const interval = page.getByLabel('循环间隔');
  await interval.selectOption('60');
  await page.getByLabel('列表连播').check();

  await button(page, '播放').click();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).readyState)).toBeGreaterThan(1);
  await finishCurrentClip(page);
  await expect(page.getByText(/距离下一遍 .*秒/u)).toBeVisible();
  await button(page, '暂停').click();
  const paused = page.getByText(/等待已暂停/u);
  const countdown = await paused.innerText();
  await expect.poll(async () => {
    const elapsed = await audio.evaluate(element => (element as HTMLAudioElement).currentTime);
    const duration = await audio.evaluate(element => (element as HTMLAudioElement).duration);
    return Math.abs(duration - elapsed);
  }).toBeLessThan(.05);
  await expect(paused).toHaveText(countdown);
  await expect(page.getByLabel('训练集合位置')).toHaveText('1 / 10');

  await interval.selectOption('0');
  await button(page, '播放').click();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeLessThan(2);
  await finishCurrentClip(page);
  await expect(page.getByLabel('训练集合位置')).toHaveText('2 / 10');
  await expect(audio).toHaveAttribute('src', /batch-001\/clips\/002\/all\.mp3/u);
  await expect(button(page, '暂停')).toBeVisible();
  await expect(repeat).toHaveValue('2');

  // A selected sentence can repeat, but completing it must stay in this entry.
  await repeat.selectOption('1');
  await page.locator('.study-sentence').first().click();
  await expect(audio).toHaveAttribute('src', /batch-001\/clips\/002\/s1\.mp3/u);
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).readyState)).toBeGreaterThan(1);
  await finishCurrentClip(page);
  await expect(button(page, '播放')).toBeVisible();
  await expect(page.getByLabel('训练集合位置')).toHaveText('2 / 10');
});

test('keeps the dock in view and uses the same player for background and system actions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.addInitScript(() => {
    if (!navigator.mediaSession) return;
    const session = navigator.mediaSession;
    const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
    const original = session.setActionHandler.bind(session);
    session.setActionHandler = (action, handler) => {
      if (handler) handlers.set(action, handler);
      else handlers.delete(action);
      original(action, handler);
    };
    document.addEventListener('study-test-media-action', event => {
      const action = (event as CustomEvent<MediaSessionAction>).detail;
      handlers.get(action)?.({ action });
    });
  });
  await page.goto('./#shadowing');
  await page.getByRole('button', { name: /鎖国と四つの口/u }).click();
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeHidden();
  const dock = page.getByRole('region', { name: '音频播放' });
  await button(page, '播放设置').click();
  await expect(button(page, '播放')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const initial = await dock.boundingBox();
  await page.locator('.study-scroll').evaluate(panel => {
    (panel as HTMLElement).style.scrollBehavior = 'auto';
    panel.scrollTop = panel.scrollHeight;
  });
  expect((await dock.boundingBox())?.y).toBe(initial?.y);
  await studyMode(page, '听写').click();
  await button(page, '播放').click();
  const audio = page.locator('audio');
  const handle = await audio.elementHandle();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(.3);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const hiddenPosition = await audio.evaluate(element => (element as HTMLAudioElement).currentTime);
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(hiddenPosition + .15);
  await expect(button(page, '暂停')).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe('听写材料 001');
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('study-test-media-action', { detail: 'nexttrack' })));
  await expect(page.getByRole('heading', { name: '材料 002' })).toBeVisible();
  expect(await audio.evaluate((current, original) => current === original, handle)).toBe(true);
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).paused)).toBe(false);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('study-test-media-action', { detail: 'pause' })));
  await expect(button(page, '播放')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('study-test-media-action', { detail: 'play' })));
  await expect(button(page, '暂停')).toBeVisible();
  await button(page, '材料库').click();
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).paused)).toBe(true);
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata)).toBeNull();
});


test('finds both information security batches and plays a FIDO2 sentence', async ({ page }) => {
  await page.goto('./#shadowing');
  const search = page.getByRole('searchbox', { name: '搜索学习材料' });
  await search.fill('Annualized Loss Expectancy');
  await expect(page.getByRole('button', { name: /年間予想損失額/u })).toBeVisible();
  await search.fill('FIDO2');
  await page.getByRole('button', { name: /FIDO2と公開鍵認証/u }).click();
  await page.getByText('词汇及固定搭配', { exact: true }).click();
  await expect(page.getByText(/Fast IDentity Online/u)).toBeVisible();
  const sentence = '認証情報がサイトにひも付けられているため、フィッシング攻撃にも強い。';
  await button(page, sentence).click();
  const audio = page.locator('audio');
  await expect(audio).toHaveAttribute('src', /batch-004\/clips\/031\/s3\.mp3$/u);
  await expect.poll(() => audio.evaluate(el => (el as HTMLAudioElement).currentTime)).toBeGreaterThan(.15);
  await studyMode(page, '听写').click();
  await expect(page.getByRole('heading', { name: '材料 031' })).toBeVisible();
  await expect(page.getByText(sentence, { exact: true })).toHaveCount(0);
});

for (const [title, reading] of [['情報セキュリティの三要素', 'きみつせい'], ['EDRと端末対応', 'きょうい']]) {
  test('toggles security corpus furigana and hides it until dictation reveal: ' + title, async ({ page }) => {
    await page.goto('./#shadowing');
    await page.getByRole('searchbox', { name: '搜索学习材料' }).fill(title);
    await page.getByRole('button', { name: new RegExp(title) }).click();
    const toggle = button(page, '汉字注音');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('rt').filter({ hasText: reading }).first()).toBeVisible();
    await toggle.click();
    await expect(page.locator('rt')).toHaveCount(0);
    await toggle.click();
    await studyMode(page, '听写').click();
    await expect(toggle).toHaveCount(0);
    await expect(page.locator('rt')).toHaveCount(0);
    await button(page, '查看答案').click();
    await expect(toggle).toBeVisible();
    await expect(page.locator('rt').first()).toBeVisible();
  });
}
