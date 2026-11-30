import { extractSegments, normalizeWord } from './kana';

export type ImportFormat = 'text' | 'list' | 'csv' | 'json';
export interface ImportPreview {
  words: string[];
  duplicates: number;
  invalid: number;
  limit: boolean;
}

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

function jsonWords(text: string) {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('JSON 格式不正确。');
  }
  if (input && typeof input === 'object' && 'words' in input) input = input.words;
  if (!Array.isArray(input)) throw new Error('JSON 应为词汇数组，或含有 words 数组的对象。');
  return input.map((item: unknown) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object' && 'word' in item && typeof item.word === 'string') return item.word;
    return '';
  });
}

export function importWords(raw: string, format: ImportFormat): ImportPreview {
  if (raw.length > FILE_LIMIT) throw new Error('输入过大，请分批导入，每批不超过 8 MB。');
  const text = raw.replace(/^\uFEFF/u, '');
  let values: string[];
  switch (format) {
    case 'text': values = extractSegments(text); break;
    case 'list': values = text.split(/\r\n|\r|\n/u).filter((value) => value.trim()); break;
    case 'csv': values = csvCells(text).filter((value) => value.trim()); break;
    case 'json': values = jsonWords(text); break;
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
  return { words: [...words], duplicates, invalid, limit };
}

export function mergeWords(...lists: readonly string[][]) {
  const words = [...new Set(lists.flat())];
  if (words.length > WORD_LIMIT) throw new Error('每个词库最多保留 20,000 个词，请分成多个词库。');
  return words;
}
