import type { Lexicon } from './model';
import { normalizeWord } from './kana';

export interface LexiconSupplement {
  version: 1;
  meanings: Record<string, Record<string, string>>;
  englishIpa: Record<string, string>;
}

export function addPublicCategory(lexicon: Lexicon, category: string, input: unknown) {
  if (!Array.isArray(input)) return;
  const words = new Set<string>();
  for (const entry of input) {
    const word = typeof entry === 'string' ? normalizeWord(entry) : null;
    if (word) words.add(word);
  }
  if (!words.size) return;

  const details = lexicon.details ??= {};
  for (const word of words) details[word] ??= { category };
  lexicon.words = [...new Set([...lexicon.words, ...words])];
  lexicon.excluded = lexicon.excluded.filter((word) => !words.has(word));
  lexicon.counts[category] = words.size;
  (lexicon.categoryWords ??= {})[category] = [...words];
}

export function applyLexiconSupplement(lexicon: Lexicon, supplement?: LexiconSupplement) {
  if (supplement?.version !== 1 || !supplement.meanings || !supplement.englishIpa) return;
  for (const [word, details] of Object.entries(lexicon.details ?? {})) {
    const bySense = supplement.meanings[word];
    if (bySense && details.meanings?.length) {
      // A refresh may add or revise an English sense. Use only its exact match.
      const translations = details.meanings
        .map((sense) => bySense[JSON.stringify(sense)])
        .filter((meaning): meaning is string => typeof meaning === 'string' && meaning.length > 0);
      if (translations.length) details.chineseMeanings = [...new Set(translations)];
    }
    for (const origin of details.origins ?? []) {
      if ((origin.language === 'en' || origin.language === 'eng') && origin.word && !origin.ipa) {
        const key = origin.word.toLowerCase();
        origin.ipa = Object.hasOwn(supplement.englishIpa, key) ? supplement.englishIpa[key] : null;
      }
    }
  }
}
