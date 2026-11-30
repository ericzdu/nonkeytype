import "./style.css";
import { calibrationWords, explorationWords } from "./calibration";
import { boostedWords, describeBias, mixIn, splitBias } from "./generator";
import { estimateWpm, recordResult } from "./estimate";
import { renderResults } from "./results";
import { getBias, setupSettings, type Panel } from "./settings";
import { comfortableLength, loadStats, saveStats, wordZScores, zScores } from "./stats";
import { TypingTest } from "./test";

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const wordsEl = $("#words");
const timeEl = $("#time");
const resultsEl = $("#results");
const testEl = $("#test");
const panel = $("#panel");

const CAL_KEY = "att.calibrated";
const EXPLORE_SHARE = 0.1; // share of each boosted test given to never-typed words
let seconds = 30;
let test: TypingTest | null = null;

/** Start a test. Pass `repeat` to type the same words again. */
function newTest(repeat?: string[]): void {
  test?.destroy();
  const stats = loadStats();
  const calibrated = localStorage.getItem(CAL_KEY) === "1";
  const count = Math.ceil(seconds * 3.5);
  const bias = getBias(); // signed, -2..2
  const { target, extreme } = splitBias(bias);
  // past ±100 the new-word share fades out with the other variety rules
  const nNew = Math.round(count * EXPLORE_SHARE * (1 - extreme));
  const fresh = calibrated && !repeat ? explorationWords(nNew, stats) : [];
  const words = repeat
    ? repeat
    : calibrated
    ? mixIn(
        boostedWords(count - nNew, zScores(stats.grams), bias, {
          wZ: wordZScores(stats.words),
          comfortable: comfortableLength(stats.words),
        }),
        fresh,
      )
    : calibrationWords(count, stats.grams);
  // live stats object: the Timer updates it on every key, and the panel redraws from it
  // predicted before the first key, from the stats as they are now
  const estimate = estimateWpm(words, stats, seconds);
  const mode = repeat ? "repeat" : calibrated ? "boosted" : "calibration";
  panelApi?.setTest({ words, fresh: new Set(fresh), mode, bias, target, stats, progress: 0, estimate });
  const testType = `time ${seconds} · ${mode === "boosted" ? describeBias(bias) : mode}`;
  resultsEl.hidden = true;
  testEl.hidden = false;
  wordsEl.style.transform = "";
  timeEl.textContent = String(seconds);
  test = new TypingTest(
    wordsEl,
    words,
    seconds,
    stats,
    (left) => (timeEl.textContent = String(left)),
    (r) => {
      saveStats(stats);
      localStorage.setItem(CAL_KEY, "1");
      testEl.hidden = true;
      resultsEl.hidden = false;
      renderResults(resultsEl, r, estimate, {
        testType,
        onNext: () => newTest(),
        onRepeat: () => newTest(r.words),
      });
      if (estimate) recordResult(estimate.raw, r.wpm);
      panelApi.refresh();
    },
    (idx) => panelApi.live(idx),
  );
}

const panelApi: Panel = setupSettings(
  panel,
  () => {
    localStorage.removeItem(CAL_KEY);
    newTest();
  },
  () => {
    if (testEl.hidden || !test?.started) newTest(); // don't throw away a test in progress
  },
);

document.querySelectorAll<HTMLButtonElement>("[data-time]").forEach((b) => {
  b.onclick = () => {
    seconds = Number(b.dataset.time);
    document.querySelectorAll("[data-time]").forEach((x) => x.classList.toggle("on", x === b));
    b.blur();
    newTest();
  };
});

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "b") {
    e.preventDefault();
    panelApi.toggle();
    return;
  }
  if ((e.target as HTMLElement).closest("#panel")) return;
  if (e.key === "Tab") {
    e.preventDefault();
    newTest();
    return;
  }
  if (!testEl.hidden) test?.key(e);
});

newTest();
