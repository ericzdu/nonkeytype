import { describe, expect, it } from "vitest";
import { calibrationWords } from "./calibration";
import { boostedWords } from "./generator";
import { COMMON_BIGRAMS, bigramsOf, ngramsOf, trigramsOf } from "./ngrams";
import { addSample, wordZ, wordZScores, zScores, type Stats } from "./stats";
import { Timer } from "./timing";

describe("ngrams", () => {
  it("extracts bigrams and trigrams", () => {
    expect(bigramsOf("there")).toEqual(["th", "he", "er", "re"]);
    expect(trigramsOf("there")).toEqual(["the", "her", "ere"]);
  });
});

describe("calibration", () => {
  it("covers all common bigrams in a 30s test", () => {
    const seen = new Set(calibrationWords(105).flatMap(bigramsOf));
    expect(COMMON_BIGRAMS.filter((b) => !seen.has(b))).toEqual([]);
  });
  it("never repeats a word", () => {
    const ws = calibrationWords(210);
    expect(new Set(ws).size).toBe(ws.length);
  });
});

describe("timing", () => {
  it("records per-char word time and n-gram gaps", () => {
    const stats: Stats = { grams: {}, words: {} };
    const t = new Timer(stats);
    "the".split("").forEach((c, i) => t.correct(c, 1000 + i * 100));
    t.wordBreak("the", true, 1300);
    expect(stats.words.the.mean).toBe(100);
    expect(stats.grams.th.mean).toBe(100);
    expect(stats.grams.the.mean).toBe(200);
  });
});

describe("generator", () => {
  // Fake typist: each letter group has a fixed speed; a word's speed is its groups' mean.
  const speed = new Map<string, number>();
  const msOf = (g: string) => {
    if (!speed.has(g)) speed.set(g, 60 + Math.random() * 160);
    return speed.get(g)!;
  };
  const wordMs = (w: string) => {
    const gs = bigramsOf(w);
    return gs.length ? gs.reduce((a, g) => a + msOf(g), 0) / gs.length : 150;
  };
  const avgMs = (ws: string[]) => ws.reduce((a, w) => a + wordMs(w), 0) / ws.length;

  it("boosted text is faster for the typist than the calibration text", () => {
    const cal = calibrationWords(105);
    const stats: Stats = { grams: {}, words: {} };
    for (const w of cal) {
      for (const g of ngramsOf(w)) addSample(stats.grams, g, g.length === 2 ? msOf(g) : msOf(g.slice(0, 2)) + msOf(g.slice(1)));
      addSample(stats.words, w, wordMs(w));
    }
    const z = zScores(stats.grams);
    const wz = wordZScores(stats.words);
    const plain = avgMs(boostedWords(1000, z, 0, { wZ: wz }));
    const boosted = avgMs(boostedWords(1000, z, 0.85, { wZ: wz }));
    expect(boosted).toBeLessThan(avgMs(cal) * 0.9);
    expect(boosted).toBeLessThan(plain * 0.9);
    const slowWs = boostedWords(105, z, -0.85, { wZ: wz });
    const slowest = avgMs(slowWs);
    // ~1.14x on average; spread over many groups, so a single 105-word test is noisy
    expect(slowest).toBeGreaterThan(plain * 1.05);
  });
});

describe("exploration", () => {
  it("picks only never-typed words and mixes them in after the start", async () => {
    const { explorationWords } = await import("./calibration");
    const { mixIn } = await import("./generator");
    const stats: Stats = { grams: {}, words: {} };
    for (const w of calibrationWords(105)) addSample(stats.words, w, 100);
    const fresh = explorationWords(11, stats);
    expect(fresh).toHaveLength(11);
    expect(fresh.every((w) => !stats.words[w])).toBe(true);
    expect(new Set(fresh).size).toBe(11);
    const mixed = mixIn(["a", "b", "c", "d", "e"], ["X", "Y"]);
    expect(mixed).toHaveLength(7);
    expect(mixed.slice(0, 3)).toEqual(["a", "b", "c"]);
  });
});

describe("wpm", () => {
  it("converts ms per char to wpm", async () => {
    const { wpmOf } = await import("./stats");
    expect(wpmOf(100)).toBe(120); // 100ms per char = 10 chars/s = 120 wpm
    expect(wpmOf(0)).toBe(0);
  });
});

describe("gram wpm", () => {
  it("uses key gaps, not letters", async () => {
    const { gramWpm } = await import("./stats");
    expect(gramWpm("th", 100)).toBe(120); // one gap of 100ms
    expect(gramWpm("the", 200)).toBe(120); // two gaps of 100ms
  });
});

describe("slowest variety", () => {
  it("spreads a 30s test over many words and letter groups", () => {
    const stats: Stats = { grams: {}, words: {} };
    for (const w of calibrationWords(105)) for (const g of ngramsOf(w)) addSample(stats.grams, g, 50 + Math.random() * 200);
    // one extreme outlier word that used to swallow the test
    addSample(stats.words, "interesting", 900);
    for (const w of calibrationWords(105)) addSample(stats.words, w, 100 + Math.random() * 40);
    const ws = boostedWords(105, zScores(stats.grams), -1, { wZ: wordZScores(stats.words) });
    const counts = new Map<string, number>();
    ws.forEach((w) => counts.set(w, (counts.get(w) ?? 0) + 1));
    expect(new Set(ws).size).toBeGreaterThan(60);
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(4);
    expect(new Set(ws.flatMap(bigramsOf)).size).toBeGreaterThan(80);
  });
});

describe("word length", () => {
  it("word time includes the gap after the previous space", () => {
    const stats: Stats = { grams: {}, words: {} };
    const t = new Timer(stats);
    t.wordBreak("x", false, 900); // previous word's space at 900
    "the".split("").forEach((c, i) => t.correct(c, 1000 + i * 100));
    t.wordBreak("the", true, 1300);
    expect(stats.words.the.mean).toBe(100); // 900 → 1300 over 4 intervals
  });

  it("finds the comfortable length and fastest mode leans toward it", async () => {
    const { comfortableLength } = await import("./stats");
    const stats: Stats = { grams: {}, words: {} };
    // typist is fastest on 7-letter words
    for (const w of calibrationWords(210)) addSample(stats.words, w, 80 + 12 * Math.abs(w.length - 7));
    expect(comfortableLength(stats.words)).toBe(7);
    const ws = boostedWords(500, new Map(), 0.85, { comfortable: 7 });
    const avgLen = ws.reduce((a, w) => a + w.length, 0) / ws.length;
    expect(avgLen).toBeGreaterThan(5.5);
    expect(avgLen).toBeLessThan(8.5);
  });
});

describe("space transitions", () => {
  it("times letter → space and space → letter", () => {
    const stats: Stats = { grams: {}, words: {} };
    const t = new Timer(stats);
    "to".split("").forEach((c, i) => t.correct(c, 1000 + i * 100)); // t@1000 o@1100
    t.wordBreak("to", true, 1180); // o → space: 80ms
    "be".split("").forEach((c, i) => t.correct(c, 1300 + i * 100)); // space → b: 120ms
    t.wordBreak("be", true, 1490);
    expect(stats.grams["o "].mean).toBe(80);
    expect(stats.grams[" b"].mean).toBe(120);
    expect(stats.grams["e "].mean).toBe(90);
  });

  it("skips the end transition after a backspace and blames a wrong first letter", () => {
    const stats: Stats = { grams: {}, words: {} };
    const t = new Timer(stats);
    t.wordBreak("x", false, 900);
    t.wrong("go", 0); // typed the wrong first letter
    t.backspace();
    t.correct("g", 1200);
    t.correct("o", 1300);
    t.correct("x", 1350); // pretend an extra key was then deleted
    t.backspace();
    t.wordBreak("go", true, 1600);
    expect(stats.grams[" g"]).toEqual({ mean: 0, n: 0, err: 1 });
    expect(stats.grams["o "]).toBeUndefined();
  });

  it("ranks word starts only against other word starts", () => {
    const s: Stats["grams"] = {};
    for (const [g, ms] of [["th", 60], ["he", 70], ["er", 80], [" t", 200], [" a", 260], [" s", 320]] as const) {
      addSample(s, g, ms);
      addSample(s, g, ms);
    }
    const z = zScores(s);
    expect(z.get(" t")!).toBeLessThan(0); // fastest start, even though slower than every pair
    expect(z.get("th")!).toBeLessThan(0);
  });
});

describe("signed bias and extreme zone", () => {
  const setup = () => {
    const stats: Stats = { grams: {}, words: {} };
    for (const w of calibrationWords(210)) {
      for (const g of ngramsOf(w)) addSample(stats.grams, g, 50 + Math.random() * 200);
      addSample(stats.words, w, 80 + Math.random() * 80);
    }
    return { z: zScores(stats.grams), wz: wordZScores(stats.words) };
  };
  const distinct = (ws: string[]) => new Set(ws).size;

  it("splits the slider value", async () => {
    const { splitBias } = await import("./generator");
    expect(splitBias(0.5)).toEqual({ target: "fastest", strength: 0.5, extreme: 0 });
    expect(splitBias(-1.5)).toEqual({ target: "slowest", strength: 1, extreme: 0.5 });
    expect(splitBias(-3)).toEqual({ target: "slowest", strength: 1, extreme: 1 });
  });

  it("narrows to ~10 words at ±200 and stays varied at ±100", () => {
    const { z, wz } = setup();
    for (const v of [2, -2]) expect(distinct(boostedWords(105, z, v, { wZ: wz }))).toBeLessThanOrEqual(10);
    expect(distinct(boostedWords(105, z, -1, { wZ: wz }))).toBeGreaterThan(60);
    const mid = distinct(boostedWords(105, z, 1.5, { wZ: wz }));
    expect(mid).toBeLessThanOrEqual(distinct(boostedWords(105, z, 1, { wZ: wz })));
  });

  it("extreme fastest is faster, extreme slowest slower", () => {
    const { z, wz } = setup();
    const avgZ = (ws: string[]) => ws.reduce((a, w) => a + wordZ(w, z), 0) / ws.length;
    expect(avgZ(boostedWords(300, z, 2, { wZ: wz }))).toBeLessThan(avgZ(boostedWords(300, z, 1, { wZ: wz })));
    expect(avgZ(boostedWords(300, z, -2, { wZ: wz }))).toBeGreaterThan(avgZ(boostedWords(300, z, -1, { wZ: wz })));
  });
});

describe("wpm estimate", () => {
  const even = (ms: number, err = 0): Stats => {
    const s: Stats = { grams: {}, words: {} };
    for (const w of ["the", "and", "that", "with"]) {
      for (const g of [...bigramsOf(w), " " + w[0], w[w.length - 1] + " "]) s.grams[g] = { mean: ms, n: 3, err };
    }
    return s;
  };

  it("predicts 120 wpm when every key gap is 100ms", async () => {
    const { estimateWpm } = await import("./estimate");
    const e = estimateWpm(["the", "and", "that", "with", "the", "and"], even(100), 30, false)!;
    // first word has no start gap (the timer starts on the first key), so slightly above 120
    expect(e.raw).toBeGreaterThanOrEqual(120);
    expect(e.raw).toBeLessThan(126);
    expect(e.coverage).toBe(1);
  });

  it("lowers the prediction for mistakes and has nothing to say without data", async () => {
    const { estimateWpm } = await import("./estimate");
    const ws = ["the", "and", "that", "with"];
    expect(estimateWpm(ws, even(100, 1), 30, false)!.raw).toBeLessThan(estimateWpm(ws, even(100), 30, false)!.raw);
    expect(estimateWpm(ws, { grams: {}, words: {} }, 30, false)).toBeNull();
  });

  it("stops at the words you'd reach in the time limit", async () => {
    const { estimateWpm } = await import("./estimate");
    const ws = Array.from({ length: 200 }, () => "the");
    // 4 gaps × 100ms = 0.4s per word → ~38 words in 15s
    const e = estimateWpm(ws, even(100), 15, false)!;
    expect(e.words).toBeGreaterThan(35);
    expect(e.words).toBeLessThan(41);
  });
});
