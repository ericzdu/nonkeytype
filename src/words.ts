// The most common English words, generated from the wordfreq dataset by scripts/build_wordlist.py
// (pnpm wordlist). Data: CC BY-SA 4.0, see NOTICE.md.
import common from "./wordlists/common.json";

export interface WordEntry {
  word: string;
  weight: number; // base frequency weight
}

// common.json holds [word, zipf]. zipf is log10 frequency per billion words: ~7.7 for "the",
// ~4.7 at rank 2000. zipf - 3 gives a mild skew (about 4.7 down to 1.7), so everyday words come
// up more often in plain text without "the" and "to" swamping it.
export const WORDS: WordEntry[] = (common as [string, number][]).map(([word, zipf]) => ({
  word,
  weight: Math.max(0.5, zipf - 3),
}));
