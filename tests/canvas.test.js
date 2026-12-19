import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseCanvas, stripLeadingZeros, coursesInSection, isTestStudent, termFromFileName,
  baseWarnings, totalsDiffer, DEFAULT_BASE,
} from '../src/canvas.js';
import { DEMO } from '../src/demo-data.js';

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const d451 = parseCanvas(fx('synthetic_451.csv'));
const d458 = parseCanvas(fx('synthetic_458_558.csv'));

test('fixtures match the bundled demo data', () => {
  assert.equal(DEMO['synthetic_451.csv'], fx('synthetic_451.csv'));
  assert.equal(DEMO['synthetic_458_558.csv'], fx('synthetic_458_558.csv'));
});

test('test student is excluded', () => {
  assert.equal(d451.students.length, 40);
  assert.equal(d451.testRows.length, 1);
  assert.ok(!d451.students.some((s) => s.name === 'Student, Test' || s.sisRaw === ''));
  assert.ok(isTestStudent('Student, Test', '012345678'));
  assert.ok(isTestStudent('Someone, Real', ''));
  assert.ok(!isTestStudent('Someone, Real', '012345678'));
});

test('458/558 split into two cohorts by course number', () => {
  assert.deepEqual(d458.cohorts.map((c) => [c.key, c.students.length]), [['CECS 458', 18], ['CECS 558', 9]]);
  assert.deepEqual(coursesInSection('CECS 458 Sec01 90002 Deep Learning and CECS 558 Sec01 90003 Deep Learning'), ['CECS 458', 'CECS 558']);
  assert.deepEqual(coursesInSection('CECS 451 Sec02 90001 Artificial Intelligence'), ['CECS 451']);
});

test('leading zeros stripped from SIS User ID', () => {
  assert.equal(stripLeadingZeros('012345678'), '12345678');
  assert.equal(stripLeadingZeros('0000'), '0');
  assert.ok(d451.students.every((s) => s.sisRaw.startsWith('0') && s.sisId === s.sisRaw.replace(/^0+/, '')));
  assert.ok(d451.students.every((s) => s.sisId.length === 8));
});

test('quoted names with commas and quotes', () => {
  const names = d451.students.map((s) => s.name);
  assert.ok(names.includes('Oakhaven, Jr., Perrin'));
  assert.ok(names.includes('O\'Larkspur, Mae "Mo"'));
  assert.equal(d451.students.find((s) => s.name === 'Oakhaven, Jr., Perrin').section, 'CECS 451 Sec02 90001 Artificial Intelligence');
});

test('BOM fixture parses the Student header', () => {
  assert.ok(fx('synthetic_458_558.csv').startsWith('\ufeff'));
  assert.equal(d458.header[0], 'Student');
  assert.equal(d458.students.length, 27);
});

test('columns: assignments, points possible, posting, groups, totals', () => {
  assert.equal(d451.assignments.length, 12);
  assert.equal(d451.assignments[0].possible, 30);
  assert.equal(d451.assignments[0].posting, 'Manual Posting');
  assert.deepEqual(d451.groups.map((g) => g.name), ['Assignments', 'Midterms', 'Final Project']);
  assert.deepEqual(d458.groups.map((g) => g.name), ['Assignments', 'Midterm Exams', 'Term Project']);
  assert.deepEqual(d451.baseColumns, ['Current Score', 'Unposted Current Score', 'Final Score', 'Unposted Final Score']);
});

test('warnings: blank cells, unposted assignments, override', () => {
  const blanks = d451.students.filter((s) => s.blanks.length);
  assert.equal(blanks.reduce((t, s) => t + s.blanks.length, 0), 4);
  assert.ok(blanks.every((s) => s.blanks.every((b) => /^Exam \d$/.test(b))));
  assert.deepEqual(d451.unpostedAssignments, [{ group: 'Final Project', titles: ['Phase 3', 'Peer Review'], students: 40 }]);
  assert.equal(d451.students.filter((s) => s.hasOverride).length, 1);
  const titles = d451.warnings.map((w) => w.title).join('\n');
  assert.match(titles, /4 blank assignment cell/);
  assert.match(titles, /Phase 3, Peer Review/);
  assert.match(titles, /Override/);
  assert.ok(d451.students.every((s) => s.unposted));
});

test('duplicate IDs and unknown sections are warned', () => {
  const lines = fx('synthetic_451.csv').split('\n');
  const dup = lines[3];
  const noCourse = lines[4].replace('CECS 451 Sec02 90001 Artificial Intelligence', 'Independent Study');
  const d = parseCanvas([...lines.slice(0, 5), dup, noCourse].join('\n'));
  const titles = d.warnings.map((w) => w.title).join('\n');
  assert.match(titles, /Duplicate SIS User ID/);
  assert.match(titles, /no course number/);
  assert.ok(d.cohorts.some((c) => c.key.startsWith('Section: ')));
});

test('base-column warnings and totals that differ', () => {
  const s = d451.students.map((x) => ({ ...x, scores: { ...x.scores } }));
  s[0].scores[DEFAULT_BASE] = null;
  s[1].scores[DEFAULT_BASE] = NaN;
  assert.match(baseWarnings(s, DEFAULT_BASE)[0].title, /^2 student/);
  assert.deepEqual(baseWarnings(d451.students, DEFAULT_BASE), []);
  const t = totalsDiffer(d451.students, d451.baseColumns);
  assert.equal(t.vsRef[DEFAULT_BASE], 0);
  assert.equal(t.vsRef['Final Score'], 40);
});

test('rejects non-Canvas files', () => {
  assert.throws(() => parseCanvas('a,b\n1,2\n'), /missing column/);
  assert.throws(() => parseCanvas(''), /empty/);
});

test('term from export file name', () => {
  assert.equal(termFromFileName('2026-12-18T1707_Grades-CECS_451_Sec02.csv'), '26f');
  assert.equal(termFromFileName('2027-05-10T0900_Grades-X.csv'), '27s');
  assert.equal(termFromFileName('2027-07-01T0900_Grades-X.csv'), '27u');
});
