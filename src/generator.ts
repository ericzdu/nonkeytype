import { ngramsOf } from "./ngrams";
import { wordZ } from "./stats";
import { WORDS } from "./words";

const K = 3;

export type Target = "fastest" | "slowest";
const MIN_POOL = 20;

/** Lower = better for you. Whole-word timing wins when we have it; n-grams fill the gaps. */
export function wordScore(word: string, gramZ: Map<string, number>, wZ: Map<string, number>): number {
  const g = wordZ(word, gramZ);
  const w = wZ.get(word);
  return w === undefined ? g : 0.7 * w + 0.3 * g;
}

/** Bell curve around your comfortable length: 1 at the peak, ~0.6 one letter away, ~0.1 three away. */
export function lengthFit(len: number, comfortable: number | undefined): number {
  if (comfortable === undefined) return 1;
  const SIGMA = 1.5;
  return Math.exp(-((len - comfortable) ** 2) / (2 * SIGMA * SIGMA));
}

export interface GenOptions {
  wZ?: Map<string, number>;
  comfortable?: number; // fastest mode: the word length you type fastest
}

export const EXTREME_POOL = 10; // at the far end (±2) the test uses only this many words

/**
 * Split the signed slider value v in [-2, 2] into its parts.
 * target: the sign. strength: |v| up to 1 (the normal bias). extreme: how far past 1, 0..1,
 * where the variety rules fade out and the pool narrows to your EXTREME_POOL best/worst words.
 */
export function splitBias(v: number): { target: Target; strength: number; extreme: number } {
  const a = Math.min(2, Math.abs(v));
  return { target: v < 0 ? "slowest" : "fastest", strength: Math.min(1, a), extreme: Math.max(0, a - 1) };
}

/** "+85 fastest", "-150 slowest · extreme", "0 plain". */
export function describeBias(v: number): string {
  const n = Math.round(v * 100);
  if (n === 0) return "0 · plain text";
  const dir = n > 0 ? "fastest" : "slowest";
  return `${n > 0 ? "+" : ""}${n} · ${dir}${Math.abs(n) > 100 ? " · extreme" : ""}`;
}

/** Geometric step from `from` to `to` (pool sizes shrink smoothly on a log scale). */
const logLerp = (from: number, to: number, t: number) => Math.round(Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * t));

/**
 * v = signed bias in [-2, 2] (the slider / 100). 0 = plain frequency-weighted words.
 * 0..1: favour your fast words near your comfortable length, shrink the pool, repeat sooner.
 * 0..-1: spread the test across many of your slow and average letter groups (see slowWords).
 * past ±1: drop the variety rules step by step, down to your 10 best/worst words at ±2.
 */
export function boostedWords(count: number, gramZ: Map<string, number>, v: number, opts: GenOptions = {}): string[] {
  const { wZ = new Map(), comfortable } = opts;
  const { target, strength, extreme } = splitBias(v);
  if (target === "slowest") return slowWords(count, gramZ, strength, wZ, extreme);

  const LEN_K = 1.2; // how much a word far from your comfortable length counts against it, in z units
  const scored = WORDS.map(({ word, weight }) => {
    const s = wordScore(word, gramZ, wZ) + LEN_K * (1 - lengthFit(word.length, comfortable));
    // frequency weight fades out in the extreme zone
    return { word, s, w: weight ** (1 - extreme) * Math.exp(-strength * K * s) };
  }).sort((a, b) => a.s - b.s);

  const normalPool = Math.max(MIN_POOL, Math.round(scored.length * (1 - 0.85 * strength)));
  const poolSize = extreme > 0 ? logLerp(normalPool, EXTREME_POOL, extreme) : normalPool;
  const pool = scored.slice(0, poolSize);
  const window = Math.min(poolSize - 1, Math.round((8 - 5 * strength) * (1 - extreme))); // 8 → 3 → 0
  return sample(count, pool, window);
}

function sample(count: number, pool: { word: string; w: number }[], window: number): string[] {
  const out: string[] = [];
  const recent: string[] = [];
  while (out.length < count) {
    const avail = pool.filter((p) => !recent.includes(p.word));
    const total = avail.reduce((a, p) => a + p.w, 0);
    let r = Math.random() * total;
    let pick = avail[avail.length - 1].word;
    for (const p of avail) {
      r -= p.w;
      if (r <= 0) {
        pick = p.word;
        break;
      }
    }
    out.push(pick);
    recent.push(pick);
    if (window <= 0) recent.length = 0;
    else if (recent.length > window) recent.shift();
  }
  return out;
}

/** How much the slowest test wants a letter group: slow most, average some, untimed a little, fast not at all. */
function slowWant(z: number | undefined): number {
  if (z === undefined) return 0.25;
  if (z > 0.5) return 1 + Math.min(z, 2.5) / 2.5; // 1..2, capped so outliers can't dominate
  if (z >= -0.5) return 0.4;
  return 0;
}

/**
 * Slowest test: pick words one at a time. Each word is worth the average "want" of its letter
 * groups, and a group is worth 25% less each time it has already appeared in this test,
 * so the test spreads over many different slow/average groups instead of a few slow words.
 * `extreme` (0..1) fades that out: no decay, no repeat window, no frequency weight, and only
 * your slowest words (down to EXTREME_POOL at 1).
 */
export function slowWords(
  count: number,
  gramZ: Map<string, number>,
  bias: number,
  wZ: Map<string, number> = new Map(),
  extreme = 0,
): string[] {
  const grams = new Map(WORDS.map(({ word }) => [word, ngramsOf(word)]));
  const baseWant = (word: string, used?: Map<string, number>, decay = 1) => {
    const gs = grams.get(word)!;
    let want = 0;
    for (const g of gs) want += slowWant(gramZ.get(g)) * decay ** (used?.get(g) ?? 0);
    want = gs.length ? want / gs.length : 0;
    const wz = wZ.get(word);
    if (wz !== undefined && wz > 0) want *= 1 + Math.min(wz, 2) * 0.25; // word itself measured slow
    return want;
  };

  // in the extreme zone, keep only the slowest words (by want, ignoring variety)
  let words = WORDS;
  if (extreme > 0) {
    const n = logLerp(WORDS.length, EXTREME_POOL, extreme);
    words = [...WORDS].sort((a, b) => baseWant(b.word) - baseWant(a.word)).slice(0, n);
  }
  const DECAY = 0.75 + 0.25 * extreme; // a letter group's value after each use (1 = no decay)
  const WINDOW = Math.min(words.length - 1, Math.round(30 * (1 - extreme))); // no repeats within this many words
  const sharp = 1 + 4 * bias; // higher bias = prefer the best candidates more strongly
  const used = new Map<string, number>(); // letter group → times used in this test
  const out: string[] = [];
  const recent: string[] = [];

  while (out.length < count) {
    const cands = words
      .filter(({ word }) => !recent.includes(word))
      .map(({ word, weight }) => {
        const value = 1 - bias + bias * baseWant(word, used, DECAY);
        return { word, w: weight ** (0.5 * (1 - extreme)) * value ** sharp };
      });
    const total = cands.reduce((a, c) => a + c.w, 0);
    let r = Math.random() * total;
    let pick = cands[cands.length - 1].word;
    for (const c of cands) {
      r -= c.w;
      if (r <= 0) {
        pick = c.word;
        break;
      }
    }
    out.push(pick);
    recent.push(pick);
    if (WINDOW <= 0) recent.length = 0;
    else if (recent.length > WINDOW) recent.shift();
    for (const g of grams.get(pick)!) used.set(g, (used.get(g) ?? 0) + 1);
  }
  return out;
}

/** Spread `extra` words at random positions through `base`, never at the very start. */
export function mixIn(base: string[], extra: string[], skipStart = 3): string[] {
  const out = [...base];
  for (const w of extra) {
    const i = skipStart + Math.floor(Math.random() * Math.max(1, out.length - skipStart + 1));
    out.splice(Math.min(i, out.length), 0, w);
  }
  return out;
}
