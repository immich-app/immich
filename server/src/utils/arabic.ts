const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const ARABIC_LETTERS = /[\u0622\u0623\u0625\u0671\u0624\u0626\u0629\u0649]/g;
const ARABIC_LETTER_MAP: Record<string, string> = {
  '\u0622': '\u0627',
  '\u0623': '\u0627',
  '\u0625': '\u0627',
  '\u0671': '\u0627',
  '\u0624': '\u0648',
  '\u0626': '\u064A',
  '\u0629': '\u0647',
  '\u0649': '\u064A',
};

export const normalizeArabicForSearch = (text: string) =>
  text.replaceAll(ARABIC_MARKS, '').replaceAll(ARABIC_LETTERS, (character) => ARABIC_LETTER_MAP[character] ?? character);

export const getSearchTokenVariants = (token: string): string[] => {
  const normalized = normalizeArabicForSearch(token);
  if (normalized.length > 3 && normalized.startsWith('\u0627\u0644')) {
    return [normalized, normalized.slice(2)];
  }
  return [normalized];
};
