import { Timer } from "./timing";
import type { Stats } from "./stats";

export interface CharCounts {
  correct: number; // right letter in the right place
  incorrect: number; // wrong letter
  extra: number; // typed past the end of a word
  missed: number; // letters skipped when moving on with space
}

export interface TestResult {
  wpm: number;
  raw: number;
  acc: number;
  correctChars: number;
  wrongChars: number;
  seconds: number;
  history: number[]; // wpm so far, each second
  rawHistory: number[]; // raw wpm within each second (all keys typed that second)
  errHistory: number[]; // wrong keys within each second
  chars: CharCounts;
  consistency: number; // 0-100, how steady your raw speed was second to second
  words: string[]; // the test's words, for "repeat test"
}

/** Typing engine: renders words, handles input, runs the timer. */
export class TypingTest {
  private typed: string[] = [""];
  private idx = 0;
  private startedAt = 0;
  private tick = 0;
  private keysCorrect = 0;
  private keysWrong = 0;
  private history: number[] = [];
  private keyLog: { t: number; ok: boolean }[] = []; // every letter/space key, for per-second stats
  private timer: Timer;
  private done = false;
  private list: HTMLElement;
  private caret: HTMLElement;
  private idleTimer = 0;

  constructor(
    private root: HTMLElement,
    private words: string[],
    private seconds: number,
    stats: Stats,
    private onTime: (left: number) => void,
    private onDone: (r: TestResult) => void,
    private onKey: (idx: number) => void = () => {},
  ) {
    this.timer = new Timer(stats);
    // One caret for the whole test, moved with a CSS transition instead of re-rendered per word.
    this.root.innerHTML = '<div class="list"></div><div class="caret idle"></div>';
    this.list = this.root.querySelector<HTMLElement>(".list")!;
    this.caret = this.root.querySelector<HTMLElement>(".caret")!;
    this.caret.classList.add("instant");
    this.render();
    requestAnimationFrame(() => this.caret.classList.remove("instant"));
  }

  /** True once the first key has been typed. */
  get started(): boolean {
    return this.startedAt > 0;
  }

  destroy(): void {
    clearInterval(this.tick);
    clearTimeout(this.idleTimer);
    this.done = true;
  }

  key(e: KeyboardEvent): void {
    if (this.done) return;
    if (e.ctrlKey || e.metaKey || e.altKey) {
      if (e.key === "Backspace" && (e.ctrlKey || e.altKey)) {
        this.typed[this.idx] = "";
        this.timer.backspace();
      }
      else return;
    } else if (e.key === "Backspace") {
      this.timer.backspace();
      if (this.typed[this.idx] === "" && this.idx > 0 && this.typed[this.idx - 1] !== this.words[this.idx - 1]) {
        this.idx--;
      } else {
        this.typed[this.idx] = this.typed[this.idx].slice(0, -1);
      }
    } else if (e.key === " ") {
      if (this.typed[this.idx] === "") return;
      this.start();
      const ok = this.typed[this.idx] === this.words[this.idx];
      this.keyLog.push({ t: performance.now(), ok });
      this.timer.wordBreak(this.words[this.idx], ok);
      this.idx++;
      this.typed[this.idx] ??= "";
      if (ok) this.keysCorrect++;
      else this.keysWrong++;
    } else if (e.key.length === 1) {
      this.start();
      const word = this.words[this.idx];
      const cur = this.typed[this.idx];
      const pos = cur.length;
      const good = word[pos] === e.key && word.startsWith(cur);
      this.keyLog.push({ t: performance.now(), ok: good });
      if (good) {
        this.keysCorrect++;
        this.timer.correct(e.key);
      } else {
        this.keysWrong++;
        this.timer.wrong(word, pos);
      }
      this.typed[this.idx] = cur + e.key;
    } else return;
    e.preventDefault();
    this.render();
    this.onKey(this.idx);
  }

  private start(): void {
    if (this.startedAt) return;
    this.startedAt = performance.now();
    this.onTime(this.seconds);
    this.tick = window.setInterval(() => {
      const el = (performance.now() - this.startedAt) / 1000;
      this.history.push(this.wpmAt(el));
      const left = Math.max(0, Math.ceil(this.seconds - el));
      this.onTime(left);
      if (el >= this.seconds) this.finish();
    }, 1000);
  }

  private correctChars(includeCurrent: boolean): number {
    let n = 0;
    const last = includeCurrent ? this.idx : this.idx - 1;
    for (let i = 0; i <= last; i++) {
      const t = this.typed[i] ?? "";
      if (i < this.idx && t === this.words[i]) n += t.length + 1;
      else if (i === this.idx && this.words[i].startsWith(t)) n += t.length;
    }
    return n;
  }

  private wpmAt(sec: number): number {
    return Math.round((this.correctChars(true) / 5) * (60 / Math.max(sec, 0.001)));
  }

  private finish(): void {
    clearInterval(this.tick);
    this.done = true;
    const correct = this.correctChars(true);
    const typedTotal = this.typed.reduce((a, t) => a + t.length, 0) + this.idx;

    // per-second raw speed and errors
    const rawHistory = new Array(this.seconds).fill(0);
    const errHistory = new Array(this.seconds).fill(0);
    for (const k of this.keyLog) {
      const sec = Math.min(this.seconds - 1, Math.floor((k.t - this.startedAt) / 1000));
      if (sec < 0) continue;
      rawHistory[sec] += 12; // one key in a second = 1/5 word per second = 12 wpm
      if (!k.ok) errHistory[sec]++;
    }

    // consistency: 100 minus the coefficient of variation of per-second raw speed (as %), floored at 0
    const mean = rawHistory.reduce((a, b) => a + b, 0) / rawHistory.length;
    const sd = Math.sqrt(rawHistory.reduce((a, b) => a + (b - mean) ** 2, 0) / rawHistory.length);
    const consistency = mean > 0 ? Math.max(0, Math.round(100 * (1 - sd / mean))) : 0;

    // character breakdown over every word you reached
    const chars = { correct: 0, incorrect: 0, extra: 0, missed: 0 };
    for (let i = 0; i <= this.idx && i < this.words.length; i++) {
      const w = this.words[i];
      const t = this.typed[i] ?? "";
      for (let j = 0; j < Math.min(w.length, t.length); j++) {
        if (t[j] === w[j]) chars.correct++;
        else chars.incorrect++;
      }
      if (t.length > w.length) chars.extra += t.length - w.length;
      if (i < this.idx && t.length < w.length) chars.missed += w.length - t.length;
    }

    this.onDone({
      rawHistory,
      errHistory,
      chars,
      consistency,
      words: this.words,
      wpm: Math.round((correct / 5) * (60 / this.seconds)),
      raw: Math.round((typedTotal / 5) * (60 / this.seconds)),
      acc: Math.round((100 * this.keysCorrect) / Math.max(1, this.keysCorrect + this.keysWrong)),
      correctChars: correct,
      wrongChars: this.keysWrong,
      seconds: this.seconds,
      history: this.history,
    });
  }

  private render(): void {
    const html: string[] = [];
    const end = Math.min(this.words.length, this.idx + 60);
    for (let i = 0; i < end; i++) {
      const w = this.words[i];
      const t = this.typed[i] ?? "";
      const active = i === this.idx;
      const wordErr = i < this.idx && t !== w;
      let inner = "";
      const len = Math.max(w.length, t.length);
      for (let j = 0; j < len; j++) {
        if (j >= w.length) inner += `<span class="ch extra">${t[j]}</span>`;
        else if (j >= t.length) inner += `<span class="ch">${w[j]}</span>`;
        else inner += `<span class="ch ${t[j] === w[j] ? "ok" : "bad"}">${w[j]}</span>`;
      }
      html.push(`<span class="word${active ? " active" : ""}${wordErr ? " err" : ""}">${inner}</span>`);
    }
    this.list.innerHTML = html.join(" ");
    // keep the active word on line 2 of 3. Measure from the first word, not the page,
    // so the page layout and the current transform don't affect it.
    const act = this.list.querySelector<HTMLElement>(".word.active");
    const first = this.list.firstElementChild as HTMLElement | null;
    if (act && first) {
      const lineH = parseFloat(getComputedStyle(this.root).lineHeight) || act.offsetHeight;
      const line = Math.round((act.offsetTop - first.offsetTop) / lineH);
      this.root.style.transform = `translateY(${-Math.max(0, line - 1) * lineH}px)`;
      this.placeCaret(act);
    }
  }

  /** Slide the caret to the left edge of the next letter (or the right edge of the last one). */
  private placeCaret(act: HTMLElement): void {
    const chars = act.querySelectorAll<HTMLElement>(".ch");
    const pos = (this.typed[this.idx] ?? "").length;
    const ch = chars[Math.min(pos, chars.length - 1)];
    if (!ch) return;
    const x = act.offsetLeft + ch.offsetLeft + (pos >= chars.length ? ch.offsetWidth : 0);
    const y = act.offsetTop + ch.offsetTop;
    this.caret.style.height = `${ch.offsetHeight}px`;
    this.caret.style.transform = `translate(${x}px, ${y}px)`;
    // solid while typing, blink again once idle
    this.caret.classList.remove("idle");
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => this.caret.classList.add("idle"), 600);
  }
}
