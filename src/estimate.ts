import { bigramsOf, kindOf, type GramKind } from "./ngrams";
import type { NgramStat, Stats } from "./stats";

export interface Estimate {
  wpm: number; // after the self-correction factor
  raw: number; // straight from your timings
  factor: number; // actual / predicted, median of recent tests (1 until there's history)
  history: number; // how many past tests the factor is based on
  words: number; // words you're predicted to reach in the time limit
  coverage: number; // share of key gaps predicted from your own data (rest use averages)
}

const HISTORY_KEY = "att.estimates";
const HISTORY_MAX = 10;

interface Record {
  raw: number;
  actual: number;
}

function loadHistory(): Record[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]") as Record[];
  } catch {
    return [];
  }
}

/** After a test: remember how the raw prediction compared with what you actually typed. */
export function recordResult(raw: number, actual: number): void {
  if (raw <= 0 || actual <= 0) return;
  const h = [...loadHistory(), { raw, actual }].slice(-HISTORY_MAX);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
}

export function clearHistory(): void {
  localStorage.removeItem(HISTORY_KEY);
}

/** Median of actual/raw over recent tests, clamped so one odd test can't swing it far. */
function correction(): { factor: number; n: number } {
  const ratios = loadHistory()
    .map((r) => r.actual / r.raw)
    .sort((a, b) => a - b);
  if (!ratios.length) return { factor: 1, n: 0 };
  const m = ratios.length >> 1;
  const median = ratios.length % 2 ? ratios[m] : (ratios[m - 1] + ratios[m]) / 2;
  return { factor: Math.min(1.5, Math.max(0.5, median)), n: ratios.length };
}

const errRate = (st: NgramStat | undefined) => (st ? st.err / Math.max(1, st.n + st.err) : 0);

/**
 * Predict WPM for `words` typed for `seconds`, from your saved timings.
 * Each word costs (letters + 1) key gaps: space → first letter, the letters, last letter → space.
 * Returns null until there are letter-pair timings to go on.
 */
export function estimateWpm(words: string[], stats: Stats, seconds: number, useHistory = true): Estimate | null {
  // your average for each kind of gap, used where a specific one hasn't been timed
  const avg = new Map<GramKind, number>();
  for (const kind of ["pair", "start", "end"] as const) {
    const ms = Object.entries(stats.grams)
      .filter(([g, st]) => kindOf(g) === kind && st.n > 0)
      .map(([, st]) => st.mean);
    if (ms.length) avg.set(kind, ms.reduce((a, b) => a + b, 0) / ms.length);
  }
  const pairAvg = avg.get("pair");
  if (pairAvg === undefined) return null;

  let timeMs = 0;
  let chars = 0; // expected correct characters
  let gaps = 0;
  let known = 0;
  let reached = 0;
  const limit = seconds * 1000;

  for (let i = 0; i < words.length && timeMs < limit; i++) {
    const w = words[i];
    const parts: [string, GramKind][] = [
      ...(i > 0 ? [[" " + w[0], "start"] as [string, GramKind]] : []), // the timer starts on the first key
      ...bigramsOf(w).map((g) => [g, "pair"] as [string, GramKind]),
      [w[w.length - 1] + " ", "end"],
    ];
    let gramMs = 0;
    let pOk = 1;
    for (const [g, kind] of parts) {
      const st = stats.grams[g];
      if (st?.n) {
        gramMs += st.mean;
        known++;
      } else gramMs += avg.get(kind) ?? pairAvg;
      gaps++;
      pOk *= 1 - errRate(st);
    }

    // blend in the word's own timing when you've typed it before (it already includes the start gap)
    const ws = stats.words[w];
    let wordMs = gramMs;
    if (ws?.n && i > 0) {
      const k = ws.n / (ws.n + 2);
      wordMs = k * ws.mean * (w.length + 1) + (1 - k) * gramMs;
      pOk = k * (1 - errRate(ws)) + (1 - k) * pOk;
    }

    timeMs += wordMs;
    chars += (w.length + 1) * pOk; // a mistyped word scores no correct characters
    reached++;
  }
  if (!timeMs) return null;

  // WPM over the time actually spent (the last word may run past the limit)
  const raw = Math.round((chars / 5) * (60000 / timeMs));
  const { factor, n } = useHistory ? correction() : { factor: 1, n: 0 };
  return {
    wpm: Math.round(raw * factor),
    raw,
    factor,
    history: n,
    words: reached,
    coverage: gaps ? known / gaps : 0,
  };
}
