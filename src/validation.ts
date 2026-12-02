import { validVocabularyDetails } from './import-words';
import {
  DURATIONS, MODES, RATIOS, SECONDS, THEMES, MAX_WORD_LENGTH, SMART_SOURCES,
  type Config, type Library, type Observation, type Preferences,
} from './model';
import { CHARACTERS, normalizeWord } from './kana';

type ObjectValue = Record<string, unknown>;
export const isObject = (value: unknown): value is ObjectValue => !!value && typeof value === 'object' && !Array.isArray(value);
export const strings = (value: unknown, limit: number): value is string[] =>
  Array.isArray(value) && value.length <= limit && value.every((part) => typeof part === 'string');
export const text = (value: unknown, limit = 100): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
export const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const inRange = (value: unknown, low: number, high: number) => positive(value) && value >= low && value <= high;
export const includes = (list: readonly unknown[], value: unknown) => list.includes(value);
export const validWord = (value: unknown) => typeof value === 'string' && normalizeWord(value) === value;
export const wordList = (value: unknown) => strings(value, 20_000) && value.every(validWord) && new Set(value).size === value.length;

function validScope(value: unknown) {
  if (!isObject(value)) return false;
  if (value.type === 'public') return Object.keys(value).every(key => key === 'type' || key === 'category') &&
    (value.category === undefined || text(value.category));
  return value.type === 'library' && Object.keys(value).every(key => key === 'type' || key === 'id') && text(value.id);
}

export function validConfig(value: unknown): value is Config {
  if (!isObject(value)) return false;
  return includes(DURATIONS, value.minutes) && includes(SECONDS, value.seconds) &&
    count(value.minLength) && count(value.maxLength) && value.minLength >= 1 && value.maxLength <= MAX_WORD_LENGTH &&
    value.minLength <= value.maxLength && includes(RATIOS, value.ratio) && strings(value.libraryIds, 500) &&
    (value.smartSources === undefined || (strings(value.smartSources, SMART_SOURCES.length) &&
      value.smartSources.every(source => includes(SMART_SOURCES, source)) &&
      new Set(value.smartSources).size === value.smartSources.length)) &&
    (value.untrainedScope === undefined || validScope(value.untrainedScope)) &&
    (value.focusCharacters === undefined || (strings(value.focusCharacters, CHARACTERS.length) &&
      value.focusCharacters.every(char => CHARACTERS.includes(char)) &&
      new Set(value.focusCharacters).size === value.focusCharacters.length)) &&
    includes(['real', 'novel', 'blend'], value.wordMix) && includes(['horizontal', 'vertical'], value.direction) &&
    includes(['sans', 'serif'], value.font) && inRange(value.size, 24, 116) && inRange(value.lineGap, 8, 80) &&
    includes([3, 5, 7], value.density) &&
    (value.publicCategory === undefined ||
      (text(value.publicCategory) && value.ratio === 0 && value.wordMix === 'real'));
}

export function validPreferences(value: unknown): value is Preferences {
  return isObject(value) && includes(THEMES, value.theme) && includes(MODES, value.lastMode) &&
    (value.flashAutoSpeech === undefined || typeof value.flashAutoSpeech === 'boolean') &&
    (value.flowAutoSpeech === undefined || typeof value.flowAutoSpeech === 'boolean') &&
    isObject(value.configs) && Object.entries(value.configs).every(([mode, config]) =>
      includes(MODES, mode) && validConfig(config));
}

export function validLibrary(value: unknown): value is Library {
  return isObject(value) && text(value.id) && text(value.name, 80) && wordList(value.words) && validVocabularyDetails(value.details, value.words) && count(value.updatedAt);
}

export const kinds = ['kana', 'real', 'novel'];
export const sources = ['public', 'custom', 'novel', 'kana'];

export function validEvent(value: unknown): value is Observation {
  if (!isObject(value) || !text(value.id) || !text(value.runId) || !count(value.at) ||
      typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
      !includes(MODES.slice(0, -1), value.mode) || !includes(['手机', '平板', '电脑'], value.device)) return false;
  if (value.targetMs !== undefined &&
      ((value.type !== 'time' && value.type !== 'flash') || !includes(['flash', 'flow'], value.mode) ||
        typeof value.targetMs !== 'number' || !includes(SECONDS, value.targetMs / 1000))) return false;
  if (value.type !== 'mark' && (value.markRevision !== undefined || value.marked !== undefined)) return false;
  if (value.sessionMode !== undefined && (value.type !== 'time' || !includes(MODES, value.sessionMode))) return false;
  if (value.type === 'time') return positive(value.ms);
  if (!validWord(value.item) || !includes(kinds, value.kind) || !includes(sources, value.source)) return false;
  if (value.type === 'show') return true;
  if (value.type === 'mark') return (value.markRevision === undefined && value.marked === undefined) ||
    (value.kind === 'real' && count(value.markRevision) && value.markRevision > 0 && typeof value.marked === 'boolean');
  if (value.type === 'flash') return value.mode === 'flash' && value.kind === 'real' &&
    includes(['public', 'custom'], value.source) && includes(['recognized', 'timeout'], value.result) && positive(value.ms);
  return value.type === 'answer' && typeof value.hit === 'boolean' && positive(value.ms) &&
    typeof value.familiar === 'boolean' && includes(['触屏', '键盘', '鼠标', '其他'], value.input) &&
    Array.isArray(value.confusions) && value.confusions.length <= MAX_WORD_LENGTH &&
    value.confusions.every((pair: unknown) => strings(pair, 2) && pair.length === 2 && pair.every(validWord));
}
