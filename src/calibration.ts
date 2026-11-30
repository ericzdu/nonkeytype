import { COMMON_BIGRAMS, COMMON_TRIGRAMS, ngramsOf } from "./ngrams";
import type { StatMap, Stats } from "./stats";
import { WORDS } from "./words";

const TARGETS = [...COMMON_BIGRAMS, ...COMMON_TRIGRAMS];
const WANT = 6; // samples we'd like per target n-gram

/** Greedy: pick words that add the most samples to under-sampled common n-grams. */
export function calibrationWords(count: number, stats: StatMap = {}): string[] {
  const have = new Map<string, number>();
  for (const t of TARGETS) have.set(t, stats[t]?.n ?? 0);
  const out: string[] = [];
  const used = new Set<string>(); // no repeats: practice on a word would inflate the baseline

  for (let k = 0; k < count; k++) {
    let best = WORDS[0].word;
    let bestScore = -Infinity;
    for (const { word, weight } of WORDS) {
      if (used.has(word) && used.size < WORDS.length) continue;
      let gain = 0;
      for (const g of ngramsOf(word)) {
        const h = have.get(g);
        if (h !== undefined && h < WANT) gain += (WANT - h) / WANT;
      }
      const s = gain + 0.05 * weight + Math.random() * 0.3; // jitter so it doesn't look ordered
      if (s > bestScore) {
        bestScore = s;
        best = word;
      }
    }
    out.push(best);
    used.add(best);
    for (const g of ngramsOf(best)) if (have.has(g)) have.set(g, have.get(g)! + 1);
  }
  return out;
}

/**
 * Words you haven't typed yet, chosen to cover the n-grams with the fewest samples
 * (any n-gram, not just the common ones). Used to keep calibrating during boosted tests.
 */
export function explorationWords(count: number, stats: Stats): string[] {
  const have = new Map<string, number>();
  const n = (g: string) => have.get(g) ?? stats.grams[g]?.n ?? 0;
  let candidates = WORDS.filter(({ word }) => !(stats.words[word]?.n >= 1));
  if (candidates.length < count) {
    // everything has been typed at least once: fall back to the least-typed words
    candidates = [...WORDS].sort((a, b) => (stats.words[a.word]?.n ?? 0) - (stats.words[b.word]?.n ?? 0)).slice(0, count * 5);
  }
  const out: string[] = [];
  const used = new Set<string>();
  for (let k = 0; k < count && used.size < candidates.length; k++) {
    let best = "";
    let bestScore = -Infinity;
    for (const { word, weight } of candidates) {
      if (used.has(word)) continue;
      let gain = 0;
      for (const g of ngramsOf(word)) if (n(g) < WANT) gain += (WANT - n(g)) / WANT;
      const s = gain + 0.05 * weight + Math.random() * 0.3;
      if (s > bestScore) {
        bestScore = s;
        best = word;
      }
    }
    out.push(best);
    used.add(best);
    for (const g of ngramsOf(best)) have.set(g, n(g) + 1);
  }
  return out;
}
