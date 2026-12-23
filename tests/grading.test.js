import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCanvas, DEFAULT_BASE } from '../src/canvas.js';
import {
  letterFor, gradeCohort, summarize, gpaAt, minCurveForGPA, largestGaps, effectiveCutoffs,
  DEFAULT_CUTOFFS, cutoffsValid, moveCutoff, nearestCutoff, median, curvedScore, CANVAS_DEFAULT_SCHEME,
} from '../src/grading.js';

const B = DEFAULT_BASE;
const mk = (id, base) => ({ name: `Student${id}, Synthetic`, sisId: String(id), scores: { [B]: base } });
const cohort = (scores) => scores.map((x, i) => mk(i + 1, x));
const set = (curve, cutoffs = DEFAULT_CUTOFFS) => ({ base: B, curve, cutoffs });
const d451 = parseCanvas(readFileSync(new URL('./fixtures/synthetic_451.csv', import.meta.url), 'utf8'));
const real = d451.cohorts[0].students;

test('boundary: 89.99 is B, 90.00 is A (no rounding)', () => {
  assert.equal(letterFor(89.99, DEFAULT_CUTOFFS), 'B');
  assert.equal(letterFor(90.0, DEFAULT_CUTOFFS), 'A');
  assert.equal(letterFor(79.999, DEFAULT_CUTOFFS), 'C');
  assert.equal(letterFor(49.99, DEFAULT_CUTOFFS), 'F');
  assert.equal(letterFor(50, DEFAULT_CUTOFFS), 'D');
  const rows = gradeCohort(cohort([89.99, 90.0]), set(0));
  assert.deepEqual(rows.map((r) => r.letter), ['A', 'B']);
});

test('boundary survives floating point after a curve', () => {
  // 84.99 + 5.01 and 79.43 + 0.57 are not exact in binary floating point
  assert.equal(curvedScore(84.99, 5.01), 90);
  assert.equal(gradeCohort(cohort([84.99]), set(5.01))[0].letter, 'A');
  assert.equal(gradeCohort(cohort([79.43]), set(0.57))[0].letter, 'B');
  assert.equal(gradeCohort(cohort([79.43]), set(0.56))[0].letter, 'C');
});

test('curved scores above 100 are not capped', () => {
  const r = gradeCohort(cohort([97.66]), set(5))[0];
  assert.equal(r.curved, 102.66);
  assert.equal(r.letter, 'A');
});

test('curve +5 with A 90 gives the same letters as curve 0 with A 85', () => {
  const cutsShifted = { A: 85, B: 75, C: 65, D: 45 };
  const a = gradeCohort(real, set(5));
  const b = gradeCohort(real, set(0, cutsShifted));
  const byId = (rows) => Object.fromEntries(rows.map((r) => [r.student.sisId, r.letter]));
  assert.deepEqual(byId(a), byId(b));
  assert.deepEqual(summarize(a).counts, summarize(b).counts);
  assert.deepEqual(effectiveCutoffs(DEFAULT_CUTOFFS, 5), cutsShifted);
});

test('GPA: A4 B3 C2 D1 F0, excluded students left out, overrides used', () => {
  const s = cohort([95, 80, 72, 65, 10]);
  assert.equal(summarize(gradeCohort(s, set(0))).gpa, 2);
  const marks = { excluded: new Map([['5', 'withdrew']]) };
  const sum = summarize(gradeCohort(s, set(0), marks));
  assert.equal(sum.gpa, 2.5);
  assert.equal(sum.excluded, 1);
  assert.equal(sum.n, 4);
  const ov = { overrides: new Map([['4', { letter: 'A', reason: 'incomplete resolved' }]]) };
  const rows = gradeCohort(s, set(0), ov);
  const r4 = rows.find((r) => r.student.sisId === '4');
  assert.equal(r4.letter, 'A');
  assert.equal(r4.computed, 'D');
  assert.equal(summarize(rows).gpa, (4 + 3 + 2 + 4 + 0) / 5);
  assert.equal(gpaAt(s, B, 0, DEFAULT_CUTOFFS, ov), summarize(rows).gpa);
});

test('summary: counts, percents, mean, median', () => {
  const sum = summarize(gradeCohort(cohort([95, 91, 80, 72, 40]), set(0)));
  assert.deepEqual(sum.counts, { A: 2, B: 1, C: 1, D: 0, F: 1 });
  assert.equal(sum.percents.A, 40);
  assert.equal(sum.mean, 75.6);
  assert.equal(sum.median, 80);
  assert.equal(median([1, 2, 3, 4]), 2.5);
});

test('rank, gap to next student, distance to next cutoff, borderline', () => {
  const rows = gradeCohort(cohort([97.66, 97.25, 89.4, 79.2]), { ...set(0), borderline: 1 });
  assert.deepEqual(rows.map((r) => r.rank), [1, 2, 3, 4]);
  assert.equal(rows[0].gapBelow, 0.41);
  assert.equal(rows[3].gapBelow, null);
  assert.equal(rows[0].toNextCutoff, null);
  assert.equal(rows[2].toNextCutoff, 0.6);
  assert.equal(rows[2].nextLetter, 'A');
  assert.equal(rows[2].borderline, true);
  assert.equal(rows[3].borderline, true);
  assert.equal(rows[1].borderline, false);
});

test('students without a base score are listed but not graded', () => {
  const s = cohort([90, null]);
  const rows = gradeCohort(s, set(0));
  assert.equal(rows[1].letter, null);
  assert.equal(rows[1].rank, null);
  const sum = summarize(rows);
  assert.equal(sum.n, 1);
  assert.equal(sum.ungraded, 1);
});

test('target GPA: minimal curve reaches target, 0.01 less does not', () => {
  for (const target of [3.0, 3.2, 3.5]) {
    const res = minCurveForGPA(real, B, DEFAULT_CUTOFFS, target);
    assert.ok(res, `target ${target} reachable`);
    assert.ok(res.curve > 0);
    const at = summarize(gradeCohort(real, set(res.curve))).gpa;
    assert.ok(at >= target, `gpa ${at} >= ${target}`);
    const below = summarize(gradeCohort(real, set(res.curve - 0.01))).gpa;
    assert.ok(below < target, `gpa ${below} < ${target} at curve ${res.curve - 0.01}`);
  }
});

test('target GPA already met at 0, and unreachable target', () => {
  assert.deepEqual(minCurveForGPA(cohort([95, 92]), B, DEFAULT_CUTOFFS, 4), { curve: 0, gpa: 4 });
  const ov = { overrides: new Map([['1', { letter: 'F', reason: 'academic integrity' }]]) };
  assert.equal(minCurveForGPA(cohort([50, 60]), B, DEFAULT_CUTOFFS, 4, ov), null);
});

test('target GPA respects exclusions', () => {
  const s = cohort([85, 70, 20]);
  const marks = { excluded: new Map([['3', '']]) };
  const res = minCurveForGPA(s, B, DEFAULT_CUTOFFS, 3.5, marks);
  assert.equal(res.curve, 10);
  assert.equal(res.gpa, 3.5);
});

test('largest gaps and nearest cutoff', () => {
  const rows = gradeCohort(cohort([95, 94, 88.4, 86, 76.4, 77.8]), set(0));
  const gaps = largestGaps(rows, 2);
  assert.deepEqual(gaps.map((g) => [g.lo, g.hi, g.size]), [[77.8, 86, 8.2], [88.4, 94, 5.6]]);
  assert.equal(gaps[0].mid, 81.9);
  assert.equal(nearestCutoff(DEFAULT_CUTOFFS, 77.1), 'B');
  assert.equal(nearestCutoff(DEFAULT_CUTOFFS, 87), 'A');
});

test('cutoff order is enforced', () => {
  assert.ok(cutoffsValid(DEFAULT_CUTOFFS));
  assert.equal(moveCutoff(DEFAULT_CUTOFFS, 'B', 91), null);
  assert.deepEqual(moveCutoff(DEFAULT_CUTOFFS, 'B', 77.1), { A: 90, B: 77.1, C: 70, D: 50 });
});

test('Canvas default scheme letter of the base score (before the curve), and where it differs', () => {
  assert.deepEqual({ ...CANVAS_DEFAULT_SCHEME }, { A: 90, B: 80, C: 70, D: 60 });
  const cut = { A: 88, B: 77, C: 70, D: 60 };
  // base  88    86.5  77    73    57.99  74.99
  // page  A     A     B     C     F      C      (curved = base + 2 against cut)
  // canvas B    B     C     C     F      C      (base against 90/80/70/60)
  const s = cohort([88, 86.5, 77, 73, 57.99, 74.99]);
  const rows = gradeCohort(s, set(2, cut));
  const by = (id) => rows.find((r) => r.student.sisId === String(id));
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => by(i).letter), ['A', 'A', 'B', 'C', 'F', 'C']);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => by(i).canvasLetter), ['B', 'B', 'C', 'C', 'F', 'C']);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => by(i).canvasDiffers), [true, true, true, false, false, false]);
  assert.equal(summarize(rows).canvasDiffers, 3);

  // The curve alone moves a student across Canvas's own cutoff: 89 + 2 = 91 is A here, B in Canvas.
  assert.equal(gradeCohort(cohort([89]), set(2, CANVAS_DEFAULT_SCHEME))[0].canvasDiffers, true);

  // A letter override is compared as the final letter; excluded students are not flagged.
  const marks = { overrides: new Map([['4', { letter: 'B', reason: 'regrade' }]]), excluded: new Map([['2', '']]) };
  const rows2 = gradeCohort(s, set(2, cut), marks);
  assert.equal(rows2.find((r) => r.student.sisId === '4').canvasDiffers, true);
  assert.equal(rows2.find((r) => r.student.sisId === '2').canvasDiffers, false);
  assert.equal(summarize(rows2).canvasDiffers, 3);

  // No curve and Canvas's cutoffs: nothing differs. Ungraded students: no Canvas letter.
  const rows3 = gradeCohort([...s, { name: 'X, Y', sisId: '9', scores: {} }], set(0, CANVAS_DEFAULT_SCHEME));
  assert.equal(summarize(rows3).canvasDiffers, 0);
  assert.equal(rows3.find((r) => r.student.sisId === '9').canvasLetter, null);
});
