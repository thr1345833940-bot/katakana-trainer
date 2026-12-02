import { count, isObject, text, validEvent, validLibrary, validPreferences, wordList } from './validation';
import type { CloudHead, CloudSession, PersonalState } from './sync-model';
import type { Observation } from './model';

export const MAX_PERSONAL_BYTES = 512 * 1024;
export const MAX_BATCH_BYTES = 96 * 1024;
export const MAX_BATCH_EVENTS = 300;
export const MAX_BATCHES = 1800;
export const MAX_REQUEST_BYTES = MAX_PERSONAL_BYTES + MAX_BATCH_BYTES + 4096;
export const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/u;
export const DIGEST = /^[0-9a-f]{64}$/u;
export const utf8 = new TextEncoder();

export function only(value: unknown, keys: string): value is Record<string, unknown> {
  const allowed = keys.split(' ');
  return isObject(value) && Object.keys(value).every(key => allowed.includes(key));
}

export function normalizeCode(input: string) {
  return input.normalize('NFC');
}

const weak = new Set([
  'password', 'password1', 'password123', 'letmein', 'letmein123', 'iloveyou', 'qwertyuiop', 'qwerty123',
  'admin123', 'administrator', 'welcome123', 'abcd1234', '1234abcd', '12341234', '11223344', '14725836',
  'katakana', 'katakanatrainer', '片假名片假名', 'こんにちはこんにちは', '你好你好你好你好',
]);

export function codeProblem(input: unknown, creating = true): string {
  if (typeof input !== 'string' || input.length > 256) return '登录码需要 8 至 128 个字符。';
  const code = normalizeCode(input);
  const length = [...code].length;
  if (length < 8 || length > 128) return '登录码需要 8 至 128 个字符。';
  if (!code.trim() || /[\p{Cc}\p{Cs}]/u.test(code)) return '登录码不能只含空白或包含控制字符。';
  const folded = code.normalize('NFKC').toLowerCase().replace(/[\s!_\-.]+/gu, '');
  if (creating && (!folded || weak.has(folded) || /^(.{1,4})\1+$/u.test(folded) ||
      ['01234567890123456789','98765432109876543210','abcdefghijklmnopqrstuvwxyz','zyxwvutsrqponmlkjihgfedcba']
        .some(sequence => sequence.includes(folded))))
    return '登录码太容易猜。请换成更长、更独特的字符串。';
  return '';
}

export function validPersonal(value: unknown): value is PersonalState {
  if (!only(value, 'preferences libraries deletedLibraries deletedWords') || !validPreferences(value.preferences) ||
      !only(value.preferences, 'theme lastMode configs flashAutoSpeech flowAutoSpeech') ||
      !Object.values(value.preferences.configs).every(config =>
        only(config, 'minutes seconds minLength maxLength ratio publicCategory libraryIds wordMix direction font size lineGap density smartSources untrainedScope')) ||
      !Array.isArray(value.libraries) || value.libraries.length > 500 ||
      !Array.isArray(value.deletedLibraries) || value.deletedLibraries.length > 3000 ||
      !value.deletedLibraries.every(id => text(id)) || !isObject(value.deletedWords)) return false;
  const ids = new Set<string>();
  const removedIds = new Set(value.deletedLibraries);
  if (removedIds.size !== value.deletedLibraries.length) return false;
  for (const library of value.libraries) {
    if (!validLibrary(library) || !only(library, 'id name updatedAt words details') || ids.has(library.id) ||
        removedIds.has(library.id)) return false;
    ids.add(library.id);
    if (!Object.values(library.details ?? {}).every(detail => only(detail, 'meanings origins') &&
        detail.origins.every(origin => only(origin, 'language word ipa partial wasei') &&
          (origin.partial === undefined || typeof origin.partial === 'boolean') &&
          (origin.wasei === undefined || typeof origin.wasei === 'boolean')))) return false;
    if (Object.hasOwn(value.deletedWords, library.id)) {
      const tombstones = value.deletedWords[library.id];
      if (!wordList(tombstones)) return false;
      const present = new Set(library.words);
      if ((tombstones as string[]).some(word => present.has(word))) return false;
    }
  }
  return Object.keys(value.deletedWords).every(id => ids.has(id));
}

export function validCloudEvent(event: unknown): event is Observation {
  return validEvent(event) && MONTH.test(event.day.slice(0, 7)) &&
    only(event, 'id runId at day mode device type item kind source result ms hit input familiar confusions markRevision marked targetMs sessionMode');
}

export function extendedEvent(event: Observation) {
  return event.type === 'mark' ? event.markRevision !== undefined
    : event.type === 'time' ? event.targetMs !== undefined || event.sessionMode !== undefined
    : event.type === 'flash' && event.targetMs !== undefined;
}

export function validBatch(value: unknown): value is Observation[] {
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_BATCH_EVENTS && value.every(validCloudEvent) &&
    new Set(value.map(event => event.id)).size === value.length &&
    value.every(event => event.day.slice(0, 7) === value[0].day.slice(0, 7));
}

export function validHead(value: unknown): value is CloudHead {
  return isObject(value) && count(value.revision) && validPersonal(value.personal) && Array.isArray(value.batches) &&
    value.batches.length <= MAX_BATCHES && value.batches.every(batch =>
      isObject(batch) && typeof batch.month === 'string' && MONTH.test(batch.month) &&
      typeof batch.id === 'string' && DIGEST.test(batch.id) && count(batch.bytes) && batch.bytes <= MAX_BATCH_BYTES &&
      (batch.format === undefined || batch.format === 2)) &&
    new Set(value.batches.map(batch => batch.id)).size === value.batches.length;
}

export function validSession(value: unknown): value is CloudSession {
  return isObject(value) && typeof value.accountId === 'string' && ACCOUNT_ID.test(value.accountId) &&
    typeof value.token === 'string' && /^[\w-]{12,1024}\.[\w-]{43}$/u.test(value.token) &&
    count(value.expiresAt);
}
