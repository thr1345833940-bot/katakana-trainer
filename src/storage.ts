import { validVocabularyDetails } from './import-words';
import {
  DEFAULT_PREFERENCES, DURATIONS, MODES, RATIOS, SECONDS, THEMES, MAX_WORD_LENGTH,
  type Config, type Library, type Observation, type Preferences, type RunState,
} from './model';
import { normalizeWord } from './kana';

export interface Snapshot {
  preferences: Preferences;
  libraries: Library[];
  events: Observation[];
  run: RunState | null;
}

function completed(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('本地保存事务已中断。'));
  });
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class Storage {
  constructor(private db: IDBDatabase) {}

  static async open() {
    const scope = new URL('.', location.href).pathname;
    const request = indexedDB.open('katakana-trainer:' + scope, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('fields');
      request.result.createObjectStore('libraries', { keyPath: 'id' });
      request.result.createObjectStore('events', { keyPath: 'id' });
    };
    const db = await result(request);
    db.onversionchange = () => db.close();
    return new Storage(db);
  }

  async read(): Promise<Snapshot> {
    const tx = this.db.transaction(['fields', 'libraries', 'events']);
    const fields = tx.objectStore('fields');
    const [preferences, libraries, events, run] = await Promise.all([
      result<Preferences | undefined>(fields.get('preferences')),
      result<Library[]>(tx.objectStore('libraries').getAll()),
      result<Observation[]>(tx.objectStore('events').getAll()),
      result<RunState | undefined>(fields.get('run')),
    ]);
    return {
      preferences: preferences ?? DEFAULT_PREFERENCES,
      libraries: libraries.sort((a, b) => b.updatedAt - a.updatedAt),
      events: events.sort((a, b) => a.at - b.at),
      run: run ?? null,
    };
  }

  savePreferences(preferences: Preferences) {
    const tx = this.db.transaction('fields', 'readwrite');
    tx.objectStore('fields').put(preferences, 'preferences');
    return completed(tx);
  }

  saveLibrary(library: Library) {
    const tx = this.db.transaction('libraries', 'readwrite');
    tx.objectStore('libraries').put(library);
    return completed(tx);
  }

  removeLibrary(id: string) {
    const tx = this.db.transaction('libraries', 'readwrite');
    tx.objectStore('libraries').delete(id);
    return completed(tx);
  }

  commit(run: RunState | null, events: Observation[] = []) {
    const tx = this.db.transaction(['fields', 'events'], 'readwrite');
    const store = tx.objectStore('events');
    for (const event of events) store.put(event);
    if (run) tx.objectStore('fields').put(run, 'run');
    else tx.objectStore('fields').delete('run');
    return completed(tx);
  }

  replace(snapshot: Snapshot) {
    const tx = this.db.transaction(['fields', 'libraries', 'events'], 'readwrite');
    const fields = tx.objectStore('fields');
    const libraries = tx.objectStore('libraries');
    const events = tx.objectStore('events');
    fields.clear();
    libraries.clear();
    events.clear();
    fields.put(snapshot.preferences, 'preferences');
    if (snapshot.run) fields.put(snapshot.run, 'run');
    for (const library of snapshot.libraries) libraries.put(library);
    for (const event of snapshot.events) events.put(event);
    return completed(tx);
  }
}

type ObjectValue = Record<string, unknown>;
const isObject = (value: unknown): value is ObjectValue => !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown, limit: number): value is string[] =>
  Array.isArray(value) && value.length <= limit && value.every((part) => typeof part === 'string');
const text = (value: unknown, limit = 100): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const inRange = (value: unknown, low: number, high: number) => positive(value) && value >= low && value <= high;
const includes = (list: readonly unknown[], value: unknown) => list.includes(value);
const validWord = (value: unknown) => typeof value === 'string' && normalizeWord(value) === value;
const wordList = (value: unknown) => strings(value, 20_000) && value.every(validWord) && new Set(value).size === value.length;

function validConfig(value: unknown): value is Config {
  if (!isObject(value)) return false;
  return includes(DURATIONS, value.minutes) && includes(SECONDS, value.seconds) &&
    count(value.minLength) && count(value.maxLength) && value.minLength >= 1 && value.maxLength <= MAX_WORD_LENGTH &&
    value.minLength <= value.maxLength && includes(RATIOS, value.ratio) && strings(value.libraryIds, 500) &&
    includes(['real', 'novel', 'blend'], value.wordMix) && includes(['horizontal', 'vertical'], value.direction) &&
    includes(['sans', 'serif'], value.font) && inRange(value.size, 24, 116) && inRange(value.lineGap, 8, 80) &&
    includes([3, 5, 7], value.density) &&
    (value.publicCategory === undefined ||
      (text(value.publicCategory) && value.ratio === 0 && value.wordMix === 'real'));
}

function validPreferences(value: unknown): value is Preferences {
  return isObject(value) && includes(THEMES, value.theme) && includes(MODES, value.lastMode) &&
    isObject(value.configs) && Object.entries(value.configs).every(([mode, config]) =>
      includes(MODES, mode) && validConfig(config));
}

function validLibrary(value: unknown): value is Library {
  return isObject(value) && text(value.id) && text(value.name, 80) && wordList(value.words) && validVocabularyDetails(value.details, value.words) && count(value.updatedAt);
}

const kinds = ['kana', 'real', 'novel'];
const sources = ['public', 'custom', 'novel', 'kana'];

function validEvent(value: unknown): value is Observation {
  if (!isObject(value) || !text(value.id) || !text(value.runId) || !count(value.at) ||
      typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
      !includes(MODES.slice(0, -1), value.mode) || !includes(['手机', '平板', '电脑'], value.device)) return false;
  if (value.type === 'time') return positive(value.ms);
  if (!validWord(value.item) || !includes(kinds, value.kind) || !includes(sources, value.source)) return false;
  if (value.type === 'show' || value.type === 'mark') return true;
  if (value.type === 'flash') return value.mode === 'flash' && value.kind === 'real' &&
    includes(['public', 'custom'], value.source) && includes(['recognized', 'timeout'], value.result) && positive(value.ms);
  return value.type === 'answer' && typeof value.hit === 'boolean' && positive(value.ms) &&
    typeof value.familiar === 'boolean' && includes(['触屏', '键盘', '鼠标', '其他'], value.input) &&
    Array.isArray(value.confusions) && value.confusions.length <= MAX_WORD_LENGTH &&
    value.confusions.every((pair: unknown) => strings(pair, 2) && pair.length === 2 && pair.every(validWord));
}

function validRun(value: unknown): value is RunState | null {
  if (value === null) return true;
  if (!isObject(value) || !text(value.id) || !includes(MODES, value.mode) || !validConfig(value.config) ||
    (value.tempWords !== undefined && !wordList(value.tempWords)) ||
    !validVocabularyDetails(value.tempDetails, value.tempWords) ||
    !positive(value.elapsedMs) || !positive(value.stepMs) || !count(value.phaseIndex) ||
    !count(value.generated) ||
    !count(value.sequenceStart) || !count(value.cursor) || value.cursor < value.sequenceStart ||
    !(value.shownThrough === -1 || count(value.shownThrough)) || !Array.isArray(value.cards) ||
    value.cards.length > 120 || value.cursor - value.sequenceStart >= Math.max(1, value.cards.length) ||
    !strings(value.sourceBlock, 4) || value.sourceBlock.some((source) => !includes(['public', 'custom'], source)))
    return false;
  const validCards = value.cards.every((card: unknown) => isObject(card) &&
    validWord(card.item) && text(card.cue) && includes(kinds, card.kind) && includes(sources, card.source) &&
    (card.familiar === undefined || typeof card.familiar === 'boolean') &&
    (card.flashResult === undefined || includes(['recognized', 'timeout'], card.flashResult)) &&
    (card.options === undefined
      ? card.correct === undefined && card.wrongChoice === undefined
      : strings(card.options, 4) && card.options.length >= 2 && text(card.correct) && card.options.includes(card.correct) &&
        (card.wrongChoice === undefined ||
          (text(card.wrongChoice) && card.options.includes(card.wrongChoice) && card.wrongChoice !== card.correct))));
  const t = value.totals;
  return validCards && isObject(t) && count(t.shown) && count(t.answered) && count(t.correct) &&
    (t.flashRecognized === undefined || count(t.flashRecognized)) &&
    (t.flashTimeouts === undefined || count(t.flashTimeouts)) &&
    t.correct <= t.answered && count(t.marked) && Array.isArray(t.correctMs) &&
    t.correctMs.length === t.correct && t.correctMs.every(positive);
}

export const BACKUP_LIMIT = 100 * 1024 * 1024;

export function makeBackup(snapshot: Snapshot) {
  return { format: 'katakana-trainer', version: 1, exportedAt: new Date().toISOString(), ...snapshot };
}

export function readBackup(raw: string): Snapshot {
  if (raw.length > BACKUP_LIMIT) throw new Error('备份文件超过 100 MB。');
  let data: unknown;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/u, ''));
  } catch {
    throw new Error('备份文件的 JSON 格式不正确。');
  }
  if (!isObject(data) || data.format !== 'katakana-trainer' || data.version !== 1 ||
      !validPreferences(data.preferences) || !Array.isArray(data.libraries) || !data.libraries.every(validLibrary) ||
      !Array.isArray(data.events) || !data.events.every(validEvent) || !validRun(data.run) ||
      new Set(data.libraries.map((library) => library.id)).size !== data.libraries.length ||
      new Set(data.events.map((event) => event.id)).size !== data.events.length)
    throw new Error('备份内容不完整或版本不受支持，当前数据仍可继续使用。');
  return {
    preferences: data.preferences,
    libraries: data.libraries,
    events: data.events.sort((a, b) => a.at - b.at),
    run: data.run,
  };
}

export function downloadJson(filename: string, data: unknown, indent = 2) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, indent)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
