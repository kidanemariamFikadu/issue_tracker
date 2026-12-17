/**
 * FR-1.6 - the words a title is matched on when suggesting similar issues.
 *
 * Latin letters and digits count from 4 characters, as before. Any other script
 * (Ethiopic, Arabic, Cyrillic ...) counts from 3, because one Ethiopic character
 * is a whole syllable and a four-syllable word is rare; the match stays a
 * cheap substring search, scoped by visibility and application by the caller.
 */
const LATIN_MIN = 4;
const OTHER_MIN = 3;
const MAX_WORDS = 10;

export function similarityWords(title: string): string[] {
  const words = title
    .slice(0, 255)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => {
      const ascii = /^[a-z0-9]+$/.test(word);
      return ascii ? word.length >= LATIN_MIN : [...word].length >= OTHER_MIN;
    });
  return [...new Set(words)].slice(0, MAX_WORDS);
}
