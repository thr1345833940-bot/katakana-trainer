import type { Lexicon } from './model';

export interface LexiconSupplement {
  version: 1;
  meanings: Record<string, Record<string, string>>;
  englishIpa: Record<string, string>;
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
