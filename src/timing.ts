import { addError, addSample, type Stats } from "./stats";

const MAX_MS = 1500;

/**
 * Tracks keystroke times within the current word.
 * Call `correct(char)` / `wrong(word, pos)` for each key and `wordBreak(word, ok)` on space.
 */
export class Timer {
  private times: number[] = [];
  private chars: string[] = [];
  private clean = true; // no mistakes since last timestamp chain
  private wordStart = 0; // time of the word's first correct key
  private lastSpace = 0; // time the previous word was finished
  private wordErr = false;
  private atWordStart = true; // no key pressed yet in this word
  private lastKeyClean = false; // last key was a correct letter (no backspace since)

  constructor(private stats: Stats) {}

  correct(ch: string, t = performance.now()): void {
    if (!this.wordStart) this.wordStart = t;
    if (this.atWordStart && this.lastSpace > 0) {
      // space → first letter of the word
      const dt = t - this.lastSpace;
      if (dt > 0 && dt < MAX_MS) addSample(this.stats.grams, " " + ch, dt);
    }
    this.atWordStart = false;
    this.lastKeyClean = true;
    if (!this.clean) {
      // a correction broke the rhythm; restart the chain from this key
      this.times = [];
      this.chars = [];
      this.clean = true;
    }
    this.times.push(t);
    this.chars.push(ch);
    const g = this.stats.grams;
    const i = this.times.length - 1;
    if (i >= 1) {
      const dt = this.times[i] - this.times[i - 1];
      if (dt > 0 && dt < MAX_MS) addSample(g, this.chars[i - 1] + ch, dt);
    }
    if (i >= 2) {
      const dt = this.times[i] - this.times[i - 2];
      if (dt > 0 && dt < MAX_MS * 2) addSample(g, this.chars.slice(i - 2).join(""), dt);
    }
  }

  /** A wrong key at position `pos` of `word`: blame the n-grams ending at that letter, and the word. */
  wrong(word: string, pos: number): void {
    const g = this.stats.grams;
    if (pos >= 1 && pos < word.length) addError(g, word.slice(pos - 1, pos + 1));
    if (pos >= 2 && pos < word.length) addError(g, word.slice(pos - 2, pos + 1));
    if (pos === 0 && this.atWordStart) addError(g, " " + word[0]);
    this.atWordStart = false;
    this.lastKeyClean = false;
    this.clean = false;
    this.wordErr = true;
  }

  /** Backspace: the time spent deleting shouldn't count toward the next pair, so restart the chain. */
  backspace(): void {
    this.times = [];
    this.chars = [];
    this.clean = true;
    this.atWordStart = false;
    this.lastKeyClean = false;
  }

  /** Space pressed after `word`; `ok` = it was typed correctly. */
  wordBreak(word: string, ok: boolean, t = performance.now()): void {
    if (ok && this.lastKeyClean && this.times.length) {
      // last letter → space
      const dt = t - this.times[this.times.length - 1];
      if (dt > 0 && dt < MAX_MS) addSample(this.stats.grams, word[word.length - 1] + " ", dt);
    }
    if (this.wordErr || !ok) addError(this.stats.words, word);
    if (ok && this.wordStart && word.length >= 2) {
      // Count from the previous space when we have one, so the pause to start a new word is included:
      // previous space → this space spans word.length + 1 key intervals (the word plus its space).
      // For the first word of a test, fall back to first key → space (word.length intervals).
      const gap = this.wordStart - this.lastSpace;
      const fromSpace = this.lastSpace > 0 && gap > 0 && gap < MAX_MS;
      const perChar = fromSpace ? (t - this.lastSpace) / (word.length + 1) : (t - this.wordStart) / word.length;
      if (perChar > 0 && perChar < MAX_MS) addSample(this.stats.words, word, perChar);
    }
    this.lastSpace = t;
    this.times = [];
    this.chars = [];
    this.clean = true;
    this.wordStart = 0;
    this.wordErr = false;
    this.atWordStart = true;
    this.lastKeyClean = false;
  }
}
