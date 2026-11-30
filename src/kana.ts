import { MAX_WORD_LENGTH } from './model';

export const BASIC = [...'アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン'];
export const VOICED = [...'ガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポヴ'];
export const CONTRACTED = [...'キシチニヒミリギジビピ'].flatMap((lead) =>
  [...'ャュョ'].map((tail) => lead + tail));
export const CHARACTERS = [...BASIC, ...VOICED, ...CONTRACTED];
export const CONFUSION_GROUPS = ['シツ', 'ソン', 'クケ', 'ヌス', 'ネホ', 'ワウフ', 'マム', 'チテ', 'ルレ'];
const WORD_PATTERN = /^[ァ-ヺー]+(?:・[ァ-ヺー]+)*$/u;
const SEGMENTS = /[ァ-ヺー]+(?:・[ァ-ヺー]+)*/gu;

export function wordLength(word: string) {
  return [...word.replaceAll('・', '')].length;
}

export function normalizeWord(value: string): string | null {
  const word = value.normalize('NFKC').trim();
  if (!WORD_PATTERN.test(word) || !/[ァ-ヺ]/u.test(word)) return null;
  return wordLength(word) <= MAX_WORD_LENGTH && [...word].length <= MAX_WORD_LENGTH + 10 ? word : null;
}

export function extractSegments(text: string): string[] {
  return text.normalize('NFKC').match(SEGMENTS) ?? [];
}

export function hiragana(text: string) {
  return [...text].map((char) => {
    const code = char.charCodeAt(0);
    if (code >= 0x30a1 && code <= 0x30f6) return String.fromCharCode(code - 0x60);
    const archaic = ['わ゙', 'ゐ゙', 'ゑ゙', 'を゙'];
    return archaic[code - 0x30f7] ?? char;
  }).join('');
}

export function katakana(text: string) {
  return [...text].map((char) => {
    const code = char.charCodeAt(0);
    return code >= 0x3041 && code <= 0x3096 ? String.fromCharCode(code + 0x60) : char;
  }).join('').normalize('NFC');
}

export function confusionAlternatives(char: string) {
  const group = CONFUSION_GROUPS.find((entry) => entry.includes(char));
  return group ? [...group].filter((other) => other !== char) : [];
}

export function confusedPairs(item: string, chosen: string): [string, string][] {
  const expected = [...item];
  const actual = [...katakana(chosen)];
  if (expected.length !== actual.length) {
    if (CHARACTERS.includes(item) && CHARACTERS.includes(actual.join(''))) return [[item, actual.join('')]];
    return [];
  }
  return expected.flatMap((char, index) =>
    char !== actual[index] && CHARACTERS.includes(char) && CHARACTERS.includes(actual[index])
      ? [[char, actual[index]] as [string, string]]
      : []);
}

const SINGLE_MORAE = [...'アイウエオカキクケコガギグゲゴサシスセソザジズゼゾタチツテトダデドナニヌネノハヒフヘホバビブベボパピプペポマミムメモヤユヨラリルレロワ'];
const DOUBLE_MORAE = [
  ...CONTRACTED, 'ティ', 'トゥ', 'ディ', 'ドゥ', 'シェ', 'ジェ', 'チェ', 'ファ',
  'フィ', 'フェ', 'フォ', 'ウィ', 'ウェ', 'ウォ', 'ツァ', 'ツィ', 'ツェ', 'ツォ',
];
const GEMINATE_ONSETS = new Set([...'カキクケコサシスセソタチツテトパピプペポ']);

export function novelWord(length: number, excluded: Pick<ReadonlySet<string>, 'has'>, random = Math.random) {
  if (!Number.isInteger(length) || length < 3 || length > MAX_WORD_LENGTH) {
    throw new Error('陌生组合需有 3 至 40 个字符。');
  }
  for (let attempt = 0; attempt < 128; attempt += 1) {
    let word = '';
    while (word.length < length) {
      const remaining = length - word.length;
      const pool = remaining > 1 && random() < 0.20 ? DOUBLE_MORAE : SINGLE_MORAE;
      const mora = pool[Math.floor(random() * pool.length)];
      if (word && remaining > mora.length && random() < 0.04 && GEMINATE_ONSETS.has(mora[0]) &&
          !/[ンッー]$/u.test(word)) word += 'ッ';
      word += mora;
      if (word.length < length) {
        const roll = random();
        if (roll < 0.065) word += 'ン';
        else if (roll < 0.12) word += 'ー';
      }
    }
    if (!excluded.has(word)) return word;
  }
  throw new Error('当前范围内无法生成新的陌生组合。');
}
