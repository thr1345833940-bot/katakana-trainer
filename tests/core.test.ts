import { restoreStudySelection } from '../src/shadowing-data';
import { describe, expect, it } from 'vitest';
import { exportVocabulary, importWords, mergeVocabulary, mergeWords } from '../src/import-words';
import { confusedPairs, hiragana, normalizeWord, novelWord, wordLength } from '../src/kana';
import { addPublicCategory, applyPublicCategoryDetails } from '../src/lexicon';
import { byDifficulty, daily, rollup, withinRange } from '../src/metrics';
import { DEFAULT_PREFERENCES, defaultConfig, type Config, type Lexicon, type Observation } from '../src/model';
import { SmartVocabulary } from '../src/smart-vocabulary';
import { latestMark } from '../src/marks';
import { makeBackup, readBackup } from '../src/storage';
import { Deck, fillCards, itemWeight, Knowledge, makePools, newRun, nextSource, phasesFor, responseTarget, setupProblem } from '../src/training';

const lexicon: Lexicon = { words: ['カメラ', 'ネットワーク', 'ヌードル', 'モジュール'], excluded: ['ピャミネ'], updated: '2026-11-29', counts: {} };
const library = { id: 'lib', name: '読書', words: ['システム', 'ガイド', 'パイプ'], updatedAt: 0 };
const time = Date.now();
const base = { id: 'e', runId: 'run', at: time, day: '2026-11-30', device: '手机' as const };
const sample: Extract<Observation, { type: 'answer' }> = {
  ...base, device: '手机', type: 'answer', mode: 'kana', item: 'ヌ', kind: 'kana', source: 'kana',
  hit: false, ms: 850, input: '触屏', familiar: false, confusions: [['ヌ', 'ス']],
};

function seeded(seed: number) {
  let state = seed;
  return () => ((state = (1664525 * state + 1013904223) >>> 0) / 2 ** 32);
}

describe('word normalization and import', () => {
  it('normalizes half-width kana, dakuten, long marks and middle dot', () => {
    expect(normalizeWord(' ｳﾞｧｰｼﾞﾆｱ･ｼﾃｨ ')).toBe('ヴァージニア・シティ');
    expect(hiragana('ヴァージニア・シティ')).toBe('ゔぁーじにあ・してぃ');
    expect(wordLength('ア・イ')).toBe(2);
    expect(normalizeWord('カー'.repeat(21))).toBe(null);
  });

  it('extracts text segments and counts normalized duplicates', () => {
    expect(importWords('ｻｰﾊﾞｰがサーバーを管理。ﾃﾞｰﾀ･ｾﾝﾀｰ、ッ、ー', 'text')).toEqual({
      words: ['サーバー', 'データ・センター', 'ッ'], duplicates: 1, invalid: 1, limit: false,
    });
  });

  it('supports quoted CSV and validates strict lists and JSON', () => {
    expect(importWords('word,note\r\n"ｶﾒﾗ","a,b"\n"パソコン","a\nb"', 'csv').words).toEqual(['カメラ', 'パソコン']);
    expect(() => importWords('"カメラ', 'csv')).toThrow('未闭合');
    expect(importWords('ｶﾒﾗ\n カメラ\nhello', 'list').duplicates).toBe(1);
    const parsed = importWords('{"words":["カメラ",{"word":"ﾊﾟｿｺﾝ"},42]}', 'json');
    expect(parsed.words).toEqual(['カメラ', 'パソコン']);
    expect(parsed.invalid).toBe(1);
    expect(mergeWords(parsed.words, ['カメラ', 'サーバー'])).toEqual(['カメラ', 'パソコン', 'サーバー']);
  });
});

it('round-trips meanings and IPA and rejects an English origin with an omitted IPA field', () => {
  const origin = { language: 'en', word: 'cache', ipa: '/kæʃ/' };
  const wordlist = {
    format: 'katakana-trainer-wordlist', version: 1, name: '软件',
    words: [
      { word: 'ｷｬｯｼｭ', meanings: ['缓存'], origins: [{ ...origin, ipa: null }] },
      { word: 'キャッシュ', meanings: [], origins: [origin] },
    ],
  };
  const parsed = importWords(JSON.stringify(wordlist), 'json');
  expect(parsed).toMatchObject({ name: '软件', words: ['キャッシュ'], duplicates: 1 });
  const merged = mergeVocabulary({ words: ['サーバー', 'キャッシュ'] }, parsed);
  expect(exportVocabulary('软件', merged).words).toEqual([
    { word: 'サーバー', meanings: [], origins: [] },
    { word: 'キャッシュ', meanings: ['缓存'], origins: [origin] },
  ]);
  const missingIpa = { ...wordlist, words: [{ ...wordlist.words[0], origins: [{ language: 'en', word: 'cache' }] }] };
  expect(() => importWords(JSON.stringify(missingIpa), 'json')).toThrow('英语 IPA');
});

describe('training schedule', () => {
  it('adds a public category without counting overlapping words twice or changing their original category', () => {
    const corpus = structuredClone(lexicon);
    corpus.details = { 'カメラ': { category: '常用', meanings: [['camera']], chineseMeanings: ['相机'],
      origins: [{ language: 'eng', word: 'camera', ipa: null }] } };
    corpus.counts = { '常用': 1 };
    addPublicCategory(corpus, 'IT技术', ['ｶﾒﾗ', 'カメラ', 'ピャミネ', 'バイナリ', 'invalid']);
    const config = defaultConfig('flash');
    expect(corpus.counts).toEqual({ '常用': 1, 'IT技术': 3 });
    expect(makePools(config, corpus, []).public).toHaveLength(6);
    expect(makePools({ ...config, publicCategory: '常用' }, corpus, []).public).toEqual(['カメラ']);
    expect(makePools({ ...config, publicCategory: 'IT技术' }, corpus, []).public).toEqual(['カメラ', 'ピャミネ', 'バイナリ']);
    expect(corpus.excluded).toEqual([]);
    expect(corpus.details['カメラ'].meanings).toEqual([['camera']]);
    applyPublicCategoryDetails(corpus, 'IT技术', {
      'カメラ': { chineseMeanings: ['摄像装置 [g]'], origins: [{ language: 'en', word: 'camera', ipa: '/ˈkæmərə/' }] },
      'バイナリ': { chineseMeanings: ['二进制'], meanings: [['binary']] },
      'オフィス': { chineseMeanings: ['办公室'] },
    });
    expect(corpus.details['カメラ']).toMatchObject({ chineseMeanings: ['相机'],
      origins: [{ language: 'eng', word: 'camera', ipa: '/ˈkæmərə/' }] });
    expect(corpus.details['バイナリ']).toEqual({ category: 'IT技术', chineseMeanings: ['二进制'], meanings: [['binary']] });
    expect(corpus.details['オフィス']).toBeUndefined();
  });

  it('uses each exact public/custom ratio per four real draws', () => {
    for (const ratio of [0, 25, 50, 75, 100] as const) {
      const run = newRun('flash', { ...defaultConfig('flash'), ratio });
      const random = seeded(8);
      for (let i = 0; i < 8; i += 1) {
        const block = Array.from({ length: 4 }, () => nextSource(run, random));
        expect(block.filter((input) => input === 'custom')).toHaveLength(ratio / 25);
      }
    }
  });

  it('deduplicates selected libraries and requires both requested sources to be usable', () => {
    const config = { ...defaultConfig('flash'), ratio: 50 as const, libraryIds: ['lib', 'lib2'] };
    const pools = makePools(config, lexicon, [library, { ...library, id: 'lib2' }]);
    expect(pools.custom).toHaveLength(3);
    expect(setupProblem('flash', config, pools)).toBe('');
    expect(setupProblem('flow', config, { ...pools, custom: [] })).toContain('专项词库');
    expect(setupProblem('word', { ...config, wordMix: 'novel', maxLength: 2 }, pools)).toContain('至少需要 3');
  });

  it('schedules entirely custom words when their share is 100%', () => {
    const config = { ...defaultConfig('flow'), ratio: 100 as const, libraryIds: [library.id] };
    const pools = makePools(config, lexicon, [library]);
    const run = newRun('flow', config);
    const deck = new Deck(pools, new Knowledge(), seeded(31));
    fillCards(run, deck, 'flow');
    expect(run.cards).toHaveLength(8);
    expect(run.cards.every((card) => card.source === 'custom' && library.words.includes(card.item))).toBe(true);
    expect(run.cards.slice(0, 3).map((card) => card.item)).toEqual(expect.arrayContaining(library.words));
    for (let cursor = 1; cursor < 500; cursor += 1) {
      run.cursor = cursor;
      fillCards(run, deck, 'flow');
    }
    expect(run.cards.length).toBeLessThan(110);
    expect(run.sequenceStart).toBeGreaterThan(0);
  });

  it('boosts recent errors, slower correct responses, marks and words containing weak characters', () => {
    const knowledge = new Knowledge([
      sample,
      { ...sample, item: 'メ', hit: true, ms: 2400, confusions: [] },
      { ...sample, type: 'mark', mode: 'flash', item: 'サーバー', kind: 'real', source: 'public' },
    ]);
    expect(itemWeight('ヌ', 'kana', knowledge)).toBeGreaterThan(itemWeight('オ', 'kana', knowledge));
    expect(itemWeight('メ', 'kana', knowledge)).toBeGreaterThan(itemWeight('オ', 'kana', knowledge));
    expect(itemWeight('ヌードル', 'real', knowledge)).toBeGreaterThan(itemWeight('ネットワーク', 'real', knowledge));
    expect(itemWeight('サーバー', 'real', knowledge)).toBeGreaterThan(1);
    expect(knowledge.confusions.get('ヌ→ス')).toBe(1);
    expect(confusedPairs('メルノシアン', 'めるのつあん')).toEqual([['シ', 'ツ']]);
  });

  it('revisits an eligible marked word in a large same-source pool', () => {
    const many = Array.from({ length: 350 }, (_, index) =>
      'ア' + String.fromCharCode(0x30a2 + (index % 42)) + String.fromCharCode(0x30a2 + Math.floor(index / 42)));
    const marked = many[0];
    const knowledge = new Knowledge([{ ...sample, type: 'mark', mode: 'flash', item: marked, kind: 'real', source: 'public' }]);
    const config = defaultConfig('flash');
    const pools = { public: many, custom: [], known: new Set(many) };
    const count = (index: Knowledge) => {
      const deck = new Deck(pools, index, seeded(13));
      const run = newRun('flash', config);
      return Array.from({ length: 400 }, () => deck.draw(run)).filter((card) => card.item === marked).length;
    };
    expect(count(knowledge)).toBeGreaterThan(count(new Knowledge()) + 20);
  });

  it('uses 20% novel cards in blend and does not spend a real-word slot on them', () => {
    const config = { ...defaultConfig('word'), minLength: 3, ratio: 50 as const, wordMix: 'blend' as const, libraryIds: ['lib'] };
    const pools = makePools(config, lexicon, [library]);
    const deck = new Deck(pools, new Knowledge(), seeded(32));
    const run = newRun('word', config);
    const draws = Array.from({ length: 10 }, () => deck.draw(run));
    expect(draws.filter((card) => card.kind === 'novel')).toHaveLength(2);
    expect(draws.filter((card) => card.source === 'public')).toHaveLength(4);
    expect(draws.filter((card) => card.source === 'custom')).toHaveLength(4);
    expect(draws.every((card) => new Set(card.options).size === 4 && card.options?.includes(card.correct!))).toBe(true);
  });

  it('generates pronounceable combinations with exact length and skips attested spellings', () => {
    const random = seeded(123);
    const first = novelWord(9, new Set(), seeded(5));
    expect(novelWord(9, new Set([first]), seeded(5))).not.toBe(first);
    for (let i = 3; i <= 40; i += 1) {
      const word = novelWord(i, new Set(), random);
      expect(word).toHaveLength(i);
      expect(word).not.toMatch(/^[ンーッ]|[ンーッ]{2}|ッ$/u);
    }
    expect(() => novelWord(2, new Set())).toThrow();
  });

  it('keeps the requested plan totals, including an untimed repeating twenty-minute plan', () => {
    for (const minutes of [0, 5, 10, 20, 30] as const) {
      const phases = phasesFor('mixed', minutes);
      expect(phases.map((phase) => phase.mode)).toEqual(['kana', 'contrast', 'flash', 'word', 'flow', 'word']);
      expect(phases.reduce((sum, phase) => sum + phase.seconds, 0)).toBe((minutes || 20) * 60);
      expect(phases[3].novel).toBe(true);
    }
  });
});

describe('statistics and backup', () => {
  it('counts exposures, actual attempts and correct response times separately', () => {
    const events: Observation[] = [
      { ...sample, type: 'show', mode: 'flash', item: 'ガイド', kind: 'real', source: 'custom' },
      sample,
      { ...sample, mode: 'word', hit: true, ms: 1250, item: 'システム', kind: 'real' },
      { ...sample, type: 'time', ms: 3600 },
    ];
    expect(rollup(events)).toEqual({ ms: 3600, shown: 1, answered: 2, correct: 1, correctMs: [1250] });
    expect(byDifficulty([events[2] as typeof sample])[1].answered).toBe(1);
    const history = daily(events, 3, new Date(2026, 10, 30, 12));
    expect(history.map((day) => day.shown)).toEqual([0, 0, 1]);
  });

  it('round-trips a full snapshot and rejects bad schemas and duplicate IDs', () => {
    const snapshot = {
      preferences: DEFAULT_PREFERENCES, libraries: [library], events: [sample],
      run: newRun('kana', defaultConfig('kana')),
    };
    expect(readBackup(JSON.stringify(makeBackup(snapshot)))).toEqual(snapshot);
    expect(() => readBackup(JSON.stringify({ ...makeBackup(snapshot), events: [sample, sample] }))).toThrow('备份内容');
    expect(() => readBackup('{"version":9}')).toThrow();
  });

  it('filters the shared date ranges by local training day', () => {
    const now = new Date(2026, 10, 30, 12);
    const recent = { ...sample, day: '2026-11-25' };
    const old = { ...sample, id: 'old', day: '2026-10-01' };
    const today = { ...sample, id: 'today', day: '2026-11-30' };
    expect(withinRange([recent, old, today], 'today', now)).toEqual([today]);
    expect(withinRange([recent, old, today], 'week', now)).toEqual([recent, today]);
    expect(withinRange([recent, old, today], 'month', now)).toEqual([recent, today]);
    expect(withinRange([recent, old, today], 'all', now)).toHaveLength(3);
  });

  it('builds reliable smart vocabulary from tests, confirmed reading time limits, and current mark revisions', () => {
    const event = (id: string, patch: Partial<Observation>): Observation => ({ ...sample, id, ...patch } as Observation);
    const slowTarget = responseTarget('ネットワーク', 'real');
    const events: Observation[] = [
      event('camera-wrong-1', { type: 'answer', mode: 'word', item: 'カメラ', kind: 'real', source: 'public', hit: false, confusions: [] }),
      event('camera-wrong-2', { type: 'answer', mode: 'word', item: 'カメラ', kind: 'real', source: 'public', hit: false, confusions: [] }),
      event('camera-right-1', { type: 'answer', mode: 'word', item: 'カメラ', kind: 'real', source: 'public', hit: true, ms: 4000, confusions: [] }),
      event('camera-right-2', { type: 'answer', mode: 'word', item: 'カメラ', kind: 'real', source: 'public', hit: true, ms: 4500, confusions: [] }),
      event('slow-right-1', { type: 'answer', mode: 'word', item: 'ネットワーク', kind: 'real', source: 'public', hit: true, ms: slowTarget * 1.5, confusions: [] }),
      event('slow-right-2', { type: 'answer', mode: 'word', item: 'ネットワーク', kind: 'real', source: 'public', hit: true, ms: slowTarget * 1.4, confusions: [] }),
      event('camera-flash-1', { type: 'flash', mode: 'flash', item: 'カメラ', kind: 'real', source: 'public', result: 'timeout', ms: 1000, targetMs: 1000 }),
      event('camera-flash-2', { type: 'flash', mode: 'flash', item: 'カメラ', kind: 'real', source: 'public', result: 'timeout', ms: 1000, targetMs: 1000 }),
      event('camera-flash-old', { type: 'flash', mode: 'flash', item: 'ヌードル', kind: 'real', source: 'public', result: 'timeout', ms: 1000 }),
      event('camera-show', { type: 'show', mode: 'flow', item: 'カメラ', kind: 'real', source: 'public' }),
      event('system-show', { type: 'show', mode: 'flash', item: 'システム', kind: 'real', source: 'custom' }),
      event('mark-cancelled', { type: 'mark', mode: 'flash', item: 'カメラ', kind: 'real', source: 'public', markRevision: 2, marked: false }),
      event('stale-mark', { type: 'mark', mode: 'flow', item: 'カメラ', kind: 'real', source: 'custom', markRevision: 1, marked: true }),
    ];
    const smart = new SmartVocabulary(events, lexicon, [library]);
    expect(smart.entries('errors').map(entry => entry.word)).toContain('カメラ');
    expect(smart.entries('slow').map(entry => entry.word)).toContain('ネットワーク');
    expect(smart.entries('timeouts').map(entry => entry.word)).toContain('カメラ');
    expect(smart.entries('timeouts').map(entry => entry.word)).not.toContain('ヌードル');
    expect(smart.entries('marked').map(entry => entry.word)).not.toContain('カメラ');
    expect(smart.entries('unseen', { type: 'library', id: 'lib' }).map(entry => entry.word)).toEqual(['ガイド', 'パイプ']);
    expect(smart.entries('untested', { type: 'library', id: 'lib' }).map(entry => entry.word)).toEqual(['ガイド', 'システム', 'パイプ']);
    const mergedConfig: Config = { ...defaultConfig('flash'), ratio: 100, smartSources: ['errors', 'slow'] };
    const pools = makePools(mergedConfig, { ...lexicon, words: ['カメラ', 'ネットワーク'] }, [], undefined, smart.words(mergedConfig));
    expect(pools.custom.filter(word => word === 'カメラ')).toHaveLength(1);
    expect(pools.public).not.toContain('カメラ');
  });

  it('treats a cancellation as current even when a stale mark arrives from another device', () => {
    const marked = { ...sample, type: 'mark' as const, markRevision: 4, marked: true };
    const cancelled = { ...sample, id: 'cancel', type: 'mark' as const, markRevision: 5, marked: false };
    expect(latestMark(cancelled, marked)).toBe(cancelled);
    expect(latestMark(marked, cancelled)).toBe(cancelled);
  });
});

it.each([[0, 1], [1, 1], [2, 2], [5, 5], [10, 10], [null, null]])(
  'restores old study mode and repeat setting %s as total %s',
  (repeats, totalPlays) => {
    const settings = { speed: 1, intervalSec: 2, continuous: true };
    const restored = restoreStudySelection({ key: 'entry', mode: 'learn', playback: { ...settings, repeats } });
    expect(restored).toEqual({ key: 'entry', mode: 'shadow', playback: { ...settings, totalPlays } });
    expect(restoreStudySelection(restored)).toEqual(restored);
  },
);
