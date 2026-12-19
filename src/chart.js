// SVG distribution chart: 1-point histogram of curved scores, a dot strip of
// students, letter regions with their own background colors, draggable cutoff
// lines, largest-gap markers and borderline highlights. No external libraries.

import { LETTERS, CUT_LETTERS, letterFor } from './grading.js';

const NS = 'http://www.w3.org/2000/svg';
const W = 1000;
const M = { left: 36, right: 16 };
const TOP = 30; // region labels above this
const HIST_H = 130;
const R = 4.5; // dot radius

function el(name, attrs = {}, parent) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, String(v));
  if (parent) parent.appendChild(e);
  return e;
}

function title(parent, text) {
  el('title', {}, parent).textContent = text;
}

const fmt = (x) => x.toFixed(2);

/**
 * @param {SVGSVGElement} svg
 * @param {{onCutoff:(L:string, v:number, done:boolean)=>void, onGap:(gap:object)=>void}} handlers
 */
export function createChart(svg, handlers) {
  let model = null;
  let drag = null; // { L, domain }
  let frozen = null;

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
      let lane = lanes.findIndex((last) => px - last >= 2 * R + 1);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(px);
      } else lanes[lane] = px;
      return { r, px, lane };
    });
    const histBase = TOP + HIST_H;
    const axisY = histBase;
    const stripTop = axisY + 26;
    const stripH = Math.max(1, lanes.length) * (2 * R + 2) + 6;
    const gapY = stripTop + stripH + 12;
    const H = gapY + 22;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.replaceChildren();

    // Letter regions
    const bounds = [
      ['F', d0, cutoffs.D], ['D', cutoffs.D, cutoffs.C], ['C', cutoffs.C, cutoffs.B],
      ['B', cutoffs.B, cutoffs.A], ['A', cutoffs.A, d1],
    ];
    const gRegions = el('g', { class: 'regions' }, svg);
    for (const [L, a, b] of bounds) {
      const xa = Math.max(M.left, x(a));
      const xb = Math.min(W - M.right, x(b));
      if (xb <= xa) continue;
      el('rect', { x: xa, y: TOP - 22, width: xb - xa, height: stripTop + stripH - TOP + 22, class: `region region-${L}` }, gRegions);
      const width = xb - xa;
      const n = m.summary.counts[L];
      const label = width > 60 ? `${L} · ${n}` : width > 14 ? L : '';
      if (label) {
        const t = el('text', { x: (xa + xb) / 2, y: TOP - 7, class: `region-label fill-${L}`, 'text-anchor': 'middle' }, gRegions);
        t.textContent = label;
      }
    }

    // Borderline bands around each cutoff
    const gBand = el('g', { class: 'bands' }, svg);
    for (const L of CUT_LETTERS) {
      const a = x(cutoffs[L] - m.borderline);
      const b = x(cutoffs[L] + m.borderline);
      el('rect', { x: a, y: stripTop - 4, width: Math.max(0, b - a), height: stripH + 2, class: 'band' }, gBand);
    }

    // Histogram: 1-point bins, stacked by letter (a bin may straddle a fractional cutoff)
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
    const unit = Math.min(28, (HIST_H - 8) / maxN);
    const gHist = el('g', { class: 'hist' }, svg);
    for (const [b, o] of bins) {
      let y = histBase;
      const xa = x(b) + 0.5;
      const w = Math.max(1, x(b + 1) - x(b) - 1);
      for (const L of [...LETTERS].reverse()) {
        if (!o[L]) continue;
        const h = o[L] * unit;
        y -= h;
        const rect = el('rect', { x: xa, y, width: w, height: h, class: `bar fill-${L}` }, gHist);
        title(rect, `${b}–${b + 1}: ${o.n} student(s)`);
      }
      if (o.n > 1 && w >= 9) {
        const t = el('text', { x: xa + w / 2, y: histBase - o.n * unit - 3, class: 'bar-n', 'text-anchor': 'middle' }, gHist);
        t.textContent = o.n;
      }
    }

    // Axis
    const gAxis = el('g', { class: 'axis' }, svg);
    el('line', { x1: M.left, x2: W - M.right, y1: axisY, y2: axisY, class: 'axis-line' }, gAxis);
    const step = d1 - d0 > 60 ? 10 : 5;
    for (let v = Math.ceil(d0 / step) * step; v <= d1; v += step) {
      el('line', { x1: x(v), x2: x(v), y1: axisY, y2: axisY + 4, class: 'axis-line' }, gAxis);
      const t = el('text', { x: x(v), y: axisY + 16, 'text-anchor': 'middle', class: 'tick' }, gAxis);
      t.textContent = v;
    }

    // Dots
    const gDots = el('g', { class: 'dots' }, svg);
    for (const { r, px, lane } of placed) {
      const cy = stripTop + R + 2 + lane * (2 * R + 2);
      if (r.borderline && !r.excluded) el('circle', { cx: px, cy, r: R + 2.6, class: 'halo' }, gDots);
      const cls = ['dot', r.excluded ? 'dot-excluded' : `fill-${r.letter}`, r.overridden ? 'dot-override' : ''].join(' ');
      const c = el('circle', { cx: px, cy, r: R, class: cls }, gDots);
      const flags = [r.excluded ? 'excluded' : '', r.overridden ? `override ${r.letter} (computed ${r.computed})` : '', r.borderline ? 'borderline' : '']
        .filter(Boolean).join(', ');
      title(c, `${r.student.name}: ${fmt(r.curved)} → ${r.letter}${flags ? ` (${flags})` : ''}`);
    }

    // Largest gaps
    const gGaps = el('g', { class: 'gaps' }, svg);
    m.gaps.forEach((g, i) => {
      const a = x(g.lo);
      const b = x(g.hi);
      const L = m.nearest(g.mid);
      const grp = el('g', { class: 'gap', tabindex: 0, role: 'button', 'data-i': i }, gGaps);
      el('rect', { x: a, y: gapY - 9, width: Math.max(4, b - a), height: 20, class: 'gap-hit' }, grp);
      el('path', { d: `M${a},${gapY - 5} V${gapY} H${b} V${gapY - 5}`, class: 'gap-line' }, grp);
      const t = el('text', { x: (a + b) / 2, y: gapY + 11, 'text-anchor': 'middle', class: 'gap-label' }, grp);
      t.textContent = `gap ${g.size.toFixed(1)}`;
      title(grp, `Gap ${fmt(g.lo)}–${fmt(g.hi)} (${g.size.toFixed(2)}). Click: move ${L} cutoff to ${fmt(g.mid)}`);
      const go = () => handlers.onGap(g);
      grp.addEventListener('click', go);
      grp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          go();
        }
      });
    });

    // Cutoff lines (drawn last so they sit on top)
    const gCuts = el('g', { class: 'cuts' }, svg);
    for (const L of CUT_LETTERS) {
      const cx = x(cutoffs[L]);
      const grp = el('g', { class: `cut-line${drag?.L === L ? ' dragging' : ''}`, tabindex: 0, role: 'slider', 'data-letter': L,
        'aria-label': `${L} cutoff`, 'aria-valuenow': cutoffs[L] }, gCuts);
      el('line', { x1: cx, x2: cx, y1: TOP - 22, y2: stripTop + stripH, class: 'cut-stroke' }, grp);
      el('rect', { x: cx - 7, y: TOP - 22, width: 14, height: stripTop + stripH - TOP + 22, class: 'cut-hit' }, grp);
      const lab = `${L} ${+cutoffs[L].toFixed(2)}`;
      const lw = lab.length * 6.6 + 10;
      el('rect', { x: cx - lw / 2, y: histBase - HIST_H + 4, width: lw, height: 17, rx: 3, class: 'cut-handle' }, grp);
      const t = el('text', { x: cx, y: histBase - HIST_H + 16, 'text-anchor': 'middle', class: 'cut-text' }, grp);
      t.textContent = lab;
      title(grp, `${L} ≥ ${cutoffs[L]} (raw ${+(cutoffs[L] - m.curve).toFixed(2)}). Drag, or use ←/→ (Shift: 1 point).`);
      grp.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        drag = { L };
        frozen = domain;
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
