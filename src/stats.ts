import { kindOf, ngramsOf } from "./ngrams";

export interface NgramStat {
  mean: number; // ms (for words: ms per character, space included)
  n: number;
  err: number;
}
export type StatMap = Record<string, NgramStat>;
export interface Stats {
  grams: StatMap; // bigrams + trigrams
  words: StatMap; // whole words
}

const GRAM_KEY = "att.stats.v1";
const WORD_KEY = "att.words.v1";

function read(key: string): StatMap {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as StatMap;
  } catch {
    return {};
  }
}

export function loadStats(): Stats {
  return { grams: read(GRAM_KEY), words: read(WORD_KEY) };
}

export function saveStats(s: Stats): void {
  localStorage.setItem(GRAM_KEY, JSON.stringify(s.grams));
  localStorage.setItem(WORD_KEY, JSON.stringify(s.words));
}

export function resetStats(): void {
  localStorage.removeItem(GRAM_KEY);
  localStorage.removeItem(WORD_KEY);
}

export function addSample(s: StatMap, key: string, ms: number): void {
  const st = (s[key] ??= { mean: ms, n: 0, err: 0 });
  st.n += 1;
  // Running mean for the first few samples, then EWMA so it keeps adapting.
  const alpha = st.n <= 5 ? 1 / st.n : 0.2;
  st.mean += alpha * (ms - st.mean);
}

export function addError(s: StatMap, key: string): void {
  const st = (s[key] ??= { mean: 0, n: 0, err: 0 });
  st.err += 1;
}

/** Word speed in WPM from its ms per character (space included). A "word" is 5 characters. */
export function wpmOf(msPerChar: number): number {
  return msPerChar > 0 ? Math.round(60000 / (msPerChar * 5)) : 0;
}

/** WPM for a letter group: its ms spans (length - 1) key gaps. */
export function gramWpm(gram: string, ms: number): number {
  return wpmOf(ms / Math.max(1, gram.length - 1));
}

/** Your WPM for each word length, from word timings (weighted by sample count). */
export function lengthWpm(words: StatMap): Map<number, { wpm: number; n: number }> {
  const acc = new Map<number, { ms: number; n: number }>();
  for (const [w, st] of Object.entries(words)) {
    if (!st.n) continue;
    const a = acc.get(w.length) ?? { ms: 0, n: 0 };
    a.ms += st.mean * st.n;
    a.n += st.n;
    acc.set(w.length, a);
  }
  const out = new Map<number, { wpm: number; n: number }>();
  for (const [len, a] of [...acc].sort((x, y) => x[0] - y[0])) out.set(len, { wpm: wpmOf(a.ms / a.n), n: a.n });
  return out;
}

/**
 * The word length you type fastest. Each length is smoothed with its neighbours (lengths with
 * few samples are noisy), and needs at least `minN` samples. Undefined until there's enough data.
 */
export function comfortableLength(words: StatMap, minN = 3): number | undefined {
  const byLen = lengthWpm(words);
  let best: number | undefined;
  let bestWpm = -Infinity;
  for (const [len, { n }] of byLen) {
    if (n < minN) continue;
    let sum = 0;
    let wsum = 0;
    // fixed weights (centre 1, neighbours 0.5) so a well-sampled neighbour can't outvote the centre
    for (const [l, k] of [[len - 1, 0.5], [len, 1], [len + 1, 0.5]] as const) {
      const v = byLen.get(l);
      if (!v || v.n < minN) continue;
      sum += v.wpm * k;
      wsum += k;
    }
    const smoothed = sum / wsum;
    if (smoothed > bestWpm) {
      bestWpm = smoothed;
      best = len;
    }
  }
  return best;
}

export function score(st: NgramStat): number {
  const errRate = st.err / Math.max(1, st.n + st.err);
  return st.mean * (1 + 3 * errRate);
}

function zOf(entries: [string, NgramStat][], out: Map<string, number>): void {
  if (entries.length < 3) return;
  const vals = entries.map(([, st]) => score(st));
  const mu = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mu) ** 2, 0) / vals.length) || 1;
  entries.forEach(([k], i) => out.set(k, (vals[i] - mu) / sd));
}

/**
 * z-scores of each measured n-gram, ranked within its kind (pairs, triples, word starts, word
 * ends), since starting a word is naturally slower than an in-word pair. Negative = faster.
 */
export function zScores(s: StatMap, minSamples = 2): Map<string, number> {
  const out = new Map<string, number>();
  for (const kind of ["pair", "triple", "start", "end"] as const)
    zOf(Object.entries(s).filter(([g, st]) => kindOf(g) === kind && st.n >= minSamples), out);
  return out;
}

/** z-scores of whole-word speed (ms per char). */
export function wordZScores(s: StatMap): Map<string, number> {
  const out = new Map<string, number>();
  zOf(Object.entries(s).filter(([, st]) => st.n >= 1), out);
  return out;
}

const UNMEASURED_PENALTY = 0.5;

/** Mean z of the word's measured n-grams, pushed up by the share of n-grams never measured. */
export function wordZ(word: string, z: Map<string, number>): number {
  const grams = ngramsOf(word);
  if (!grams.length) return 0;
  let sum = 0;
  let known = 0;
  for (const g of grams) {
    const v = z.get(g);
    if (v !== undefined) {
      sum += v;
      known++;
    }
  }
  const unknownShare = 1 - known / grams.length;
  return (known ? sum / known : 0) + UNMEASURED_PENALTY * unknownShare;
}
