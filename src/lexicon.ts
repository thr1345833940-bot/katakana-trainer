import type { Lexicon, WordDetails, WordOrigin } from './model';
import { normalizeWord } from './kana';

export interface LexiconSupplement {
  version: 1;
  meanings: Record<string, Record<string, string>>;
  englishIpa: Record<string, string>;
}

export type PublicCategoryDetails = Record<string, Omit<WordDetails, 'category'>>;

function originKey({ language, word }: WordOrigin) {
  return (language === 'eng' ? 'en' : language) + ':' + (word ?? '').toLowerCase();
}

export function applyPublicCategoryDetails(lexicon: Lexicon, category: string, additions?: PublicCategoryDetails) {
  if (!additions || !lexicon.details) return;
  for (const word of lexicon.categoryWords?.[category] ?? []) {
    const added = additions[word];
    if (!added) continue;
    const entry = lexicon.details[word];
    if (!entry.chineseMeanings?.length) entry.chineseMeanings = added.chineseMeanings;
    if (!entry.meanings?.length) entry.meanings = added.meanings;
    if (added.origins?.length) {
      const origins = new Map((entry.origins ?? []).map((origin) => [originKey(origin), origin]));
      for (const origin of added.origins) {
        const key = originKey(origin);
        const existing = origins.get(key);
        if (!existing) origins.set(key, origin);
        else if (!existing.ipa && origin.ipa) origins.set(key, { ...existing, ipa: origin.ipa });
      }
      entry.origins = [...origins.values()];
    }
  }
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
