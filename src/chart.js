// SVG distribution chart: 1-point histogram of curved scores with a count axis,
// a dot strip of students, faint letter regions, draggable cutoff lines,
// largest-gap markers, borderline rings and a hover tooltip. No external libraries.

import { LETTERS, CUT_LETTERS, letterFor } from './grading.js';

const NS = 'http://www.w3.org/2000/svg';
const W = 1000;
const M = { left: 40, right: 16 };
const LABEL_Y = 15; // region labels (swatch + letter · percent)
const HANDLE_Y = 24; // cutoff handles sit in their own row, above the bars
const HANDLE_H = 18;
const TOP = HANDLE_Y + HANDLE_H + 8; // top of the histogram area
const HIST_H = 130;
const R = 5; // dot radius
const GAP = 2; // surface gap between bars and between stacked segments

function el(name, attrs = {}, parent) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, String(v));
  if (parent) parent.appendChild(e);
  return e;
}

const fmt = (x) => x.toFixed(2);

/** Column with a rounded top (data end) and a square base. */
function topRounded(x, y, w, h, r) {
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/**
 * @param {SVGSVGElement} svg
 * @param {{onCutoff:(L:string, v:number, done:boolean)=>void, onGap:(gap:object)=>void}} handlers
 */
export function createChart(svg, handlers) {
  let model = null;
  let drag = null; // { L, domain }
  let frozen = null;

  // Hover tooltip: one HTML box for every mark that carries data-tip.
  const host = svg.parentNode;
  const tip = document.createElement('div');
  tip.className = 'chart-tip';
  tip.hidden = true;
  host.appendChild(tip);
  function showTip(e) {
    const t = !drag && e.target.closest?.('[data-tip]');
    if (!t) {
      tip.hidden = true;
      return;
    }
    tip.textContent = t.getAttribute('data-tip');
    tip.hidden = false;
    const box = host.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const w = tip.offsetWidth;
    tip.style.left = `${Math.max(4, Math.min(box.width - w - 4, x - w / 2))}px`;
    tip.style.top = `${y - tip.offsetHeight - 14}px`;
  }
  svg.addEventListener('pointermove', showTip);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; });

  function domainFor(m) {
    const vals = m.rows.filter((r) => r.curved !== null).map((r) => r.curved);
    const lo = Math.min(...vals, m.cutoffs.D) - 2;
    const hi = Math.max(...vals, m.cutoffs.A) + 2;
    return [Math.floor(lo / 5) * 5, Math.ceil(hi / 5) * 5];
  }

  function render(m) {
    model = m;
    const domain = frozen ?? domainFor(m);
    const [d0, d1] = domain;
    const x = (v) => M.left + ((v - d0) / (d1 - d0)) * (W - M.left - M.right);
    const xInv = (px) => d0 + ((px - M.left) / (W - M.left - M.right)) * (d1 - d0);
    const { cutoffs } = m;
    const graded = m.rows.filter((r) => r.curved !== null);

    // Dot strip layout: greedy lanes so dots do not overlap.
    const lanes = [];
    const placed = [...graded].sort((a, b) => a.curved - b.curved).map((r) => {
      const px = x(r.curved);
      let lane = lanes.findIndex((last) => px - last >= 2 * R + 2);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(px);
      } else lanes[lane] = px;
      return { r, px, lane };
    });
    const histBase = TOP + HIST_H;
    const axisY = histBase;
    const stripTop = axisY + 28;
    const stripH = Math.max(1, lanes.length) * (2 * R + 3) + 6;
    const plotBottom = stripTop + stripH;
    const gapY = plotBottom + 14;
    const H = gapY + 22;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.replaceChildren();

    // Histogram bins (computed first: the count axis depends on the tallest bin)
    const bins = new Map();
    for (const r of graded) {
      if (r.excluded) continue;
      const b = Math.floor(r.curved);
      if (!bins.has(b)) bins.set(b, { A: 0, B: 0, C: 0, D: 0, F: 0, n: 0 });
      const o = bins.get(b);
      o[letterFor(r.curved, cutoffs)]++;
      o.n++;
    }
    const maxN = Math.max(1, ...[...bins.values()].map((o) => o.n));
    const yStep = maxN <= 6 ? 1 : maxN <= 12 ? 2 : 5;
    const yMax = Math.ceil(maxN / yStep) * yStep;
    const unit = HIST_H / yMax;

    // Letter regions: a faint wash of the letter color behind the plot
    const bounds = [
      ['F', d0, cutoffs.D], ['D', cutoffs.D, cutoffs.C], ['C', cutoffs.C, cutoffs.B],
      ['B', cutoffs.B, cutoffs.A], ['A', cutoffs.A, d1],
    ];
    const gRegions = el('g', { class: 'regions' }, svg);
    for (const [L, a, b] of bounds) {
      const xa = Math.max(M.left, x(a));
      const xb = Math.min(W - M.right, x(b));
      if (xb <= xa) continue;
      el('rect', { x: xa, y: TOP, width: xb - xa, height: plotBottom - TOP, class: `region region-${L}` }, gRegions);
      const width = xb - xa;
      const n = m.summary.counts[L];
      const p = Math.round(m.summary.percents[L] ?? 0);
      const label = width > 64 ? `${L} · ${p}%` : width > 30 ? L : '';
      if (label) {
        const tw = label.length * 7.4;
        const cx = (xa + xb) / 2 + 8;
        el('rect', { x: cx - tw / 2 - 16, y: LABEL_Y - 9, width: 10, height: 10, rx: 2, class: `fill-${L}` }, gRegions);
        const t = el('text', { x: cx, y: LABEL_Y, class: 'region-label', 'text-anchor': 'middle',
          'data-tip': `${L}: ${n} student${n === 1 ? '' : 's'} (${p}%)` }, gRegions);
        t.textContent = label;
      }
    }

    // Count axis: hairline gridlines with clean integer ticks
    const gGrid = el('g', { class: 'grid' }, svg);
    for (let k = 0; k <= yMax; k += yStep) {
      const y = histBase - k * unit;
      if (k > 0) el('line', { x1: M.left, x2: W - M.right, y1: y, y2: y, class: 'grid-line' }, gGrid);
      const t = el('text', { x: M.left - 6, y: y + 4, 'text-anchor': 'end', class: 'tick' }, gGrid);
      t.textContent = k;
    }
    const yl = el('text', { x: 12, y: TOP + HIST_H / 2, 'text-anchor': 'middle', class: 'tick axis-title',
      transform: `rotate(-90 12 ${TOP + HIST_H / 2})` }, gGrid);
    yl.textContent = 'students';

    // Borderline bands around each cutoff (in the dot strip)
    const gBand = el('g', { class: 'bands' }, svg);
    for (const L of CUT_LETTERS) {
      const a = x(cutoffs[L] - m.borderline);
      const b = x(cutoffs[L] + m.borderline);
      el('rect', { x: a, y: stripTop - 3, width: Math.max(0, b - a), height: stripH, class: 'band' }, gBand);
    }

    // Histogram: 1-point bins, stacked by letter (a bin may straddle a fractional cutoff)
    const gHist = el('g', { class: 'hist' }, svg);
    for (const [b, o] of bins) {
      const xa = x(b) + GAP / 2;
      const w = Math.max(1, x(b + 1) - x(b) - GAP);
      const parts = [...LETTERS].reverse().filter((L) => o[L]);
      const tipText = `${b}–${b + 1}: ${o.n} student${o.n > 1 ? 's' : ''}` +
        (parts.length > 1 ? ` (${parts.map((L) => `${L} ${o[L]}`).join(', ')})` : ` · ${parts[0]}`);
      let y = histBase;
      parts.forEach((L, i) => {
        const h = o[L] * unit;
        const top = i === parts.length - 1;
        y -= h;
        const hh = Math.max(1, h - (i > 0 ? GAP : 0));
        const d = top ? topRounded(xa, y, w, hh, 4) : `M${xa},${y} h${w} v${hh} h${-w} Z`;
        el('path', { d, class: `bar fill-${L}`, 'data-tip': tipText }, gHist);
      });
    }

    // Axis
    const gAxis = el('g', { class: 'axis' }, svg);
    el('line', { x1: M.left, x2: W - M.right, y1: axisY, y2: axisY, class: 'axis-line' }, gAxis);
    const step = d1 - d0 > 60 ? 10 : 5;
    for (let v = Math.ceil(d0 / step) * step; v <= d1; v += step) {
      el('line', { x1: x(v), x2: x(v), y1: axisY, y2: axisY + 4, class: 'axis-line' }, gAxis);
      const t = el('text', { x: x(v), y: axisY + 17, 'text-anchor': 'middle', class: 'tick' }, gAxis);
      t.textContent = v;
    }

    // Dots: one per student, white ring so neighbours stay apart
    const gDots = el('g', { class: 'dots' }, svg);
    for (const { r, px, lane } of placed) {
      const cy = stripTop + R + 2 + lane * (2 * R + 3);
      const flags = [r.excluded ? 'excluded' : '', r.overridden ? `override ${r.letter} (computed ${r.computed})` : '', r.borderline ? 'borderline' : '']
        .filter(Boolean).join(', ');
      const tipText = `${r.student.name} · base ${fmt(r.base)} → curved ${fmt(r.curved)} → ${r.letter}${flags ? ` (${flags})` : ''}`;
      const g = el('g', { class: 'dot-g', 'data-tip': tipText }, gDots);
      if (r.borderline && !r.excluded) el('circle', { cx: px, cy, r: R + 3.2, class: 'halo' }, g);
      const cls = ['dot', r.excluded ? 'dot-excluded' : `fill-${r.letter}`, r.overridden ? 'dot-override' : ''].join(' ');
      el('circle', { cx: px, cy, r: R, class: cls }, g);
      el('circle', { cx: px, cy, r: R + 4, class: 'dot-hit' }, g);
    }

    // Largest gaps
    const gGaps = el('g', { class: 'gaps' }, svg);
    m.gaps.forEach((g, i) => {
      const a = x(g.lo);
      const b = x(g.hi);
      const L = m.nearest(g.mid);
      const tipText = `Gap ${fmt(g.lo)}–${fmt(g.hi)} (${g.size.toFixed(2)}). Click: move ${L} cutoff to ${fmt(g.mid)}`;
      const grp = el('g', { class: 'gap', tabindex: 0, role: 'button', 'data-i': i, 'data-tip': tipText, 'aria-label': tipText }, gGaps);
      el('rect', { x: a, y: gapY - 9, width: Math.max(4, b - a), height: 20, class: 'gap-hit' }, grp);
      el('path', { d: `M${a},${gapY - 5} V${gapY} H${b} V${gapY - 5}`, class: 'gap-line' }, grp);
      const t = el('text', { x: (a + b) / 2, y: gapY + 12, 'text-anchor': 'middle', class: 'gap-label' }, grp);
      t.textContent = `gap ${g.size.toFixed(1)}`;
      const go = () => handlers.onGap(g);
      grp.addEventListener('click', go);
      grp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          go();
        }
      });
    });

    // Cutoff lines (drawn last so they sit on top); handles in their own row above the bars
    const gCuts = el('g', { class: 'cuts' }, svg);
    for (const L of CUT_LETTERS) {
      const cx = x(cutoffs[L]);
      const tipText = `${L} ≥ ${cutoffs[L]} (raw ${+(cutoffs[L] - m.curve).toFixed(2)}). Drag, or use ←/→ (Shift: 1 point).`;
      const grp = el('g', { class: `cut-line${drag?.L === L ? ' dragging' : ''}`, tabindex: 0, role: 'slider', 'data-letter': L,
        'aria-label': `${L} cutoff`, 'aria-valuenow': cutoffs[L], 'data-tip': tipText }, gCuts);
      el('line', { x1: cx, x2: cx, y1: HANDLE_Y + HANDLE_H, y2: plotBottom, class: 'cut-stroke' }, grp);
      el('rect', { x: cx - 7, y: HANDLE_Y, width: 14, height: plotBottom - HANDLE_Y, class: 'cut-hit' }, grp);
      const lab = `${L} ${+cutoffs[L].toFixed(2)}`;
      const lw = lab.length * 7 + 12;
      el('rect', { x: cx - lw / 2, y: HANDLE_Y, width: lw, height: HANDLE_H, rx: 4, class: 'cut-handle' }, grp);
      const t = el('text', { x: cx, y: HANDLE_Y + 13, 'text-anchor': 'middle', class: 'cut-text' }, grp);
      t.textContent = lab;
      grp.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        drag = { L };
        frozen = domain;
        tip.hidden = true;
        grp.focus?.();
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp, { once: true });
      });
      grp.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        const v = Math.round((model.cutoffs[L] + d * (e.shiftKey ? 1 : 0.1)) * 100) / 100;
        handlers.onCutoff(L, v, true);
        svg.querySelector(`.cut-line[data-letter="${L}"]`)?.focus();
      });
    }

    scale = { xInv, d0, d1 };
  }

  let scale = null;
  function valueAt(clientX) {
    const ctm = svg.getScreenCTM();
    if (!ctm || !scale) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = 0;
    return scale.xInv(pt.matrixTransform(ctm.inverse()).x);
  }
  function clampFor(L, v) {
    const i = CUT_LETTERS.indexOf(L);
    const above = i > 0 ? model.cutoffs[CUT_LETTERS[i - 1]] - 0.1 : scale.d1;
    const below = i < 3 ? model.cutoffs[CUT_LETTERS[i + 1]] + 0.1 : scale.d0;
    return Math.round(Math.min(above, Math.max(below, v)) * 10) / 10;
  }
  function onMove(e) {
    if (!drag) return;
    const v = valueAt(e.clientX);
    if (v === null) return;
    const c = clampFor(drag.L, v);
    if (c !== model.cutoffs[drag.L]) handlers.onCutoff(drag.L, c, false);
  }
  function onUp() {
    window.removeEventListener('pointermove', onMove);
    const L = drag?.L;
    drag = null;
    frozen = null;
    if (L) handlers.onCutoff(L, model.cutoffs[L], true);
  }

  return { render };
}
