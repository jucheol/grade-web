// Curve, letters, GPA, gaps and target-GPA search. Pure functions, no DOM.
//
// curved   = base + curve            (flat addition, never capped at 100)
// letter   = A if curved >= cutA, B if >= cutB, C if >= cutC, D if >= cutD, else F
// classGPA = mean of grade points (A4 B3 C2 D1 F0) over students not excluded

export const LETTERS = ['A', 'B', 'C', 'D', 'F'];
export const CUT_LETTERS = ['A', 'B', 'C', 'D'];
export const POINTS = { A: 4, B: 3, C: 2, D: 1, F: 0 };
export const DEFAULT_CUTOFFS = Object.freeze({ A: 90, B: 80, C: 70, D: 50 });
export const DEFAULT_CURVE = 0;
export const DEFAULT_BORDERLINE = 1;
/**
 * Canvas's default letter scheme without +/- (also the CSULB Faculty Center grade-pull table):
 * the letter Canvas gives a percentage when no custom scheme is set.
 */
export const CANVAS_DEFAULT_SCHEME = Object.freeze({ A: 90, B: 80, C: 70, D: 60 });

/** Remove floating-point noise (scores have 2 decimals; 1e-6 is far below that). */
export function clean(x) {
  return Math.round(x * 1e6) / 1e6;
}

export function curvedScore(base, curve) {
  return clean(base + curve);
}

/** Letter for a curved score; `>=` with no rounding. */
export function letterFor(curved, cutoffs) {
  for (const L of CUT_LETTERS) if (curved >= cutoffs[L]) return L;
  return 'F';
}

/** True when cutoffs are strictly decreasing A > B > C > D. */
export function cutoffsValid(c) {
  return CUT_LETTERS.every((L) => Number.isFinite(c[L])) && c.A > c.B && c.B > c.C && c.C > c.D;
}

/** Raw-score equivalent of each cutoff: cutoff - curve. */
export function effectiveCutoffs(cutoffs, curve) {
  const out = {};
  for (const L of CUT_LETTERS) out[L] = clean(cutoffs[L] - curve);
  return out;
}

function hasScore(v) {
  return v !== null && v !== undefined && !Number.isNaN(v);
}

/**
 * Grade one cohort.
 * @param {object[]} students parsed students
 * @param {{base:string, curve:number, cutoffs:object, borderline?:number}} settings
 * @param {{excluded?:Map<string,string>, overrides?:Map<string,{letter:string,reason:string}>}} marks keyed by sisId
 * @returns {object[]} rows sorted by curved score descending (ungraded last), with rank
 */
export function gradeCohort(students, settings, marks = {}) {
  const { base, curve, cutoffs } = settings;
  const borderline = settings.borderline ?? DEFAULT_BORDERLINE;
  const excluded = marks.excluded ?? new Map();
  const overrides = marks.overrides ?? new Map();

  const rows = students.map((s) => {
    const b = s.scores[base];
    const graded = hasScore(b);
    const curved = graded ? curvedScore(b, curve) : null;
    const computed = graded ? letterFor(curved, cutoffs) : null;
    const ov = overrides.get(s.sisId);
    const letter = ov && LETTERS.includes(ov.letter) ? ov.letter : computed;
    const isExcluded = excluded.has(s.sisId);
    // Canvas's own letter: the base score before the curve, under Canvas's default scheme.
    const canvasLetter = graded ? letterFor(b, CANVAS_DEFAULT_SCHEME) : null;
    const nearCut = graded
      ? CUT_LETTERS.filter((L) => Math.abs(curved - cutoffs[L]) <= borderline + 1e-9)
      : [];
    const nextUp = computed && computed !== 'A' ? LETTERS[LETTERS.indexOf(computed) - 1] : null;
    return {
      student: s,
      base: graded ? b : null,
      curved,
      computed,
      letter,
      overridden: Boolean(ov && LETTERS.includes(ov.letter)),
      overrideReason: ov?.reason ?? '',
      excluded: isExcluded,
      excludeReason: excluded.get(s.sisId) ?? '',
      // Letter Canvas's default scheme gives the base score (no curve), and whether it differs from this page's letter.
      canvasLetter,
      canvasDiffers: !isExcluded && letter !== null && canvasLetter !== null && letter !== canvasLetter,
      borderline: nearCut.length > 0,
      nearCut,
      toNextCutoff: nextUp ? clean(cutoffs[nextUp] - curved) : null,
      nextLetter: nextUp,
      gapBelow: null,
      rank: null,
    };
  });

  rows.sort((a, b) => {
    if (a.curved === null && b.curved === null) return a.student.name.localeCompare(b.student.name);
    if (a.curved === null) return 1;
    if (b.curved === null) return -1;
    return b.curved - a.curved || a.student.name.localeCompare(b.student.name);
  });
  const ranked = rows.filter((r) => r.curved !== null);
  ranked.forEach((r, i) => {
    r.rank = i + 1;
    const below = ranked[i + 1];
    r.gapBelow = below ? clean(r.curved - below.curved) : null;
  });
  return rows;
}

/** Rows that count toward distribution and GPA. */
export function countedRows(rows) {
  return rows.filter((r) => !r.excluded && r.letter !== null);
}

export function median(values) {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Distribution, class GPA, mean and median of curved scores. */
export function summarize(rows) {
  const counted = countedRows(rows);
  const counts = { A: 0, B: 0, C: 0, D: 0, F: 0 };
  for (const r of counted) counts[r.letter]++;
  const n = counted.length;
  const scores = counted.filter((r) => r.curved !== null).map((r) => r.curved);
  const gpa = n ? counted.reduce((t, r) => t + POINTS[r.letter], 0) / n : null;
  return {
    n,
    counts,
    percents: Object.fromEntries(LETTERS.map((L) => [L, n ? (100 * counts[L]) / n : 0])),
    gpa,
    mean: scores.length ? scores.reduce((t, x) => t + x, 0) / scores.length : null,
    median: median(scores),
    excluded: rows.filter((r) => r.excluded).length,
    ungraded: rows.filter((r) => r.curved === null).length,
    overridden: rows.filter((r) => r.overridden).length,
    canvasDiffers: rows.filter((r) => r.canvasDiffers).length,
  };
}

/** Class GPA at a given curve, without building full rows. */
export function gpaAt(students, base, curve, cutoffs, marks = {}) {
  const excluded = marks.excluded ?? new Map();
  const overrides = marks.overrides ?? new Map();
  let n = 0;
  let pts = 0;
  for (const s of students) {
    if (excluded.has(s.sisId)) continue;
    const ov = overrides.get(s.sisId);
    let L;
    if (ov && LETTERS.includes(ov.letter)) L = ov.letter;
    else if (hasScore(s.scores[base])) L = letterFor(curvedScore(s.scores[base], curve), cutoffs);
    else continue;
    n++;
    pts += POINTS[L];
  }
  return n ? pts / n : null;
}

/**
 * Minimal curve (>= minCurve, default 0) whose class GPA reaches `target`.
 * GPA is a non-decreasing step function of the curve that only steps up at
 * curve = cutoff - base, so those values (and minCurve) are the only candidates.
 * Returns { curve, gpa } or null when the target cannot be reached.
 */
export function minCurveForGPA(students, base, cutoffs, target, marks = {}, minCurve = 0) {
  const cands = new Set([clean(minCurve)]);
  for (const s of students) {
    const b = s.scores[base];
    if (!hasScore(b)) continue;
    for (const L of CUT_LETTERS) {
      const c = clean(cutoffs[L] - b);
      if (c > minCurve) cands.add(c);
    }
  }
  const sorted = [...cands].sort((a, b) => a - b);
  for (const c of sorted) {
    const g = gpaAt(students, base, c, cutoffs, marks);
    if (g !== null && g >= target - 1e-12) return { curve: c, gpa: g };
  }
  return null;
}

/**
 * Largest gaps between adjacent counted students (by curved score).
 * @returns {{lo:number, hi:number, size:number, mid:number}[]} largest first
 */
export function largestGaps(rows, k = 4, minSize = 0) {
  const v = [...new Set(countedRows(rows).filter((r) => r.curved !== null).map((r) => r.curved))].sort((a, b) => a - b);
  const gaps = [];
  for (let i = 1; i < v.length; i++) {
    const size = clean(v[i] - v[i - 1]);
    if (size > minSize) gaps.push({ lo: v[i - 1], hi: v[i], size, mid: clean((v[i - 1] + v[i]) / 2) });
  }
  return gaps.sort((a, b) => b.size - a.size || b.hi - a.hi).slice(0, k);
}

/** The cutoff letter closest to `x`. */
export function nearestCutoff(cutoffs, x) {
  let best = 'A';
  for (const L of CUT_LETTERS) if (Math.abs(cutoffs[L] - x) < Math.abs(cutoffs[best] - x)) best = L;
  return best;
}

/** Move cutoff L to value x if order A > B > C > D still holds; returns new cutoffs or null. */
export function moveCutoff(cutoffs, L, x) {
  const next = { ...cutoffs, [L]: clean(x) };
  return cutoffsValid(next) ? next : null;
}
