export const MODES = ['flash', 'flow', 'kana', 'contrast', 'word', 'mixed'] as const;
export type Mode = typeof MODES[number];
export type Drill = Exclude<Mode, 'mixed'>;
export type Kind = 'kana' | 'real' | 'novel';
export type Source = 'public' | 'custom' | 'novel' | 'kana';
export type Device = '手机' | '平板' | '电脑';
export type Input = '触屏' | '键盘' | '鼠标' | '其他';
export const SECONDS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 5] as const;
export const RATIOS = [0, 25, 50, 75, 100] as const;
export const DURATIONS = [5, 10, 20, 30, 0] as const;
export const MAX_WORD_LENGTH = 40;
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = typeof THEMES[number];
export const SMART_SOURCES = ['marked', 'errors', 'slow', 'timeouts', 'unseen', 'untested'] as const;
export type SmartSource = typeof SMART_SOURCES[number];
export type UntrainedScope = { type: 'public'; category?: string } | { type: 'library'; id: string };
export type SpeechSetting = 'flashAutoSpeech' | 'flowAutoSpeech';

export const MODE_INFO: Record<Mode, { label: string; description: string }> = {
  flash: { label: '连续闪读', description: '认出就点下一个，超时显示词义' },
  flow: { label: '片假名跑步机', description: '跟随滚动视线，提前看到下一词' },
  kana: { label: '单字符识别', description: '快速匹配假名和对应读音' },
  contrast: { label: '相似字形辨别', description: '集中练习 シ／ツ、ソ／ン 等字形' },
  word: { label: '单词识别测试', description: '选择读音，练习陌生组合解码' },
  mixed: { label: '综合训练', description: '按时间自动切换六个训练环节' },
};

export interface Config {
  minutes: typeof DURATIONS[number];
  seconds: typeof SECONDS[number];
  minLength: number;
  maxLength: number;
  ratio: typeof RATIOS[number];
  publicCategory?: string;
  libraryIds: string[];
  smartSources?: SmartSource[];
  untrainedScope?: UntrainedScope;
  focusCharacters?: string[];
  wordMix: 'real' | 'novel' | 'blend';
  direction: 'horizontal' | 'vertical';
  font: 'sans' | 'serif';
  size: number;
  lineGap: number;
  density: 3 | 5 | 7;
}

export function defaultConfig(mode: Mode): Config {
  return {
    minutes: mode === 'mixed' ? 20 : 10,
    seconds: 1.5,
    minLength: 2,
    maxLength: 16,
    ratio: 0,
    libraryIds: [],
    wordMix: 'real',
    direction: 'horizontal',
    font: 'sans',
    size: 60,
    lineGap: 24,
    density: 5,
  };
}

export interface Preferences {
  theme: Theme;
  lastMode: Mode;
  configs: Partial<Record<Mode, Config>>;
  flashAutoSpeech?: boolean;
  flowAutoSpeech?: boolean;
}
export const DEFAULT_PREFERENCES: Preferences = { theme: 'system', lastMode: 'flash', configs: {} };

export interface Vocabulary {
  words: string[];
  details?: Record<string, CustomWordDetails>;
}

export interface Library extends Vocabulary {
  id: string;
  name: string;
  updatedAt: number;
}

export interface WordOrigin {
  language: string;
  word?: string;
  ipa?: string | null;
  partial?: boolean;
  wasei?: boolean;
}

export interface CustomWordDetails {
  meanings: string[];
  origins: WordOrigin[];
}

export interface WordDetails {
  category: string;
  meanings?: string[][];
  chineseMeanings?: string[];
  origins?: WordOrigin[];
}

export interface Lexicon {
  words: string[];
  excluded: string[];
  updated: string;
  counts: Record<string, number>;
  details?: Record<string, WordDetails>;
  categoryWords?: Record<string, string[]>;
}

export interface Card {
  item: string;
  kind: Kind;
  source: Source;
  cue: string;
  correct?: string;
  options?: string[];
  familiar?: boolean;
  flashResult?: FlashResult;
  wrongChoice?: string;
}

interface EventBase {
  id: string;
  runId: string;
  at: number;
  day: string;
  mode: Drill;
  device: Device;
}

interface ItemEvent extends EventBase {
  item: string;
  kind: Kind;
  source: Source;
}

export type FlashResult = 'recognized' | 'timeout';

export type Observation =
  | (EventBase & { type: 'time'; ms: number; targetMs?: number; sessionMode?: Mode })
  | (ItemEvent & { type: 'show' })
  | (ItemEvent & { type: 'mark'; markRevision?: number; marked?: boolean })
  | (ItemEvent & { type: 'flash'; result: FlashResult; ms: number; targetMs?: number })
  | (ItemEvent & {
    type: 'answer'; hit: boolean; ms: number; input: Input;
    familiar: boolean; confusions: [string, string][];
  });

export interface Totals {
  shown: number;
  answered: number;
  correct: number;
  correctMs: number[];
  marked: number;
  flashRecognized?: number;
  flashTimeouts?: number;
}

export function emptyTotals(): Totals {
  return { shown: 0, answered: 0, correct: 0, correctMs: [], marked: 0 };
}

export interface Phase {
  mode: Drill;
  seconds: number;
  novel?: boolean;
}

export interface RunState {
  id: string;
  mode: Mode;
  config: Config;
  specialized?: boolean;
  targetWords?: string[];
  tempWords?: string[];
  tempDetails?: Vocabulary['details'];
  tempLibraryId?: string;
  elapsedMs: number;
  phaseIndex: number;
  shownThrough: number;
  sequenceStart: number;
  cursor: number;
  cards: Card[];
  generated: number;
  sourceBlock: Source[];
  totals: Totals;
  stepMs: number;
}

export function isReading(mode: Drill) {
  return mode === 'flash' || mode === 'flow';
}

export function usesWords(mode: Mode) {
  return mode !== 'kana' && mode !== 'contrast';
}

export function localDay(ms = Date.now()) {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((value, index) => String(value).padStart(index ? 2 : 4, '0')).join('-');
}

export function deviceType(): Device {
  if (!matchMedia('(any-pointer: coarse)').matches) return '电脑';
  return Math.min(screen.width, screen.height) < 744 ? '手机' : '平板';
}

export function numberLabel(value: number) {
  return value.toLocaleString('zh-CN');
}

export function durationLabel(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

export function median(samples: readonly number[]): number | null {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function msLabel(value: number | null) {
  if (value == null) return '—';
  return value < 1000 ? Math.round(value) + ' ms' : (value / 1000).toFixed(2) + ' 秒';
}
