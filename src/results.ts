import type { Estimate } from "./estimate";
import type { TestResult } from "./test";

export interface ResultsContext {
  testType: string; // e.g. "time 30 · fastest +85"
  onNext: () => void;
  onRepeat: () => void;
}

const W = 760; // chart drawing size (viewBox units)
const H = 200;
const PAD = { l: 36, r: 8, t: 8, b: 22 };
const STRIP = 22; // error strip under the chart

/** A round step for ~4 y gridlines. */
function niceStep(max: number): number {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= raw) return m * mag;
  return 10 * mag;
}

function chart(r: TestResult): string {
  const n = r.history.length;
  if (n < 2) return '<p class="note">Too short for a chart.</p>';
  const step = niceStep(Math.max(...r.history, ...r.rawHistory, 10));
  const yMax = Math.ceil(Math.max(...r.history, ...r.rawHistory, 10) / step) * step;
  const x = (i: number) => PAD.l + (i * (W - PAD.l - PAD.r)) / (n - 1);
  const y = (v: number) => PAD.t + (1 - v / yMax) * (H - PAD.t - PAD.b);
  const line = (vals: number[]) => vals.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");

  const grid: string[] = [];
  for (let v = 0; v <= yMax; v += step) {
    grid.push(`<line class="grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(v)}" y2="${y(v)}"/>`);
    grid.push(`<text class="tick" x="${PAD.l - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`);
  }
  const every = n <= 15 ? 1 : n <= 30 ? 5 : 10;
  for (let i = 0; i < n; i++) {
    if ((i + 1) % every && i !== 0) continue;
    grid.push(`<text class="tick" x="${x(i)}" y="${H - 6}" text-anchor="middle">${i + 1}</text>`);
  }
  const errs = r.errHistory
    .slice(0, n)
    .map((e, i) => (e ? `<text class="err-mark" x="${x(i)}" y="${H + STRIP / 2 + 4}" text-anchor="middle">✕</text>` : ""))
    .join("");

  return `
    <div class="legend res-legend">
      <span><i class="sw ln wpm"></i>wpm</span>
      <span><i class="sw ln raw"></i>raw</span>
      <span><i class="err-key">✕</i>errors</span>
    </div>
    <div class="res-chart">
      <svg viewBox="0 0 ${W} ${H + STRIP}" preserveAspectRatio="none" role="img" aria-label="wpm, raw wpm and errors for each second">
        ${grid.join("")}
        <line class="axis" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(0)}" y2="${y(0)}"/>
        <text class="tick" x="${PAD.l - 6}" y="${H + STRIP / 2 + 4}" text-anchor="end">err</text>
        ${errs}
        <polyline class="raw" points="${line(r.rawHistory.slice(0, n))}"/>
        <polyline class="wpm" points="${line(r.history)}"/>
        <line class="cross" x1="0" x2="0" y1="${PAD.t}" y2="${H + STRIP}" visibility="hidden"/>
        <circle class="dot wpm" r="4" visibility="hidden"/>
        <circle class="dot raw" r="4" visibility="hidden"/>
        <rect class="hit" x="${PAD.l}" y="0" width="${W - PAD.l - PAD.r}" height="${H + STRIP}"/>
      </svg>
      <div class="res-tip" hidden></div>
    </div>`;
}

/** Crosshair + tooltip: snaps to the nearest second. */
function attachHover(el: HTMLElement, r: TestResult): void {
  const svg = el.querySelector<SVGSVGElement>(".res-chart svg");
  const tip = el.querySelector<HTMLElement>(".res-tip");
  if (!svg || !tip) return;
  const n = r.history.length;
  const cross = svg.querySelector<SVGLineElement>(".cross")!;
  const dWpm = svg.querySelector<SVGCircleElement>(".dot.wpm")!;
  const dRaw = svg.querySelector<SVGCircleElement>(".dot.raw")!;
  const yMaxLine = svg.querySelector<SVGPolylineElement>("polyline.wpm")!;
  const pts = (pl: SVGPolylineElement) => pl.getAttribute("points")!.split(" ").map((p) => p.split(",").map(Number));
  const wpmPts = pts(yMaxLine);
  const rawPts = pts(svg.querySelector<SVGPolylineElement>("polyline.raw")!);
  const show = (on: boolean) => {
    for (const e of [cross, dWpm, dRaw]) e.setAttribute("visibility", on ? "visible" : "hidden");
    tip.hidden = !on;
  };
  svg.addEventListener("mousemove", (e) => {
    const box = svg.getBoundingClientRect();
    const vx = ((e.clientX - box.left) / box.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((vx - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1))));
    const [cx, cy] = wpmPts[i];
    cross.setAttribute("x1", String(cx));
    cross.setAttribute("x2", String(cx));
    dWpm.setAttribute("cx", String(cx));
    dWpm.setAttribute("cy", String(cy));
    dRaw.setAttribute("cx", String(rawPts[i][0]));
    dRaw.setAttribute("cy", String(rawPts[i][1]));
    tip.innerHTML = `<b>${i + 1}s</b><br>wpm ${r.history[i]}<br>raw ${r.rawHistory[i]}<br>errors ${r.errHistory[i]}`;
    const left = (cx / W) * box.width;
    tip.style.left = `${left + (left > box.width - 140 ? -130 : 12)}px`;
    show(true);
  });
  svg.addEventListener("mouseleave", () => show(false));
}

const stat = (label: string, value: string, tip: string) =>
  `<div class="stat" title="${tip}"><div class="label">${label}</div><div class="sv">${value}</div></div>`;

export function renderResults(el: HTMLElement, r: TestResult, est: Estimate | null, ctx: ResultsContext): void {
  const diff = est ? r.wpm - est.wpm : 0;
  const c = r.chars;
  el.innerHTML = `
    <div class="res-top">
      <div class="res-main">
        <div><div class="label">wpm</div><div class="value">${r.wpm}</div></div>
        <div><div class="label">acc</div><div class="value">${r.acc}%</div></div>
      </div>
      <div class="res-chart-wrap">${chart(r)}</div>
    </div>
    <div class="res-stats">
      ${stat("test type", ctx.testType, "time limit, word picking mode and bias")}
      ${stat("raw", String(r.raw), "every key typed, right or wrong, as wpm")}
      ${stat("characters", `${c.correct}/${c.incorrect}/${c.extra}/${c.missed}`, "correct / incorrect / extra / missed")}
      ${stat("consistency", `${r.consistency}%`, "how steady your raw speed was from second to second")}
      ${stat("time", `${r.seconds}s`, "test length")}
      ${est ? stat("predicted", `${est.wpm} <span class="delta">${diff >= 0 ? "+" : ""}${diff}</span>`, "predicted before the test started; the number after it is actual minus predicted") : ""}
    </div>
    <div class="res-actions">
      <button id="res-next" title="next test (tab)">next test →</button>
      <button id="res-repeat" title="type the same words again">repeat test ↻</button>
    </div>
    <div class="hint"><kbd>tab</kbd> next test</div>`;
  el.querySelector<HTMLButtonElement>("#res-next")!.onclick = ctx.onNext;
  el.querySelector<HTMLButtonElement>("#res-repeat")!.onclick = ctx.onRepeat;
  attachHover(el, r);
}
