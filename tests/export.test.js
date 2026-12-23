import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseCanvas, DEFAULT_BASE } from '../src/canvas.js';
import { gradeCohort, summarize, DEFAULT_CUTOFFS } from '../src/grading.js';
import { parseCSV } from '../src/csv.js';
import { sha256Hex, sha256js, gradesCSV, decisionJSON, readDecision, courseSlug } from '../src/export.js';

const text = readFileSync(new URL('./fixtures/synthetic_458_558.csv', import.meta.url), 'utf8');
const data = parseCanvas(text);
const cohort = data.cohorts[0];
const settings = { base: DEFAULT_BASE, curve: 2.5, cutoffs: { ...DEFAULT_CUTOFFS }, borderline: 1 };
const id0 = cohort.students[0].sisId;
const id1 = cohort.students[1].sisId;
const marks = {
  excluded: new Map([[id0, 'withdrew']]),
  overrides: new Map([[id1, { letter: 'C', reason: 'incomplete, resolved' }]]),
};
const rows = gradeCohort(cohort.students, settings, marks);

test('sha256: SubtleCrypto and JS fallback match node:crypto', async () => {
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), text]) {
    const expected = createHash('sha256').update(s, 'utf8').digest('hex');
    assert.equal(await sha256Hex(s), expected);
    assert.equal(Buffer.from(sha256js(new TextEncoder().encode(s))).toString('hex'), expected);
  }
});

test('grades CSV: name order, stripped IDs, curve, reasons', () => {
  const out = parseCSV(gradesCSV(rows, settings));
  assert.deepEqual(out[0].slice(0, 7), ['SIS User ID', 'Student', 'Section', DEFAULT_BASE, 'Curve', 'Curved', 'Letter']);
  const body = out.slice(1);
  assert.equal(body.length, cohort.students.length);
  const names = body.map((r) => r[1]);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en')));
  assert.ok(body.every((r) => !r[0].startsWith('0') && r[0].length === 8));
  assert.ok(body.every((r) => r[4] === '2.50'));
  const r1 = body.find((r) => r[0] === id1);
  assert.equal(r1[6], 'C');
  assert.equal(r1[9], 'yes');
  assert.equal(r1[10], 'incomplete, resolved');
  assert.equal(body.find((r) => r[0] === id0)[8], 'yes');
  assert.equal(out[0][11], 'Canvas Default Letter');
  assert.equal(out[0][12], 'Roster Grade');
  assert.ok(body.every((r) => ['A', 'B', 'C', 'D', 'F', ''].includes(r[11])));
});

test('decision JSON round trip restores settings, exclusions and overrides', async () => {
  const sha = await sha256Hex(text);
  const summary = summarize(rows);
  const dj = decisionJSON({ course: cohort.key, term: '26f', fileName: 'x.csv', sha256: sha, settings, summary, rows, generatedAt: new Date('2026-12-18T00:00:00Z') });
  assert.equal(dj.source.sha256, sha);
  assert.equal(dj.comparison, 'curved >= cutoff, no rounding');
  assert.deepEqual(dj.rawCutoffs, { A: 87.5, B: 77.5, C: 67.5, D: 47.5 });
  assert.equal(dj.counted, cohort.students.length - 1);
  assert.equal(Object.values(dj.distribution).reduce((t, x) => t + x.count, 0), dj.counted);
  assert.deepEqual(dj.excluded, [{ sisId: id0, reason: 'withdrew' }]);
  assert.equal(dj.overrides[0].letter, 'C');
  const json = JSON.stringify(dj);
  for (const s of cohort.students) assert.ok(!json.includes(s.name), 'no names in decision JSON');
  const back = readDecision(JSON.parse(json));
  assert.deepEqual(back.settings.cutoffs, settings.cutoffs);
  assert.equal(back.settings.curve, 2.5);
  assert.equal(back.settings.base, DEFAULT_BASE);
  assert.equal(back.sha256, sha);
  assert.equal(back.excluded.get(id0), 'withdrew');
  assert.deepEqual(back.overrides.get(id1), { letter: 'C', reason: 'incomplete, resolved' });
  assert.throws(() => readDecision({ kind: 'other' }), /Not a decision file/);
});

test('course slug for file names', () => {
  assert.equal(courseSlug('CECS 451'), 'cecs451');
});
