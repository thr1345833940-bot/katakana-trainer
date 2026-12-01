import type { CustomWordDetails, Vocabulary, WordOrigin } from './model';
import { extractSegments, normalizeWord } from './kana';

export type ImportFormat = 'text' | 'list' | 'csv' | 'json';
export interface ImportPreview extends Vocabulary {
  name?: string;
  duplicates: number;
  invalid: number;
  limit: boolean;
}

export const WORDLIST_FORMAT = 'katakana-trainer-wordlist';
const WORD_LIMIT = 20_000;
export const FILE_LIMIT = 8 * 1024 * 1024;

/// Parse CSV fields with quotes, doubled quotes and newline-bearing cells.
export function csvCells(text: string) {
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (quoted) {
        quoted = false;
        closed = true;
      } else if (!cell && !closed) {
        quoted = true;
      } else {
        throw new Error('CSV 引号格式不正确。');
      }
    } else if (!quoted && (char === ',' || char === '\n' || char === '\r')) {
      cells.push(cell);
      cell = '';
      closed = false;
      if (char === '\r' && text[i + 1] === '\n') i += 1;
    } else {
      if (closed && !/\s/u.test(char)) throw new Error('CSV 引号后需要逗号或换行。');
      cell += char;
    }
  }
  if (quoted) throw new Error('CSV 有未闭合的引号。');
  cells.push(cell);
  return cells;
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const textField = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && value.length <= maximum && !!value.trim();

function validOrigin(value: unknown): value is WordOrigin {
  if (!object(value) || typeof value.language !== 'string' || !/^[a-z]{2,3}$/u.test(value.language) ||
      !textField(value.word, 160)) return false;
  const english = value.language === 'en' || value.language === 'eng';
  if (!english) return value.ipa === undefined;
  return value.ipa === null || (textField(value.ipa, 200) && /^\/[^/\r\n]+\/$/u.test(value.ipa));
}

function validDetails(value: unknown): value is CustomWordDetails {
  return object(value) && Array.isArray(value.meanings) && value.meanings.length <= 12 &&
    value.meanings.every((meaning) => textField(meaning, 300)) &&
    Array.isArray(value.origins) && value.origins.length <= 8 && value.origins.every(validOrigin);
}

export function validVocabularyDetails(value: unknown, words: unknown): boolean {
  if (value === undefined) return true;
  if (!object(value) || !Array.isArray(words)) return false;
  const membership = new Set(words);
  return Object.entries(value).every(([word, details]) => membership.has(word) && validDetails(details));
}

function readJson(text: string): { name?: string; values: string[]; details?: Vocabulary['details'] } {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('JSON 格式不正确。');
  }
  const header = object(input) ? input : undefined;
  const name = textField(header?.name, 80) ? header.name.trim() : undefined;
  const words = header?.words ?? input;
  if (!Array.isArray(words)) throw new Error('JSON 应为词汇数组，或含有 words 数组的对象。');
  if (header?.format !== WORDLIST_FORMAT) {
    if (words.some((entry) => object(entry) && ('meanings' in entry || 'origins' in entry))) {
      throw new Error('带词义或词源的 JSON 请使用 katakana-trainer-wordlist 格式。');
    }
    return { name, values: words.map((item: unknown) =>
      typeof item === 'string' ? item : object(item) && typeof item.word === 'string' ? item.word : '') };
  }
  if (header.version !== 1 || !name) throw new Error('词库需要 version 为 1，名称需有 1 至 80 字符。');
  if (words.length > WORD_LIMIT) throw new Error('每份词库最多 20,000 个词，请拆分文件。');
  const details: NonNullable<Vocabulary['details']> = {};
  const values = words.map((item: unknown, index: number) => {
    const word = object(item) && typeof item.word === 'string' ? normalizeWord(item.word) : null;
    if (!word || !validDetails(item)) {
      throw new Error('第 ' + (index + 1) + ' 个词条格式错误。请检查拼写、释义、词源和英语 IPA。');
    }
    const entry: CustomWordDetails = {
      meanings: item.meanings.map((meaning) => meaning.trim()),
      origins: item.origins.map(({ language, word, ipa }) => ({
        language, word: word!.trim(), ...(ipa === undefined ? {} : { ipa }),
      })),
    };
    if (entry.meanings.length || entry.origins.length) {
      const combined = combineDetails(details[word], entry);
      if (!validDetails(combined)) throw new Error('「' + word + '」合并后超过 12 条释义或 8 条词源。');
      details[word] = combined;
    }
    return word;
  });
  return { name, values, details };
}

export function importWords(raw: string, format: ImportFormat): ImportPreview {
  if (raw.length > FILE_LIMIT) throw new Error('输入过大，请分批导入，每批不超过 8 MB。');
  const text = raw.replace(/^\uFEFF/u, '');
  let values: string[];
  let metadata: Pick<ImportPreview, 'name' | 'details'> = {};
  switch (format) {
    case 'text': values = extractSegments(text); break;
    case 'list': values = text.split(/\r\n|\r|\n/u).filter((value) => value.trim()); break;
    case 'csv': values = csvCells(text).filter((value) => value.trim()); break;
    case 'json': {
      const { values: entries, name, details } = readJson(text);
      values = entries;
      metadata = { ...(name ? { name } : {}), ...(details ? { details } : {}) };
      break;
    }
  }
  const words = new Set<string>();
  let duplicates = 0;
  let invalid = 0;
  let limit = false;
  for (const value of values) {
    const word = normalizeWord(value);
    if (!word) invalid += 1;
    else if (words.has(word)) duplicates += 1;
    else if (words.size === WORD_LIMIT) limit = true;
    else words.add(word);
  }
  return { words: [...words], duplicates, invalid, limit, ...metadata };
}

export function mergeWords(...lists: readonly string[][]) {
  const words = [...new Set(lists.flat())];
  if (words.length > WORD_LIMIT) throw new Error('每个词库最多保留 20,000 个词，请分成多个词库。');
  return words;
}

function combineDetails(existing: CustomWordDetails | undefined, incoming: CustomWordDetails): CustomWordDetails {
  if (!existing) return incoming;
  const meanings = [...new Set([...existing.meanings, ...incoming.meanings])];
  const origins = new Map<string, WordOrigin>();
  for (const origin of [...existing.origins, ...incoming.origins]) {
    const language = origin.language === 'eng' ? 'en' : origin.language;
    const key = JSON.stringify([language, origin.word]);
    const previous = origins.get(key);
    if (!previous || (!previous.ipa && origin.ipa)) origins.set(key, origin);
  }
  return { meanings, origins: [...origins.values()] };
}

export function collectDetails(vocabularies: readonly Vocabulary[]) {
  const details: NonNullable<Vocabulary['details']> = {};
  for (const vocabulary of vocabularies) {
    for (const [word, entry] of Object.entries(vocabulary.details ?? {})) {
      details[word] = combineDetails(details[word], entry);
    }
  }
  return details;
}

export function mergeVocabulary(...vocabularies: Vocabulary[]): Vocabulary {
  return { words: mergeWords(...vocabularies.map((item) => item.words)), details: collectDetails(vocabularies) };
}

export function exportVocabulary(name: string, vocabulary: Vocabulary) {
  return { format: WORDLIST_FORMAT, version: 1, name, words: vocabulary.words.map((word) => ({
    word, meanings: vocabulary.details?.[word]?.meanings ?? [], origins: vocabulary.details?.[word]?.origins ?? [],
  })) };
}
