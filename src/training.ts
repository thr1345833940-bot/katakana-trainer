import {
  emptyTotals, MAX_WORD_LENGTH, type Card, type Config, type Drill, type Kind, type Lexicon, type Library,
  type Mode, type Observation, type Phase, type RunState, type Source,
} from './model';
import { BASIC, CHARACTERS, CONFUSION_GROUPS, confusionAlternatives, hiragana, novelWord, wordLength } from './kana';
import { latestMark, type MarkEvent } from './marks';

type Random = () => number;
interface ItemKnowledge {
  shown: number;
  answered: number;
  correct: number;
  slow: number;
  marked: boolean;
  errors: number;
  lastSeen: number;
  lastError: number;
}
const fresh = (): ItemKnowledge => ({
  shown: 0, answered: 0, correct: 0, slow: 0, marked: false, errors: 0, lastSeen: 0, lastError: 0,
});
const keyFor = (item: string, kind: Kind) => kind + ':' + item;
const SLOW_THRESHOLD = { kana: 950, contrast: 950, word: 900 };

export function responseTarget(item: string, kind: Kind, mode: Drill = 'word') {
  return (SLOW_THRESHOLD[mode as keyof typeof SLOW_THRESHOLD] ?? 950) + (kind === 'kana' ? 0 : 165 * wordLength(item));
}

export class Knowledge {
  private items = new Map<string, ItemKnowledge>();
  private marks = new Map<string, MarkEvent>();
  private lastWeak = new Map<string, { item: string; kind: Kind; at: number }>();
  readonly confusions = new Map<string, number>();

  constructor(events: readonly Observation[] = []) {
    for (const event of events) this.add(event);
  }

  get(item: string, kind: Kind) {
    return this.items.get(keyFor(item, kind));
  }

  markFor(item: string, kind: Kind = 'real') {
    return this.marks.get(keyFor(item, kind));
  }

  weak(kind: Kind) {
    return [...this.lastWeak.values()].reverse().filter((record) => record.kind === kind);
  }

  add(event: Observation) {
    if (event.type === 'time' || event.type === 'flash') return;
    const key = keyFor(event.item, event.kind);
    const record = this.items.get(key) ?? fresh();
    this.items.set(key, record);
    if (event.type === 'show') {
      record.shown += 1;
      record.lastSeen = Math.max(record.lastSeen, event.at);
      return;
    }
    if (event.type === 'mark') {
      const mark = latestMark(this.marks.get(key), event);
      this.marks.set(key, mark);
      record.marked = mark.marked !== false;
      if (record.marked) this.rememberWeak(key, mark);
      else if (!record.errors && !record.slow) this.lastWeak.delete(key);
      return;
    }
    record.answered += 1;
    if (event.hit) {
      record.correct += 1;
      const baseline = responseTarget(event.item, event.kind, event.mode);
      const excess = Math.min(3, Math.max(0, event.ms / baseline - 1));
      record.slow = record.correct === 1 ? excess : record.slow * 0.7 + excess * 0.3;
      if (excess > 0.25) this.rememberWeak(key, event);
      return;
    }
    record.errors += 1;
    record.lastError = Math.max(record.lastError, event.at);
    this.rememberWeak(key, event);
    for (const [expected, chosen] of event.confusions) {
      const pair = expected + '→' + chosen;
      this.confusions.set(pair, (this.confusions.get(pair) ?? 0) + 1);
    }
  }

  private rememberWeak(key: string, event: Extract<Observation, { type: 'answer' | 'mark' }>) {
    const existing = this.lastWeak.get(key);
    if (existing && existing.at > event.at) return;
    this.lastWeak.delete(key);
    this.lastWeak.set(key, { item: event.item, kind: event.kind, at: event.at });
    if (this.lastWeak.size > 128) {
      const oldest = this.lastWeak.keys().next();
      if (!oldest.done) this.lastWeak.delete(oldest.value);
    }
  }
}

const PLAN: readonly Phase[] = [
  { mode: 'kana', seconds: 120 },
  { mode: 'contrast', seconds: 180 },
  { mode: 'flash', seconds: 360 },
  { mode: 'word', seconds: 240, novel: true },
  { mode: 'flow', seconds: 180 },
  { mode: 'word', seconds: 120 },
];

export function phasesFor(mode: Mode, minutes: Config['minutes']): Phase[] {
  if (mode !== 'mixed') return [{ mode, seconds: minutes * 60 }];
  const scale = (minutes || 20) / 20;
  return PLAN.map((phase) => ({ ...phase, seconds: phase.seconds * scale }));
}

export function phaseFor(run: RunState) {
  const phases = phasesFor(run.mode, run.config.minutes);
  return phases[run.phaseIndex % phases.length];
}

export function newRun(mode: Mode, config: Config, tempWords?: string[], tempDetails?: RunState['tempDetails']): RunState {
  return {
    id: crypto.randomUUID(), mode, config, tempWords, tempDetails, elapsedMs: 0, phaseIndex: 0,
    shownThrough: -1, cursor: 0, sequenceStart: 0, cards: [], generated: 0,
    sourceBlock: [], totals: emptyTotals(), stepMs: 0,
  };
}

export interface Pools {
  public: string[];
  custom: string[];
  known: Pick<ReadonlySet<string>, 'has'>;
}

const corpusIndex = new WeakMap<Lexicon, ReadonlySet<string>>();

export function publicCategoryWords(lexicon: Lexicon, category?: string) {
  if (!category) return lexicon.words;
  return lexicon.categoryWords?.[category] ?? lexicon.words.filter(word => lexicon.details?.[word]?.category === category);
}

export function makePools(config: Config, lexicon: Lexicon, libraries: readonly Library[], temp?: string[], smart: readonly string[] = []): Pools {
  const personal = libraries.filter(library => config.libraryIds.includes(library.id)).flatMap(library => library.words);
  const custom = temp ?? [...new Set([...personal, ...smart])];
  const eligible = (word: string) => {
    const size = wordLength(word);
    return size >= config.minLength && size <= config.maxLength;
  };
  let corpus = corpusIndex.get(lexicon);
  if (!corpus) {
    corpus = new Set([...lexicon.words, ...lexicon.excluded]);
    corpusIndex.set(lexicon, corpus);
  }
  const customIndex = new Set(custom);
  const publicWords = publicCategoryWords(lexicon, config.publicCategory);
  return {
    public: publicWords.filter(word => eligible(word) && (config.ratio === 0 || !customIndex.has(word))),
    custom: custom.filter(eligible),
    known: { has: (word) => corpus.has(word) || customIndex.has(word) },
  };
}

export function setupProblem(mode: Mode, config: Config, pools: Pools) {
  if (mode === 'kana' || mode === 'contrast') return '';
  if (!Number.isInteger(config.minLength) || !Number.isInteger(config.maxLength) ||
      config.minLength < 1 || config.maxLength > MAX_WORD_LENGTH)
    return '词长需为 1 至 40 之间的整数。';
  if (config.minLength > config.maxLength) return '最短词长不能超过最长词长。';
  const allowNovel = mode === 'word' || mode === 'mixed';
  if (allowNovel && (mode === 'mixed' || config.wordMix !== 'real') && config.maxLength < 3)
    return '陌生组合至少需要 3 个字符，请提高最长词长。';
  if (mode === 'word' && config.wordMix === 'novel') return '';
  if (config.ratio > 0 && !pools.custom.length) return '专项词库没有符合词长范围的词。请选择词库或调整范围与比例。';
  if (config.publicCategory && !pools.public.length) return '所选分类没有符合条件的词。请调整词长或更换分类。';
  if (config.ratio < 100 && !pools.public.length) return '公共词库没有符合词长范围的词。请调整范围或所占比例。';
  return '';
}

function randomItem<T>(pool: readonly T[], random: Random) {
  return pool[Math.floor(random() * pool.length)];
}

function shuffle<T>(items: readonly T[], random: Random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function nextSource(run: RunState, random = Math.random): 'public' | 'custom' {
  if (!run.sourceBlock.length) {
    const count = run.config.ratio / 25;
    run.sourceBlock = shuffle(Array.from({ length: 4 }, (_, i) => i < count ? 'custom' : 'public'), random);
  }
  return run.sourceBlock.shift() as 'public' | 'custom';
}

export function itemWeight(item: string, kind: Kind, knowledge: Knowledge, now = Date.now()) {
  const record = knowledge.get(item, kind);
  const mistakes = record ? record.errors / (record.answered + 2) : 0;
  const shortTerm = record && record.lastError && now - record.lastError < 1000 * 60 * 25 ? 1.25 : 0;
  let weight = 1 + mistakes * 5 + (record?.slow ?? 0) * 1.5 + shortTerm + (record?.marked ? 2.5 : 0);
  if (kind !== 'kana') {
    let letters = 0;
    let weakLetters = 0;
    let weakest = 0;
    for (const char of item) {
      const stats = knowledge.get(char, 'kana');
      if (stats?.answered) {
        letters += 1;
        const penalty = stats.errors / (stats.answered + 2) + stats.slow * 0.20;
        weakLetters += penalty;
        weakest = Math.max(weakest, penalty);
      }
    }
    if (letters) weight += 2 * (weakLetters / letters + weakest);
  }
  return weight;
}

function weighted(pool: readonly string[], kind: Kind, knowledge: Knowledge, random: Random) {
  const weights = pool.map((word) => itemWeight(word, kind, knowledge));
  let threshold = random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i += 1) {
    threshold -= weights[i];
    if (threshold < 0) return pool[i];
  }
  return pool[pool.length - 1];
}

function pick(pool: readonly string[], membership: ReadonlySet<string>, kind: Kind,
              knowledge: Knowledge, recent: readonly string[], random: Random) {
  if (!pool.length) throw new Error('当前词库没有可训练的内容。');
  const short = recent.slice(-Math.min(5, pool.length - 1));
  const avoid = new Set(pool.length > 1 ? short : []);
  const sample = pool.length <= 96 ? [...pool] : [...new Set(
    Array.from({ length: 72 }, () => randomItem(pool, random)))];
  const candidates = sample.filter((word) => !avoid.has(word));
  if (!candidates.length) {
    const available = pool.filter((word) => !avoid.has(word));
    return randomItem(available.length ? available : pool, random);
  }
  const roll = random();
  const freshWords = roll < 0.20 ? candidates.filter((word) => !knowledge.get(word, kind)?.shown) : [];
  if (freshWords.length) return randomItem(freshWords, random);
  if (roll < 0.32) return randomItem(candidates, random);
  const weak = knowledge.weak(kind).filter(({ item }) => membership.has(item) && !avoid.has(item));
  const review = weak.slice(0, 24).map(({ item }) => item);
  if (roll < 0.47 && review.length) return weighted(review.slice(0, 5), kind, knowledge, random);
  return weighted([...new Set([...candidates, ...review])], kind, knowledge, random);
}

function knownSimilar(target: string, knowledge: Knowledge) {
  return [...knowledge.confusions.entries()]
    .filter(([key]) => key.startsWith(target + '→') || key.endsWith('→' + target))
    .sort((a, b) => b[1] - a[1])
    .map(([pair]) => pair.split('→').find((char) => char !== target)!)
    .filter((char) => CHARACTERS.includes(char));
}

function kanaOptions(item: string, knowledge: Knowledge, random: Random) {
  const learned = knownSimilar(item, knowledge);
  const fallback = shuffle(CHARACTERS.filter((char) => char !== item && char.length === item.length), random);
  const choices = [...new Set([...learned, ...confusionAlternatives(item), ...fallback])].slice(0, 3);
  return shuffle([item, ...choices], random).map(hiragana);
}

function wordOptions(word: string, knowledge: Knowledge, random: Random) {
  const choices = new Set([word]);
  const letters = [...word];
  const positions = shuffle(letters.flatMap((char, index) => /[ァ-ヺ]/u.test(char) ? [index] : []), random);
  const replace = (index: number, char: string) => letters.map((value, i) => i === index ? char : value).join('');
  for (const i of positions) {
    const similar = [...knownSimilar(letters[i], knowledge), ...confusionAlternatives(letters[i])];
    for (const char of similar.filter((part) => part.length === 1)) {
      if (choices.size === 4) break;
      choices.add(replace(i, char));
    }
  }
  const alternatives = shuffle(BASIC, random);
  for (let index = 0; index < alternatives.length; index += 1) {
    if (choices.size === 4) break;
    choices.add(replace(positions[index % positions.length], alternatives[index]));
  }
  return shuffle([...choices].map(hiragana), random);
}

export class Deck {
  private readonly membership: Record<'public' | 'custom', ReadonlySet<string>>;

  constructor(private pools: Pools, private knowledge: Knowledge, private random: Random = Math.random) {
    this.membership = { public: new Set(pools.public), custom: new Set(pools.custom) };
  }

  draw(run: RunState): Card {
    const phase = phaseFor(run);
    const recent = run.cards.slice(-6).map((card) => card.item);
    const index = run.generated++;
    const focus = run.config.focusCharacters;
    if (phase.mode === 'kana') {
      const chars = focus?.length ? focus : CHARACTERS;
      const item = pick(chars, new Set(chars), 'kana', this.knowledge, recent, this.random);
      return { item, cue: item, correct: hiragana(item), kind: 'kana', source: 'kana',
        options: kanaOptions(item, this.knowledge, this.random) };
    }
    if (phase.mode === 'contrast') return this.contrastCard(recent, focus);
    const useNovel = phase.mode === 'word' && (phase.novel || run.config.wordMix === 'novel' ||
      (run.config.wordMix === 'blend' && index % 5 === 4));
    const source = useNovel ? 'novel' : nextSource(run, this.random);
    const min = Math.max(3, run.config.minLength);
    const max = run.config.maxLength;
    const actualLength = min + Math.floor(this.random() * (max - min + 1));
    const item = source === 'novel'
      ? novelWord(actualLength, { has: (word) => recent.includes(word) || this.pools.known.has(word) }, this.random)
      : pick(this.pools[source], this.membership[source], 'real', this.knowledge, recent, this.random);
    if (phase.mode !== 'word') return { item, cue: item, source, kind: 'real' };
    return { item, cue: item, source, kind: useNovel ? 'novel' : 'real',
      options: wordOptions(item, this.knowledge, this.random), correct: hiragana(item) };
  }

  private contrastCard(recent: readonly string[], focus?: string[]): Card {
    const learned = [...this.knowledge.confusions.entries()]
      .sort((a, b) => b[1] - a[1]).slice(0, 12)
      .map(([pair]) => pair.split('→'))
      .filter((parts) => parts.every((char) => CHARACTERS.includes(char)));
    const classic = CONFUSION_GROUPS.map((group) => [...group]);
    if (focus && focus.length > 1) {
      const item = pick(focus, new Set(focus), 'kana', this.knowledge, recent, this.random);
      const options = shuffle([item, ...shuffle(focus.filter(char => char !== item), this.random).slice(0, 3)], this.random);
      return { item, cue: hiragana(item), correct: item, kind: 'kana', source: 'kana', options };
    }
    const groups = learned.length && this.random() < 0.55 ? [...learned, ...classic] : classic;
    const chars = [...new Set(groups.flat())];
    const item = pick(chars, new Set(chars), 'kana', this.knowledge, recent, this.random);
    const options = shuffle([...new Set(groups.filter((group) => group.includes(item)).flat())].slice(0, 4), this.random);
    return { item, cue: hiragana(item), correct: item, kind: 'kana', source: 'kana', options };
  }
}

export function fillCards(run: RunState, deck: Deck, mode: Drill) {
  const ahead = mode === 'flow' ? 7 : 0;
  while (run.sequenceStart + run.cards.length <= run.cursor + ahead) {
    run.cards.push(deck.draw(run));
  }
  const trim = Math.min(run.cards.length, run.cursor - run.sequenceStart - 96);
  if (trim > 0) {
    run.cards.splice(0, trim);
    run.sequenceStart += trim;
  }
}

export function currentCard(run: RunState) {
  return run.cards[run.cursor - run.sequenceStart];
}
