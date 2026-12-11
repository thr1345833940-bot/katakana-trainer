import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { zipSync } from 'fflate';

const firstTitle = '鎖国と四つの口';
const firstAnswer = '鎖国といっても、日本が海外との交流を完全に断っていたわけではない。';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const studyMode = (page: Page, name: string) => page.getByRole('group', { name: '材料模式' }).getByRole('button', { name, exact: true });

test('keeps the entry, playback position and draft across modes and hides dictation answers until requested', async ({ page }) => {
  await page.goto('./#shadowing');
  await expect(page.getByRole('heading', { name: '20 条材料' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(firstTitle) }).click();
  await expect(page.getByRole('heading', { name: firstTitle })).toBeVisible();
  await expect(page.getByText('四つの口（锁国时期的四个对外交流窗口）。', { exact: true })).toBeVisible();
  await expect(page.getByText('断绝交流', { exact: true })).toBeVisible();
  await button(page, '收藏').click();
  await page.getByLabel('熟练度').selectOption('familiar');

  await button(page, firstAnswer).click();
  await expect(page.getByRole('combobox', { name: '播放范围', exact: true })).toHaveValue('0');
  await expect.poll(() => page.locator('audio').evaluate(audio => (audio as HTMLAudioElement).currentTime)).toBeGreaterThan(.45);
  await expect(button(page, firstAnswer)).toHaveAttribute('data-current', 'true');

  await studyMode(page, '跟读').click();
  await expect(page.getByText('虽说是锁国，但日本并没有完全断绝与海外的交流。', { exact: false })).toBeHidden();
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
  await expect(page.getByRole('combobox', { name: '播放范围', exact: true })).toHaveValue('0');
  expect(Number(await page.getByLabel('播放位置').inputValue())).toBeCloseTo(position, 1);
  await page.getByRole('textbox', { name: /听写答案/u }).fill(firstAnswer);

  await studyMode(page, '学习').click();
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

test('searches detailed expressions and source information, saves a review set, and filters favorites', async ({ page }) => {
  await page.goto('./#shadowing');
  await expect(page.getByRole('heading', { name: '20 条材料' })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: '20 条材料' })).toBeVisible();
  await page.getByLabel('导入学习资源 ZIP').setInputFiles({ name: 'study.zip', mimeType: 'application/zip', buffer });
  await expect(page.getByText('已导入 10 条材料。')).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('button', { name: new RegExp(firstTitle) }).click();
  await expect(page.getByRole('combobox', { name: '播放范围', exact: true })).toContainText('第 1 句');
  await button(page, '播放').click();
  await expect.poll(() => page.locator('audio').evaluate(audio => (audio as HTMLAudioElement).currentTime)).toBeGreaterThan(.45);
});

test('bounds playback and looping to a noninitial paragraph in the second recording', async ({ page }) => {
  await page.goto('./#shadowing');
  await page.getByRole('button', { name: /反対方向の電車/u }).click();
  const audio = page.locator('audio');
  await button(page, '循环').click();
  await button(page, '播放').click();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeGreaterThan(114.25);
  const bounds = await audio.evaluate(element => (element as HTMLAudioElement).duration);
  await audio.evaluate((element, time) => { (element as HTMLAudioElement).currentTime = time; }, bounds - .1);
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeLessThan(116);
  await button(page, '循环').click();
  await audio.evaluate((element, time) => { (element as HTMLAudioElement).currentTime = time; }, bounds - .1);
  await expect(button(page, '播放')).toBeVisible();
  await expect.poll(() => audio.evaluate(element => (element as HTMLAudioElement).currentTime)).toBeCloseTo(bounds, 1);
});
