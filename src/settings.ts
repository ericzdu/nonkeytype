import { gramWpm, loadStats, resetStats, score, wpmOf, type StatMap } from "./stats";
import { clearHistory } from "./estimate";
import { describeBias } from "./generator";
import { showGram } from "./ngrams";
import { attachTooltip, renderViz, type GramView, type TestInfo } from "./viz";

const BIAS_KEY = "att.bias2"; // signed, -2..2 (slider / 100)
const OLD_BIAS_KEY = "att.bias"; // 0..1, with a separate fastest/slowest choice
const OLD_TARGET_KEY = "att.target";

/** Signed bias: + = fastest, - = slowest, past ±1 = extreme. Default +0.85. */
export function getBias(): number {
  const raw = localStorage.getItem(BIAS_KEY);
  if (raw !== null && Number.isFinite(Number(raw))) return Number(raw);
  // carry over the old slider + fastest/slowest switch
  const old = localStorage.getItem(OLD_BIAS_KEY);
  const v = old !== null && Number.isFinite(Number(old)) ? Number(old) : 0.85;
  const signed = localStorage.getItem(OLD_TARGET_KEY) === "slowest" ? -v : v;
  localStorage.setItem(BIAS_KEY, String(signed));
  localStorage.removeItem(OLD_BIAS_KEY);
  localStorage.removeItem(OLD_TARGET_KEY);
  return signed;
}

/** Words show WPM; letter groups show both ms and WPM. */
function table(stats: StatMap, head: string, limit = Infinity, kind: "words" | "grams" = "grams"): string {
  const wpm = kind === "words";
  const rows = Object.entries(stats)
    .filter(([, s]) => s.n >= 1)
    .sort((a, b) => score(a[1]) - score(b[1]))
    .slice(0, limit);
  if (!rows.length) return "<p>No data yet. Finish a test first.</p>";
  return `<table><thead><tr><th>${head}</th>${wpm ? "<th>wpm</th>" : "<th>ms</th><th>wpm</th>"}<th>n</th><th>err</th></tr></thead><tbody>${rows
    .map(([g, s]) => `<tr><td>${showGram(g)}</td>${wpm ? `<td>${wpmOf(s.mean)}</td>` : `<td>${Math.round(s.mean)}</td><td>${gramWpm(g, s.mean)}</td>`}<td>${s.n}</td><td>${s.err}</td></tr>`)
    .join("")}</tbody></table>`;
}

export interface Panel {
  toggle(): void;
  setTest(info: TestInfo): void;
  refresh(): void;
  /** Called on every keystroke with the index of the word being typed. */
  live(progress: number): void;
}

/** Dev panel (shown by default for now), toggled with Ctrl+Shift+B. */
export function setupSettings(panel: HTMLElement, onRecalibrate: () => void, onBiasDone: () => void): Panel {
  let info: TestInfo | null = null;
  let gramView: GramView = "pair";
  let liveTimer = 0;
  attachTooltip(panel);
  // Delegated: the charts (and their toggle) are redrawn live while typing, which would drop
  // per-button handlers.
  panel.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-view]");
    if (!b) return;
    gramView = b.dataset.view as GramView;
    b.blur();
    const viz = panel.querySelector<HTMLElement>("#viz");
    if (viz) renderViz(viz, info, gramView);
  });

  const render = () => {
    const val = Math.round(getBias() * 100);
    const stats = loadStats();
    panel.innerHTML = `
      <h3>dev panel <span class="note">ctrl+shift+b</span></h3>
      <div class="bias">
        <div class="bias-head"><span>bias</span><span id="biasv">${describeBias(val / 100)}</span></div>
        <input id="bias" type="range" min="-200" max="200" step="5" value="${val}" list="bias-ticks">
        <datalist id="bias-ticks"><option value="-200"></option><option value="-100"></option><option value="0"></option><option value="100"></option><option value="200"></option></datalist>
        <div class="bias-scale"><span>-200</span><span>-100</span><span>0</span><span>100</span><span>200</span></div>
        <div class="bias-zones"><span class="x">extreme</span><span>slowest</span><span>fastest</span><span class="x">extreme</span></div>
      </div>
      <p class="note">Past ±100 the variety rules fade out, down to your 10 best/worst words at ±200. Changes start a new test unless one is in progress (then: tab).</p>
      <div class="btns"><button id="recal">recalibrate next test</button><button id="reset">reset all stats</button></div>
      <div id="viz"></div>
      <details><summary>fastest words (table)</summary><div class="tbl">${table(stats.words, "word", 30, "words")}</div></details>
      <details><summary>letter groups (table)</summary><div class="tbl">${table(stats.grams, "gram")}</div></details>`;
    renderViz(panel.querySelector<HTMLElement>("#viz")!, info, gramView);
    const range = panel.querySelector<HTMLInputElement>("#bias")!;
    range.oninput = () => {
      localStorage.setItem(BIAS_KEY, String(Number(range.value) / 100));
      panel.querySelector("#biasv")!.textContent = describeBias(Number(range.value) / 100);
    };
    range.onchange = () => {
      range.blur(); // give the keyboard back to the test
      onBiasDone();
    };
    panel.querySelector<HTMLButtonElement>("#recal")!.onclick = onRecalibrate;
    panel.querySelector<HTMLButtonElement>("#reset")!.onclick = () => {
      resetStats();
      clearHistory();
      onRecalibrate();
    };
    // keep the panel's buttons from holding focus, so typing goes to the test
    panel.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => b.blur()));
  };

  const sync = () => document.body.classList.toggle("panel-open", !panel.hidden);
  sync();
  return {
    toggle() {
      panel.hidden = !panel.hidden;
      sync();
      if (!panel.hidden) render();
    },
    setTest(next) {
      info = next;
      if (!panel.hidden) render();
    },
    refresh() {
      if (!panel.hidden) render();
    },
    live(progress) {
      if (!info) return;
      info.progress = progress;
      if (panel.hidden || liveTimer) return;
      // redraw only the charts, at most every 150ms, so typing never waits on the panel
      liveTimer = window.setTimeout(() => {
        liveTimer = 0;
        const viz = panel.querySelector<HTMLElement>("#viz");
        if (viz && info) renderViz(viz, info, gramView);
      }, 150);
    },
  };
}
