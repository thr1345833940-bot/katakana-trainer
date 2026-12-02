import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { BASIC, CONTRACTED, VOICED } from '../src/kana';
import type { Lexicon } from '../src/model';
import { applyLexiconSupplement } from '../src/lexicon';

const customWords = ['システム', 'ガバナンス', 'パイプライン', 'ヴァージョン'];
const prompt = (page: Page) => page.locator('.reading-stage .prompt');
const option = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true });
const source = (page: Page) => page.locator('.training-meta').locator(':scope > :last-child');

type TestVoice = { lang: string; localService: boolean };

async function mockSpeech(page: Page, voices: TestVoice[]) {
  await page.addInitScript((voiceList) => {
    const calls: unknown[] = [];
    Object.defineProperty(window, 'testSpeechCalls', { value: calls });
    Object.defineProperty(window, 'speechSynthesis', { value: {
      getVoices: () => voiceList,
      cancel: () => calls.push('cancel'),
      speak: (speech: SpeechSynthesisUtterance) => calls.push([speech.text, speech.lang, speech.voice?.localService]),
    } });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: class {
      constructor(readonly text: string) {}
    } });
  }, voices);
}

async function home(page: Page) {
  await page.goto('.');
  await expect(page.getByRole('heading', { name: '片假名训练', exact: true })).toBeVisible();
}

async function storedMarkedState(page: Page, word: string) {
  return page.evaluate(async (item) => {
    const name = 'katakana-trainer:' + new URL('.', location.href).pathname;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction('events', 'readonly');
    const records = await new Promise<Array<{ type?: string; kind?: string; item?: string; marked?: boolean;
      markRevision?: number; at?: number }>>((resolve, reject) => {
      const request = tx.objectStore('events').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    const marks = records.filter(event => event.type === 'mark' && event.kind === 'real' && event.item === item);
    marks.sort((a, b) => (a.markRevision ?? 0) - (b.markRevision ?? 0) || (a.at ?? 0) - (b.at ?? 0));
    const latest = marks.at(-1);
    return latest ? latest.marked !== false : null;
  }, word);
}

async function saveVocabulary(page: Page) {
  await option(page, '词库').click();
  await option(page, '导入词汇').click();
  await page.getByRole('textbox', { name: '原始材料' }).fill('ｼｽﾃﾑとシステム、ガバナンス、ﾊﾟｲﾌﾟﾗｲﾝ、ヴァージョン。');
  await option(page, '提取并预览').click();
  await expect(page.getByLabel('预览词表')).toHaveValue(customWords.join('\n'));
  await expect(page.getByText('原始输入去除 1 个重复项，略过 0 个无效项。')).toBeVisible();
  await page.getByLabel('新词库名称').fill('阅读材料');
  await option(page, '保存词库').click();
  await expect(page.getByRole('heading', { name: '阅读材料', exact: true })).toBeVisible();
  await option(page, '训练台').click();
}

async function setupFlash(page: Page, ratio: 50 | 100) {
  await page.locator('.mode-flash').click();
  await option(page, '5 秒').click();
  await option(page, ratio + '%').click();
  await page.getByRole('checkbox', { name: /阅读材料/ }).check();
  await option(page, '竖排').click();
  await option(page, '开始训练').click();
  await expect(prompt(page)).toBeVisible();
  await option(page, '暂停').click();
}

async function seedStats(page: Page) {
  await page.evaluate(async () => {
    const name = 'katakana-trainer:' + new URL('.', location.href).pathname;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const now = Date.now();
    const today = new Date(now);
    const day = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
    let index = 0;
    const base = (mode: string) => ({ id: 'stats-' + (++index), runId: 'stats-run', at: now + index, day, mode, device: '手机' });
    const tx = db.transaction('events', 'readwrite');
    const events = tx.objectStore('events');
    const answer = (item: string, kind: string, mode: string, hit: boolean, ms: number, confusions: [string, string][] = []) =>
      events.put({ ...base(mode), type: 'answer', item, kind, source: kind === 'kana' ? 'kana' : 'public', hit, ms,
        input: '触屏', familiar: true, confusions });
    answer('シ', 'kana', 'contrast', false, 900, [['シ', 'ツ']]);
    answer('シ', 'kana', 'contrast', false, 1000, [['シ', 'ツ']]);
    answer('ア', 'kana', 'kana', true, 700);
    answer('コンフィギュレーション', 'real', 'word', false, 1300);
    answer('コンフィギュレーション', 'real', 'word', false, 1500);
    answer('システム', 'real', 'word', true, 6000);
    answer('システム', 'real', 'word', true, 6500);
    const older = new Date(now);
    older.setDate(older.getDate() - 10);
    const olderDay = [older.getFullYear(), String(older.getMonth() + 1).padStart(2, '0'), String(older.getDate()).padStart(2, '0')].join('-');
    events.put({ id: 'stats-old-answer', runId: 'stats-run', at: older.getTime(), day: olderDay, mode: 'kana', device: '手机',
      type: 'answer', item: 'ヌ', kind: 'kana', source: 'kana', hit: true, ms: 800, input: '键盘', familiar: false, confusions: [] });
    const show = (item: string, mode: 'flash' | 'flow') => events.put({ ...base(mode), type: 'show', item, kind: 'real', source: 'public' });
    show('カメラ', 'flash');
    show('コンフィギュレーション', 'flash');
    show('システム', 'flow');
    const flash = (result: 'recognized' | 'timeout') => events.put({ ...base('flash'), type: 'flash', item: 'カメラ',
      kind: 'real', source: 'public', result, ms: 1000, targetMs: 1000 });
    flash('timeout'); flash('timeout'); flash('recognized');
    events.put({ ...base('flash'), type: 'time', ms: 4000, targetMs: 1000 });
    events.put({ ...base('flow'), type: 'time', ms: 5000, targetMs: 2000 });
    events.put({ ...base('flash'), type: 'mark', item: 'カメラ', kind: 'real', source: 'public', markRevision: 1, marked: true });
    events.put({ ...base('flash'), type: 'mark', item: 'システム', kind: 'real', source: 'public', markRevision: 1, marked: true });
    events.put({ ...base('flash'), type: 'mark', item: 'システム', kind: 'real', source: 'public', markRevision: 2, marked: false });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await expect(page.getByRole('heading', { name: '片假名训练', exact: true })).toBeVisible();
}

async function end(page: Page) {
  await option(page, '结束').click();
  await expect(page.getByRole('heading', { name: '本次训练完成' })).toBeVisible();
}

function hira(kana: string) {
  return [...kana].map((char) => /^[ァ-ヶ]$/u.test(char) ? String.fromCharCode(char.charCodeAt(0) - 0x60) : char).join('');
}

test('quick flash, pause, review, mark and resume survive a reload', async ({ page }) => {
  await page.clock.install();
  await home(page);
  await option(page, '开始训练').click();
  const first = await prompt(page).innerText();
  await option(page, '下一个').click();
  await expect(prompt(page)).not.toHaveText(first);
  await option(page, '暂停').click();
  await option(page, '上一个词').click();
  await expect(prompt(page)).toHaveText(first);
  await option(page, '标记难词').click();
  await expect(option(page, '标记难词')).toHaveAttribute('aria-pressed', 'true');
  await option(page, '返回训练台').click();
  await page.reload();
  await option(page, '继续训练').click();
  await expect(page.getByText('已暂停', { exact: true })).toBeVisible();
  await expect(prompt(page)).toHaveText(first);
  await option(page, '下一个').click();
  await expect(prompt(page)).not.toHaveText(first);
  await end(page);
  await expect(page.locator('.stat').filter({ hasText: '实际作答' })).toHaveText('实际作答0');
  await expect(page.locator('.stat').filter({ hasText: '闪读限时识别' })).toHaveText('闪读限时识别1');
});

test('paste Japanese and train with 100% custom and exactly 50/50 after filtering', async ({ page }) => {
  await home(page);
  await saveVocabulary(page);
  await setupFlash(page, 100);
  await expect(prompt(page)).toHaveCSS('writing-mode', 'vertical-rl');
  for (let i = 0; i < 4; i += 1) {
    expect(customWords).toContain(await prompt(page).innerText());
    await expect(source(page)).toContainText('自定义词库');
    if (i < 3) await option(page, '下一个').click();
  }
  await end(page);
  await option(page, '返回训练台').click();
  await setupFlash(page, 50);
  const sources: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    sources.push(await source(page).innerText());
    if (i < 7) await option(page, '下一个').click();
  }
  expect(sources.filter((value) => value === '自定义词库')).toHaveLength(4);
  expect(sources.filter((value) => value.startsWith('公共词库'))).toHaveLength(4);
  await end(page);
  await option(page, '统计').click();
  await page.getByRole('tab', { name: '单词' }).click();
  await page.getByText('词库训练覆盖', { exact: true }).click();
  const coverage = page.getByRole('row').filter({ hasText: '阅读材料' });
  await expect(coverage.getByRole('cell').first()).toHaveText('4');
});

test('treadmill advances smoothly, previews upcoming words and switches vertical columns', async ({ page }) => {
  await home(page);
  await page.locator('.mode-flow').click();
  await option(page, '1 秒').click();
  await option(page, '开始训练').click();
  const word = page.getByTestId('prompt');
  const first = await word.innerText();
  const track = page.locator('.flow-track');
  await expect(page.locator('.flow-cell').nth(1)).toBeVisible();
  await expect.poll(() => track.evaluate((el) => getComputedStyle(el).transform)).not.toBe('matrix(1, 0, 0, 1, 0, 0)');
  await expect(word).not.toHaveText(first);
  if (await page.getByRole('button', { name: '暂停', exact: true }).isVisible()) await option(page, '暂停').click();
  await option(page, '上一个词').click();
  await option(page, '训练显示设置').click();
  await option(page, '竖排').click();
  await page.getByLabel('训练中显示密度').selectOption('7');
  await expect(word.locator('span')).toHaveCSS('writing-mode', 'vertical-rl');
  await option(page, '训练显示设置').click();
  await option(page, '继续').click();
  const verticalFirst = await word.innerText();
  await expect(word).not.toHaveText(verticalFirst);
  const visible = await page.getByTestId('reading-stage').boundingBox();
  expect(visible?.height).toBeGreaterThan(160);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await end(page);
});

test('quiz handles correct and wrong choices and reports separate character statistics', async ({ page }, info) => {
  await home(page);
  await page.locator('.mode-kana').click();
  await option(page, '开始训练').click();
  const card = await prompt(page).innerText();
  const answers = page.getByRole('group', { name: '答案选项' }).getByRole('button');
  const options = await answers.locator('span').allTextContents();
  const correct = options.indexOf(hira(card));
  expect(correct).toBeGreaterThanOrEqual(0);
  if (info.project.name === 'mobile') await answers.nth(correct).tap();
  else await page.keyboard.press(String(correct + 1));
  await expect(prompt(page)).not.toHaveText(card);
  const afterCorrect = await prompt(page).innerText();
  const answerOptions = await answers.locator('span').allTextContents();
  const wrong = answerOptions.findIndex((text) => text !== hira(afterCorrect));
  await answers.nth(wrong).click();
  await expect(page.getByRole('status').filter({ hasText: '正确读法' })).toContainText(hira(afterCorrect));
  await expect(prompt(page)).toHaveText(afterCorrect);
  await expect(answers.nth(wrong)).toBeDisabled();
  if (info.project.name === 'mobile') await option(page, '下一题').tap();
  else await page.keyboard.press('ArrowRight');
  await expect(prompt(page)).not.toHaveText(afterCorrect);
  await end(page);
  await expect(page.locator('.stat').filter({ hasText: '实际作答' })).toHaveText('实际作答2' + '50% 正确');
  await option(page, '统计').click();
  await page.getByRole('tab', { name: '字符' }).click();
  await expect(page.locator('.stats-kpis.compact .stat').filter({ hasText: '单字符主动作答' })).toContainText('2');
  if (!BASIC.includes(card)) {
    const section = CONTRACTED.includes(card) ? '拗音' : 'パピプペポ'.includes(card) ? '半浊音' : '浊音';
    await page.getByText(section, { exact: true }).click();
  }
  await page.getByRole('button', { name: new RegExp('^' + card + ' ·') }).click();
  await expect(page.locator('.heat-detail')).toContainText('1 次作答');
});

test('statistics separate reading from quiz results, remember folds, and launch focused drills', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await home(page);
  await seedStats(page);
  await option(page, '统计').click();
  const activeAnswers = page.locator('.stat').filter({ hasText: '实际作答数量' }).locator('strong');
  await expect(activeAnswers).toHaveText('7');
  await page.getByRole('group', { name: '统计时间范围' }).getByRole('button', { name: '全部' }).click();
  await expect(activeAnswers).toHaveText('8');
  await page.getByRole('group', { name: '统计时间范围' }).getByRole('button', { name: '最近 7 天' }).click();
  await page.getByRole('tab', { name: '字符' }).click();

  const grid = page.getByRole('group', { name: '基本五十音表现' });
  expect(await grid.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(5);
  await expect(page.getByRole('button', { name: 'シ · 待加强' })).toHaveCSS('background-color', 'rgb(255, 204, 123)');
  await expect(page.getByRole('button', { name: 'ア · 当前表现稳定' })).toHaveCSS('background-color', 'rgb(163, 221, 176)');
  await expect(page.getByRole('button', { name: 'ウ · 未作答' })).toHaveCSS('background-color', 'rgb(228, 231, 225)');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await expect(page.getByRole('button', { name: 'シ · 待加强' })).toHaveCSS('background-color', 'rgb(163, 103, 36)');
  await expect(page.getByRole('button', { name: 'ア · 当前表现稳定' })).toHaveCSS('background-color', 'rgb(40, 108, 71)');
  await expect(page.getByRole('button', { name: 'ウ · 未作答' })).toHaveCSS('background-color', 'rgb(48, 59, 54)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.getByText('易混淆字符', { exact: true }).click();
  const confusion = page.getByRole('button', { name: /シ → ツ/u });
  await expect(confusion).toBeVisible();
  await confusion.click();
  await expect(page.getByRole('heading', { name: '相似字形辨别', exact: true })).toBeVisible();
  await expect(page.getByText('シ · ツ', { exact: true })).toBeVisible();
  await option(page, '返回').click();
  await page.getByRole('tab', { name: '单词' }).click();
  const longWords = page.getByRole('row').filter({ hasText: '8 字符以上' });
  await expect(longWords).toContainText('2');
  await longWords.getByRole('button', { name: '练习', exact: true }).click();
  await expect(page.getByLabel('最短词长')).toHaveValue('8');
  await expect(page.getByLabel('最长词长')).toHaveValue('40');
  await option(page, '返回').click();
  await option(page, '训练台').click();
  await page.locator('.mode-word').click();
  await expect(page.getByLabel('最长词长')).toHaveValue('16');

  await option(page, '返回').click();
  await option(page, '统计').click();
  await expect(page.getByRole('tab', { name: '单词' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: '字符' }).click();
  await expect(page.locator('details.stats-fold').filter({ hasText: '易混淆字符' })).toHaveAttribute('open', '');
});

test('flash lower-stage tap confirms once and auto speech runs only after timeout', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.clock.install();
  await mockSpeech(page, [{ lang: 'ja-JP', localService: true }]);
  await page.route('**/lexicon.json', route => route.fulfill({ json: {
    words: ['コンフィギュレーション'], excluded: [], updated: '', counts: {},
    details: { 'コンフィギュレーション': { category: '测试', chineseMeanings: ['配置'], origins: [] } },
  } }));
  await home(page);
  await page.locator('.mode-flash').click();
  await option(page, '0.5 秒').click();
  await option(page, '竖排').click();
  await option(page, '字号、字体与间距').click();
  const size = page.getByRole('slider', { name: '字号' });
  await size.focus();
  await page.keyboard.press('End');
  await expect(page.getByText('116', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: '超时后自动发音' }).check();
  await option(page, '开始训练').click();
  await expect(prompt(page)).toHaveCSS('writing-mode', 'vertical-rl');
  const stage = page.locator('.reading-stage');
  const stageBox = await stage.boundingBox();
  const next = page.locator('.flash-next');
  const nextBox = await next.boundingBox();
  expect(stageBox && nextBox && nextBox.y).toBeGreaterThanOrEqual((stageBox?.y ?? 0) + (stageBox?.height ?? 0) / 2 - 1);
  const promptBox = await prompt(page).boundingBox();
  expect(promptBox && nextBox && promptBox.y + promptBox.height).toBeLessThanOrEqual(nextBox?.y ?? 0);

  if (info.project.name === 'mobile') await next.tap();
  else await next.click();
  await expect(page.locator('.training-counts')).toContainText('1 已识别');
  const targetWord = await prompt(page).innerText();
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls').filter((call: unknown) => Array.isArray(call) && call[0] !== 'cancel'))).toEqual([]);
  await page.clock.runFor(2_000);
  await expect(page.getByLabel('超时词义')).toBeVisible();
  await expect(page.locator('.training-counts')).toContainText('1 超时');
  const spoken = await page.evaluate(() => Reflect.get(window, 'testSpeechCalls').filter((call: unknown) => Array.isArray(call) && call[0] !== 'cancel'));
  expect(spoken).toEqual([[targetWord, 'ja-JP', true]]);
  if (info.project.name === 'mobile') await next.tap();
  else await next.click();
  await expect(page.locator('.training-counts')).toContainText('1 超时');
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls').at(-1))).toBe('cancel');
});

test('treadmill speaks only the exact word opened by a double click and keeps speech settings separate', async ({ page }) => {
  await mockSpeech(page, [{ lang: 'ja-JP', localService: true }]);
  const words = ['カメラ', 'システム', 'コンピューター', 'インターネット', 'プログラム', 'データベース', 'ネットワーク',
    'アプリケーション', 'サーバー', 'セキュリティ', 'ソフトウェア', 'ハードウェア', 'メモリー', 'プロジェクト', 'クラウド', 'プラットフォーム'];
  await page.route('**/lexicon.json', route => route.fulfill({ json: { words, excluded: [], updated: '', counts: {} } }));
  await home(page);
  await page.locator('.mode-flow').click();
  await option(page, '0.5 秒').click();
  const flowSetting = page.getByRole('checkbox', { name: '双击查看词义时自动发音' });
  await expect(flowSetting).not.toBeChecked();
  await flowSetting.check();
  await option(page, '开始训练').click();
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls').filter((call: unknown) => Array.isArray(call) && call[0] !== 'cancel'))).toEqual([]);
  await option(page, '暂停').click();
  const current = await page.locator('.flow-cell.current').innerText();
  const currentIndex = Number(await page.locator('.flow-cell.current').getAttribute('data-flow-index'));
  const selectedCell = page.locator(`.flow-cell[data-flow-index="${currentIndex + 2}"]`);
  const selected = await selectedCell.innerText();
  expect(selected).not.toBe(current);
  await selectedCell.dblclick();
  await expect(page.getByRole('dialog').getByRole('heading', { name: selected, exact: true })).toBeVisible();
  const utterances = await page.evaluate(() => Reflect.get(window, 'testSpeechCalls').filter((call: unknown) => Array.isArray(call) && call[0] !== 'cancel'));
  expect(utterances).toEqual([[selected, 'ja-JP', true]]);

  await option(page, '关闭词条详情').click();
  await option(page, '返回训练台').click();
  await page.reload();
  await home(page);
  await page.locator('.mode-flow').click();
  await expect(page.getByRole('checkbox', { name: '双击查看词义时自动发音' })).toBeChecked();
  await option(page, '返回').click();
  await page.locator('.mode-flash').click();
  await expect(page.getByRole('checkbox', { name: '超时后自动发音' })).not.toBeChecked();
});

test('marked smart vocabulary can be searched, exported, practised and cancelled', async ({ page }) => {
  await mockSpeech(page, [{ lang: 'ja-JP', localService: true }]);
  await home(page);
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '词库', exact: true }).click();
  await option(page, '导入词汇').click();
  await page.getByLabel('导入词库文件').setInputFiles({
    name: '发音资料.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      format: 'katakana-trainer-wordlist', version: 1, name: '发音资料',
      words: [{ word: 'カタログ', meanings: ['目录'], origins: [{ language: 'en', word: 'catalog', ipa: '/ˈkætəlɔːɡ/' }] }],
    })),
  });
  await expect(page.getByLabel('预览词表')).toHaveValue('カタログ');
  await option(page, '保存词库').click();
  await option(page, '训练台').click();
  await page.locator('.mode-flash').click();
  await option(page, '5 秒').click();
  await option(page, '100%').click();
  await page.getByRole('checkbox', { name: /发音资料/u }).check();
  await option(page, '开始训练').click();
  await expect(prompt(page)).toHaveText('カタログ');
  await option(page, '暂停').click();
  const word = await prompt(page).innerText();
  await option(page, '标记难词').click();
  await expect(option(page, '标记难词')).toHaveAttribute('aria-pressed', 'true');
  await option(page, '返回训练台').click();
  await page.getByRole('navigation', { name: '主导航' }).getByRole('button', { name: '词库', exact: true }).click();
  await page.getByRole('button', { name: /已标记词汇/u }).click();
  await expect(page.getByRole('heading', { name: '已标记词汇', exact: true })).toBeVisible();
  await page.getByRole('searchbox', { name: '搜索词汇' }).fill(word);
  const entry = page.locator('.smart-word').filter({ hasText: word });
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page.locator('.smart-detail').getByText('目录', { exact: true })).toBeVisible();
  await expect(page.locator('.smart-detail').getByText('catalog', { exact: false })).toBeVisible();
  await option(page, '日语发音').click();
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls').filter((call: unknown) => Array.isArray(call) && call[0] !== 'cancel')))
    .toContainEqual(['カタログ', 'ja-JP', true]);
  await page.getByRole('main').getByRole('button', { name: '词库', exact: true }).click();
  await page.getByRole('button', { name: /已标记词汇/u }).click();
  await page.getByRole('button', { name: '开始专项训练', exact: true }).click();
  await expect(page.getByText('专项 100% · 1 词')).toBeVisible();
  await option(page, '返回').click();
  await page.getByRole('button', { name: /已标记词汇/u }).click();
  await page.getByRole('searchbox', { name: '搜索词汇' }).fill(word);
  const download = page.waitForEvent('download');
  await option(page, '导出词库').click();
  expect((await download).suggestedFilename()).toBe('已标记词汇.json');
  await page.getByLabel('选择 ' + word).check();
  await page.getByRole('button', { name: /取消所选标记/u }).click();
  await expect(page.getByText('没有符合搜索条件的词。', { exact: true })).toBeVisible();
  await expect.poll(() => storedMarkedState(page, word)).toBe(false);
  await page.reload();
  await home(page);
  await option(page, '词库').click();
  await page.getByRole('button', { name: /已标记词汇/u }).click();
  await expect(page.getByText('当前范围内没有符合条件的词。', { exact: true })).toBeVisible();
});

test('JSON and CSV file previews, edit, rename, merge and delete vocabularies', async ({ page }) => {
  await home(page);
  await saveVocabulary(page);
  await option(page, '词库').click();
  await option(page, '导入词汇').click();
  const file = page.getByLabel('导入词库文件');
  await file.setInputFiles({
    name: 'csv例.csv', mimeType: 'text/csv', buffer: Buffer.from('word,note\n"サーバー","a,b"\n"ﾃﾞｰﾀ","b"'),
  });
  await expect(page.getByLabel('预览词表')).toHaveValue('サーバー\nデータ');
  await file.setInputFiles({
    name: 'json例.json', mimeType: 'application/json', buffer: Buffer.from('{"words":["ﾌｧｲﾙ","マウス"]}'),
  });
  await expect(page.getByLabel('预览词表')).toHaveValue('ファイル\nマウス');
  await option(page, '保存词库').click();
  await expect(page.getByRole('heading', { name: 'json例', exact: true })).toBeVisible();
  await page.getByLabel('词库名称', { exact: true }).fill('追加語');
  await option(page, '重命名').click();
  await expect(page.getByRole('heading', { name: '追加語' })).toBeVisible();
  await page.getByLabel('添加片假名词').fill('ﾓﾆﾀｰ');
  await option(page, '添加').click();
  await option(page, '编辑 モニター').click();
  await page.getByLabel('修改片假名词').fill('ディスプレイ');
  await option(page, '保存').click();
  await expect(option(page, '编辑 ディスプレイ')).toBeVisible();
  await option(page, '移除 ディスプレイ').click();
  await expect(option(page, '编辑 ディスプレイ')).toHaveCount(0);
  await page.getByLabel('合并来源').selectOption({ label: '阅读材料' });
  await option(page, '合并').click();
  await expect(option(page, '编辑 システム')).toBeVisible();
  await option(page, '删除词库').click();
  await option(page, '确定删除').click();
  await expect(page.getByRole('button', { name: /阅读材料/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /追加語/ })).toHaveCount(0);
});

test('temporary TXT library starts immediately and can be saved after training', async ({ page }) => {
  await home(page);
  await option(page, '词库').click();
  await option(page, '导入词汇').click();
  await page.getByLabel('导入词库文件').setInputFiles({
    name: 'short.txt', mimeType: 'text/plain', buffer: Buffer.from('短文 データとﾒﾓﾘ。'),
  });
  await expect(page.getByLabel('预览词表')).toHaveValue('データ\nメモリ');
  await option(page, '立即专项训练').click();
  await expect(prompt(page)).toHaveText(/^(データ|メモリ)$/u);
  await end(page);
  await page.getByLabel('保存为新词库').fill('临时文章');
  await option(page, '保存词库').click();
  await expect(page.getByText('已保存为新词库。')).toBeVisible();
  await option(page, '词库').click();
  await expect(page.getByRole('button', { name: /临时文章/ })).toBeVisible();
});

test('continues offline at the Pages subpath after cached build and retains libraries', async ({ page, context }) => {
  await home(page);
  await saveVocabulary(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations())[0].scope)).toMatch(/\/katakana-trainer\/$/u);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: '片假名训练' })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const response = await fetch('./lexicon-zh.json');
    return (await response.json()).meanings['キャッシュ']['["cache"]'];
  })).toBe('缓存');
  expect(await page.evaluate(async () => (await (await fetch('./lexicon-it.json')).json()).length)).toBeGreaterThan(0);
  expect(await page.evaluate(async () =>
    (await (await fetch('./lexicon-it-details.json')).json())['アウトオブオーダー'].origins[0].word)).toBe('out-of-order');
  await setupFlash(page, 100);
  await expect(source(page)).toContainText('自定义词库');
  await end(page);
  await option(page, '统计').click();
  await page.getByRole('tab', { name: '单词' }).click();
  await page.getByText('词库训练覆盖', { exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '阅读材料' })).toBeVisible();
  await context.setOffline(false);
  const withoutWorker = await context.newPage();
  await withoutWorker.goto('/sibling/');
  expect(await withoutWorker.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
});

test('full JSON backup preserves settings, words, actual answers and paused training', async ({ page, browser }) => {
  await home(page);
  await saveVocabulary(page);
  await page.locator('.mode-kana').click();
  await option(page, '开始训练').click();
  const first = await prompt(page).innerText();
  await page.getByRole('group', { name: '答案选项' }).getByRole('button', { name: hira(first), exact: true }).click();
  await option(page, '返回训练台').click();
  await option(page, '设置').click();
  await option(page, '深色').click();
  const downloadPromise = page.waitForEvent('download');
  await option(page, '导出完整数据').click();
  const download = await downloadPromise;
  const file = await readFile((await download.path())!);
  const backup = JSON.parse(file.toString('utf8'));
  expect(backup.events.filter((event: { type: string }) => event.type === 'answer')).toHaveLength(1);
  const other = await browser.newContext();
  try {
    const target = await other.newPage();
    await target.goto(page.url());
    await option(target, '设置').click();
    await target.getByLabel('选择备份文件').setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer: file });
    await option(target, '替换本地数据').click();
    await expect(target.getByText('备份已恢复。')).toBeVisible();
    await expect(target.locator('html')).toHaveAttribute('data-theme', 'dark');
    await option(target, '词库').click();
    await expect(target.getByRole('button', { name: /阅读材料/ })).toBeVisible();
    await option(target, '训练台').click();
    await option(target, '继续训练').click();
    await expect(target.getByText('已暂停', { exact: true })).toBeVisible();
    await expect(target.getByText('题作答', { exact: false })).toContainText('1');
  } finally {
    await other.close();
  }
});

test('similar-shape and novel-word drills run with the correct material', async ({ page }) => {
  await page.clock.install();
  await home(page);
  await page.locator('.mode-contrast').click();
  await option(page, '开始训练').click();
  await expect(prompt(page)).toHaveText(/^[ぁ-ゖ]+$/u);
  const contrasts = page.getByRole('group', { name: '答案选项' }).getByRole('button');
  const letters = await contrasts.locator('span').allTextContents();
  expect(letters.length).toBeGreaterThanOrEqual(2);
  expect(letters.every((letter) => /^[ァ-ヶ]+$/u.test(letter))).toBe(true);
  const contrastPrompt = await prompt(page).innerText();
  const wrong = letters.findIndex((letter) => hira(letter) !== contrastPrompt);
  await contrasts.nth(wrong).click();
  const remaining = await page.locator('.training-clock').innerText();
  await page.clock.runFor(3_000);
  await expect(prompt(page)).toHaveText(contrastPrompt);
  await expect(page.locator('.training-clock')).toHaveText(remaining);
  await expect(contrasts.nth(wrong)).toHaveClass(/incorrect/u);
  await option(page, '返回训练台').click();
  await page.reload();
  await option(page, '继续训练').click();
  await expect(prompt(page)).toHaveText(contrastPrompt);
  await expect(page.getByRole('status').filter({ hasText: '正确字形' })).toBeVisible();
  await expect(page.locator('.training-counts')).toContainText('1 题作答');
  await option(page, '下一题').click();
  await expect(prompt(page)).not.toHaveText(contrastPrompt);
  await end(page);
  await option(page, '返回训练台').click();
  await page.locator('.mode-word').click();
  await option(page, '陌生组合').click();
  await page.getByLabel('最短词长').fill('4');
  await page.getByLabel('最长词长').fill('4');
  await option(page, '开始训练').click();
  await expect(prompt(page)).toHaveText(/^[ァ-ヶー]{4}$/u);
  await expect(source(page)).toHaveText('陌生组合');
  const novel = await prompt(page).innerText();
  const novelOptions = await contrasts.locator('span').allTextContents();
  await contrasts.nth(novelOptions.findIndex((text) => text !== hira(novel))).click();
  await page.clock.runFor(3_000);
  await expect(prompt(page)).toHaveText(novel);
  await expect(page.getByRole('status').filter({ hasText: '正确读法' })).toContainText(hira(novel));
  await option(page, '下一题').click();
  await expect(prompt(page)).not.toHaveText(novel);
  await end(page);
});

test('the combined plan advances and backgrounding pauses the active clock', async ({ page }) => {
  await page.clock.install();
  await home(page);
  await page.locator('.mode-mixed').click();
  await option(page, '5 分钟').click();
  await option(page, '开始训练').click();
  await expect(page.getByRole('heading', { name: '单字符识别' })).toBeVisible();
  await page.clock.runFor(31_000);
  await expect(page.getByRole('heading', { name: '相似字形辨别' })).toBeVisible();
  const beforeReview = await prompt(page).innerText();
  const choices = page.getByRole('group', { name: '答案选项' }).getByRole('button');
  const labels = await choices.locator('span').allTextContents();
  await choices.nth(labels.findIndex((choice) => hira(choice) !== beforeReview)).click();
  await page.clock.runFor(50_000);
  await expect(prompt(page)).toHaveText(beforeReview);
  await expect(page.getByRole('heading', { name: '相似字形辨别' })).toBeVisible();
  await option(page, '下一题').click();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const remaining = await page.locator('.training-clock').innerText();
  await page.clock.runFor(5000);
  await expect(page.getByText('已暂停', { exact: true })).toBeVisible();
  await expect(page.locator('.training-clock')).toHaveText(remaining);
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await option(page, '继续').click();
  await page.clock.runFor(47_000);
  await expect(page.getByRole('heading', { name: '连续闪读' })).toBeVisible();
  await end(page);
});

test('public category training stays exclusive and word details pause the timer', async ({ page }, info) => {
  const lexicon = JSON.parse(await readFile('public/lexicon.json', 'utf8')) as Lexicon;
  applyLexiconSupplement(lexicon, JSON.parse(await readFile('public/lexicon-zh.json', 'utf8')));
  const category = 'IT 与科技';
  await home(page);
  await page.locator('.mode-flash').click();
  await option(page, '5 秒').click();
  await option(page, '50%').click();
  await page.getByLabel('公共词库分类').selectOption(category);
  await expect(page.getByLabel('自定义词库比例')).toHaveCount(0);
  await option(page, '开始训练').click();
  const word = await prompt(page).innerText();
  const entry = lexicon.details?.[word];
  expect(entry?.category).toBe(category);
  const stage = page.getByTestId('reading-stage');
  const stageBox = await stage.boundingBox();
  const position = { x: (stageBox?.width ?? 0) / 2, y: (stageBox?.height ?? 0) / 4 };
  if (info.project.name === 'mobile') {
    await stage.tap({ position });
    await stage.tap({ position });
  } else await stage.dblclick({ position });
  const dialog = page.locator('dialog.word-details');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: word, exact: true })).toBeVisible();
  const english = entry!.meanings![0].join('；');
  if (entry!.chineseMeanings?.length) {
    const information = dialog.locator('.word-information');
    await expect(information).toBeVisible();
    await expect(information).toContainText(entry!.chineseMeanings[0]);
    await expect(dialog.locator('summary', { hasText: '英文释义' })).toHaveCount(0);
  }
  await expect(dialog.locator('ul[lang="en"]').getByText(english, { exact: true })).toBeVisible();
  await expect(option(page, '继续')).toBeVisible();
  if (entry!.origins?.length) await expect(dialog.getByText('词源', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '关闭词条详情' }).click();
  await expect(dialog).toHaveCount(0);
  for (let i = 0; i < 6; i += 1) {
    await option(page, '下一个').click();
    expect(lexicon.details?.[await prompt(page).innerText()]?.category).toBe(category);
  }
  await option(page, '返回训练台').click();
  await page.reload();
  await option(page, '调整设置').click();
  await expect(page.getByLabel('公共词库分类')).toHaveValue(category);
});

test('the IT technical category uses the supplied word membership', async ({ page }) => {
  const words = new Set<string>(JSON.parse(await readFile('public/lexicon-it.json', 'utf8')));
  await home(page);
  await option(page, '词库').click();
  await expect(page.locator('.public-library dt').filter({ hasText: /^IT技术$/u })).toBeVisible();
  await option(page, '训练台').click();
  await page.locator('.mode-flash').click();
  await option(page, '5 秒').click();
  const categories = page.getByLabel('公共词库分类');
  await expect(categories.locator('option[value="IT技术"]')).toContainText(words.size.toLocaleString('zh-CN'));
  await categories.selectOption('IT技术');
  await option(page, '开始训练').click();
  for (let i = 0; i < 6; i += 1) {
    expect(words.has(await prompt(page).innerText())).toBe(true);
    await option(page, '下一个').click();
  }
});

test('IT terms with authored meanings show the marker and English origin in flash review', async ({ page }) => {
  await page.clock.install();
  await page.route('**/lexicon-it.json', (route) => route.fulfill({ json: ['アウトオブオーダー'] }));
  await home(page);
  await page.locator('.mode-flash').click();
  await option(page, '0.5 秒').click();
  await page.getByLabel('公共词库分类').selectOption('IT技术');
  await option(page, '开始训练').click();
  await expect(prompt(page)).toHaveText('アウトオブオーダー');
  await page.clock.runFor(2_000);
  const review = page.getByLabel('超时词义');
  await expect(review.getByText('乱序执行', { exact: false })).toBeVisible();
  await expect(review.getByText('[g]', { exact: true })).toBeVisible();
  await expect(review.getByRole('button', { name: '英语词源发音 out-of-order' })).toBeVisible();
});

test('public flash timeout shows Chinese and protects against a stale sense match', async ({ page }) => {
  await mockSpeech(page, [
    { lang: 'en-GB', localService: false },
    { lang: 'en-US', localService: true },
    { lang: 'ja-JP', localService: true },
  ]);
  await page.clock.install();
  await page.route('**/lexicon-it.json', (route) => route.fulfill({ json: [] }));
  await page.route('**/lexicon.json', (route) => route.fulfill({
    json: {
      words: ['キャッシュ'], excluded: [], updated: '', counts: { 'IT 与科技': 1 },
      details: { 'キャッシュ': { category: 'IT 与科技', meanings: [['cache'], ['a newer dictionary sense']],
        origins: [{ language: 'eng', word: 'cache' }] } },
    },
  }));
  await home(page);
  await page.locator('.mode-flash').click();
  await option(page, '0.5 秒').click();
  await option(page, '开始训练').click();
  await expect(prompt(page)).toHaveText('キャッシュ');
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls'))).toEqual([]);
  await page.clock.runFor(2_000);
  const review = page.getByLabel('超时词义');
  await expect(review.getByText('缓存', { exact: true })).toBeVisible();
  await expect(review.locator('ul[lang="zh-CN"] li')).toHaveCount(1);
  await expect(review.getByText('a newer dictionary sense', { exact: true })).toBeVisible();
  await review.getByRole('button', { name: '日语发音' }).click();
  await review.getByRole('button', { name: '朗读英文释义' }).click();
  await review.getByRole('button', { name: '英语词源发音 cache' }).click();
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls'))).toEqual([
    'cancel', ['キャッシュ', 'ja-JP', true],
    'cancel', ['cache. a newer dictionary sense', 'en-US', true],
    'cancel', ['cache', 'en-US', true],
  ]);
  await option(page, '下一个').click();
  await expect(review).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls').at(-1))).toBe('cancel');
});

test('lookup shows the source language and spelling on the treadmill', async ({ page }, info) => {
  await page.route('**/lexicon-it.json', (route) => route.fulfill({ json: [] }));
  await page.route('**/lexicon.json', (route) => route.fulfill({
    json: {
      words: ['カレー'], excluded: [], updated: '', counts: { '常用': 1 },
      details: { 'カレー': { category: '常用', meanings: [['curry']], origins: [{ language: 'eng', word: 'curry' }] } },
    },
  }));
  await home(page);
  await page.locator('.mode-flow').click();
  await option(page, '5 秒').click();
  await option(page, '竖排').click();
  await option(page, '开始训练').click();
  const stage = page.getByTestId('reading-stage');
  if (info.project.name === 'mobile') {
    await stage.tap();
    await stage.tap();
  } else {
    await stage.focus();
    await stage.press('Enter');
  }
  const dialog = page.getByRole('dialog', { name: 'カレー' });
  await expect(dialog.getByText('英语 · curry', { exact: true })).toBeVisible();
  await expect(dialog.getByText('词源', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(option(page, '继续')).toBeVisible();
});

test('rich wordlist survives timeout, reload, temporary save and export', async ({ page }) => {
  await mockSpeech(page, [
    { lang: 'ja-JP', localService: true },
    { lang: 'en-US', localService: false },
  ]);
  await page.clock.install();
  await home(page);
  await option(page, '词库').click();
  await option(page, '导入词汇').click();
  const sample = {
    format: 'katakana-trainer-wordlist', version: 1, name: '测试术语',
    words: [{ word: 'キャッシュ', meanings: ['用于测试的自定义缓存释义'],
      origins: [{ language: 'en', word: 'cache', ipa: '/kæʃ/' }] }],
  };
  await page.getByLabel('导入词库文件').setInputFiles({
    name: 'sample.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)),
  });
  await expect(page.getByLabel('新词库名称')).toHaveValue('测试术语');
  await option(page, '立即专项训练').click();
  await expect(prompt(page)).toHaveText('キャッシュ');
  await expect(page.getByText('用于测试的自定义缓存释义')).toHaveCount(0);
  await expect(option(page, '下一个')).toBeVisible();
  await page.clock.runFor(2_000);
  const review = page.getByLabel('超时词义');
  await expect(review.getByText('用于测试的自定义缓存释义')).toBeVisible();
  await expect(review.getByText('/kæʃ/')).toBeVisible();
  await review.getByRole('button', { name: '日语发音' }).click();
  await review.getByRole('button', { name: '英语词源发音 cache' }).click();
  await expect(review.getByText('当前设备没有可用的本地英语语音。')).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, 'testSpeechCalls'))).toEqual(['cancel', ['キャッシュ', 'ja-JP', true]]);
  await expect(page.locator('.training-counts')).toContainText('1 超时');
  await page.clock.runFor(2_000);
  await expect(page.locator('.training-counts')).toContainText('1 超时');
  await option(page, '返回训练台').click();
  await page.reload();
  await option(page, '继续训练').click();
  await expect(review.getByText('/kæʃ/')).toBeVisible();
  await option(page, '下一个').click();
  await expect(review).toHaveCount(0);
  await option(page, '下一个').click();
  await end(page);
  await expect(page.locator('.stat').filter({ hasText: '闪读超时' })).toHaveText('闪读超时1');
  await expect(page.locator('.stat').filter({ hasText: '闪读限时识别' })).toHaveText('闪读限时识别1');
  await page.getByLabel('保存为新词库').fill(sample.name);
  await option(page, '保存词库').click();
  await option(page, '词库').click();
  await page.getByRole('button', { name: /测试术语/ }).click();
  const downloadPromise = page.waitForEvent('download');
  await option(page, '导出 JSON').click();
  const exported = JSON.parse(await readFile(await (await downloadPromise).path(), 'utf8'));
  expect(exported).toEqual(sample);
});
