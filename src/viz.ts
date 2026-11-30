import type { Estimate } from "./estimate";
import { boostedWords, describeBias, type Target } from "./generator";
import { kindOf, ngramsOf, showGram, type GramKind } from "./ngrams";
import { comfortableLength, gramWpm, lengthWpm, wordZScores, wpmOf, zScores, type Stats } from "./stats";

/** What the panel needs to know about the test currently on screen. */
export interface TestInfo {
  words: string[];
  fresh: Set<string>; // never-typed words mixed in for exploration
  mode: "calibration" | "boosted" | "repeat";
  bias: number;
  target: Target;
  stats: Stats; // live: updated as you type
  progress: number; // index of the word being typed
  estimate: Estimate | null; // predicted wpm, made before the test started
}

// The plain-text comparison sample is random; draw it once per test so the bar doesn't flicker.
const plainCache = new WeakMap<TestInfo, string[]>();

type Bucket = "fast" | "average" | "slow" | "untimed";
const BUCKETS: Bucket[] = ["fast", "average", "slow", "untimed"];
const BUCKET_LABEL: Record<Bucket, string> = {
  fast: "fast (z < -0.5)",
  average: "average",
  slow: "slow (z > 0.5)",
  untimed: "untimed",
};

function bucketOf(z: number | undefined): Bucket {
  if (z === undefined) return "untimed";
  if (z < -0.5) return "fast";
  if (z > 0.5) return "slow";
  return "average";
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function countBy<T>(items: T[]): Map<T, number> {
  const m = new Map<T, number>();
  for (const it of items) m.set(it, (m.get(it) ?? 0) + 1);
  return m;
}

function legend(items: [string, string][]): string {
  return `<div class="legend">${items
    .map(([cls, label]) => `<span><i class="sw ${cls}"></i>${label}</span>`)
    .join("")}</div>`;
}

/** One horizontal bar row: label | bar | value. */
function barRow(label: string, value: number, max: number, cls: string, valueText: string, tip: string): string {
  const pct = max ? (100 * value) / max : 0;
  return `<div class="row" data-tip="${esc(tip)}"><span class="rl">${esc(label)}</span><span class="track"><span class="bar ${cls}" style="width:${pct}%"></span></span><span class="rv">${esc(valueText)}</span></div>`;
}

/** A: every distinct word in this test, how often it appears, and where it came from. */
function wordsChart(info: TestInfo): string {
  const wz = wordZScores(info.stats.words);
  const counts = [...countBy(info.words)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const max = counts[0]?.[1] ?? 1;
  const LIMIT = 40;
  const sourceOf = (w: string) => (info.fresh.has(w) ? "new" : info.mode === "calibration" ? "calibration" : "boosted");
  const rows = counts.slice(0, LIMIT).map(([w, n]) => {
    const st = info.stats.words[w];
    const speed = st?.n ? `${wpmOf(st.mean)} wpm` : "never typed";
    const done = info.words.indexOf(w) < info.progress;
    const z = wz.get(w);
    const src = sourceOf(w);
    return barRow(w, n, max, `${src === "new" ? "s-new" : "s-main"}${done ? "" : " pending"}`, `×${n}${st?.n ? ` · ${wpmOf(st.mean)} wpm` : ""}`, `${w} · ${src} · ×${n} in test · ${speed}${z !== undefined ? ` · z ${z.toFixed(2)}` : ""}`);
  });
  const more = counts.length > LIMIT ? `<p class="note">+${counts.length - LIMIT} more words</p>` : "";
  const leg =
    info.mode === "calibration"
      ? ""
      : legend([
          ["s-main", `boosted (picked from your ${info.target === "fastest" ? "fast" : "slow"} words)`],
          ["s-new", "new (never typed, for calibration)"],
        ]);
  const pendingNote = '<p class="note">Faded bars: not typed yet. wpm = your speed on that word.</p>';
  return `<h4>words in this test</h4>
    <p class="note">typed ${info.progress} of ${info.words.length} words · ${counts.length} distinct, ${info.fresh.size} new · ${info.mode}${info.mode === "boosted" ? ` · bias ${describeBias(info.bias)}` : ""}</p>
    ${leg}${pendingNote}<div class="chart-rows">${rows.join("")}</div>${more}`;
}

/** B: the most frequent letter groups in this test, coloured by how fast you type them. */
export type GramView = "pair" | "triple" | "space";
const inView = (k: GramKind, v: GramView) => (v === "space" ? k === "start" || k === "end" : k === v);

function gramsChart(info: TestInfo, z: Map<string, number>, view: GramView): string {
  const grams = info.words.flatMap(ngramsOf).filter((g) => inView(kindOf(g), view));
  const counts = [...countBy(grams)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 25);
  const max = counts[0]?.[1] ?? 1;
  const rows = counts.map(([g, n]) => {
    const st = info.stats.grams[g];
    const b = bucketOf(z.get(g));
    const ms = st?.n ? `${Math.round(st.mean)}ms · ${gramWpm(g, st.mean)} wpm` : "untimed";
    return barRow(showGram(g), n, max, `b-${b}`, `×${n} · ${ms}`, `"${showGram(g)}" · ×${n} in test · ${b}${st?.n ? ` · ${Math.round(st.mean)} ms · ${gramWpm(g, st.mean)} wpm · avg over ${st.n} · ${st.err} errors` : ""}`);
  });
  return `<div class="chart-rows">${rows.join("") || '<p class="note">No letter groups.</p>'}</div>`;
}

/** C: share of all letter-group occurrences by speed bucket, this test vs. plain (bias 0) text. */
function distChart(info: TestInfo, z: Map<string, number>): string {
  const share = (words: string[]) => {
    const grams = words.flatMap(ngramsOf);
    const c = countBy(grams.map((g) => bucketOf(z.get(g))));
    return BUCKETS.map((b) => (100 * (c.get(b) ?? 0)) / Math.max(1, grams.length));
  };
  let plain = plainCache.get(info);
  if (!plain) {
    plain = boostedWords(600, z, 0);
    plainCache.set(info, plain);
  }
  const typed = info.words.slice(0, info.progress);
  const bar = (label: string, vals: number[]) =>
    `<div class="stack-row"><span class="rl wide">${label}</span><span class="stack">${vals
      .map((v, i) =>
        v > 0
          ? `<span class="seg b-${BUCKETS[i]}" style="flex-basis:${v}%" data-tip="${label} · ${BUCKETS[i]} · ${v.toFixed(1)}% of letter groups">${v >= 9 ? `${Math.round(v)}%` : ""}</span>`
          : "",
      )
      .join("")}</span></div>`;
  return `<h4>letter-group speed mix</h4>
    <p class="note">Share of every pair, group of 3 and space transition in the text, by how fast you type it.</p>
    ${legend(BUCKETS.map((b) => [`b-${b}`, BUCKET_LABEL[b]]))}
    ${bar("this test", share(info.words))}
    ${bar("plain text", share(plain))}
    ${typed.length ? bar("typed so far", share(typed)) : '<p class="note">Start typing to see the "typed so far" bar.</p>'}`;
}

/** D: your WPM at each word length, with the comfortable length the fastest test aims for. */
function lengthChart(info: TestInfo): string {
  const byLen = [...lengthWpm(info.stats.words)];
  if (!byLen.length) return "";
  const best = comfortableLength(info.stats.words);
  const max = Math.max(...byLen.map(([, v]) => v.wpm));
  const inTest = countBy(info.words.map((w) => w.length));
  const rows = byLen.map(([len, { wpm, n }]) =>
    barRow(
      `${len} ltr${len === best ? " ★" : ""}`,
      wpm,
      max,
      len === best ? "s-main" : "s-main dim",
      `${wpm} wpm · n ${n}`,
      `${len}-letter words · ${wpm} wpm over ${n} samples · ${inTest.get(len) ?? 0} in this test${len === best ? " · comfortable length" : ""}`,
    ),
  );
  return `<h4>wpm by word length</h4>
    <p class="note">★ = comfortable length (smoothed with neighbours, needs 3+ samples)${best === undefined ? " · not enough data yet" : ""}. Fastest tests favour words near it.</p>
    <div class="chart-rows">${rows.join("")}</div>`;
}

/** Predicted WPM for this test, worked out before it started. */
function estimateBlock(e: Estimate | null): string {
  if (!e) return `<h4>predicted wpm</h4><p class="note">Finish a test first, then each new test gets a prediction.</p>`;
  const corr =
    e.history > 0
      ? `self-correction ×${e.factor.toFixed(2)} from your last ${e.history} test${e.history === 1 ? "" : "s"}`
      : "no past tests to correct against yet";
  return `<h4>predicted wpm</h4>
    <div class="estimate" data-tip="raw ${e.raw} wpm from your timings × ${e.factor.toFixed(2)} correction · about ${e.words} words in the time limit · ${Math.round(e.coverage * 100)}% of key gaps from your own data, the rest from your averages"><span class="est-value">${e.wpm}</span><span class="note">raw ${e.raw} · ${corr} · ${Math.round(e.coverage * 100)}% from your own timings</span></div>`;
}

export function renderViz(el: HTMLElement, info: TestInfo | null, view: GramView): void {
  if (!info) {
    el.innerHTML = "";
    return;
  }
  const z = zScores(info.stats.grams);
  el.innerHTML = `
    ${estimateBlock(info.estimate)}
    ${distChart(info, z)}
    <h4>top letter groups in this test</h4>
    <div class="toggle">${(
      [
        ["pair", "pairs"],
        ["triple", "groups of 3"],
        ["space", "space ␣"],
      ] as const
    )
      .map(([v, label]) => `<button data-view="${v}" class="${view === v ? "on" : ""}">${label}</button>`)
      .join("")}</div>
    ${view === "space" ? '<p class="note">␣t = space → next word\'s first letter (includes the pause to start a word). e␣ = last letter → space. Ranked only against their own kind.</p>' : ""}
    ${legend(BUCKETS.map((b) => [`b-${b}`, b]))}
    ${gramsChart(info, z, view)}
    ${lengthChart(info)}
    ${wordsChart(info)}`;
}

/** One shared tooltip for every element with data-tip inside `root`. */
export function attachTooltip(root: HTMLElement): void {
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  document.body.appendChild(tip);
  root.addEventListener("mousemove", (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-tip]");
    if (!t) {
      tip.hidden = true;
      return;
    }
    tip.textContent = t.dataset.tip ?? "";
    tip.hidden = false;
    const x = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
    tip.style.transform = `translate(${x}px, ${e.clientY + 14}px)`;
  });
  root.addEventListener("mouseleave", () => (tip.hidden = true));
}
