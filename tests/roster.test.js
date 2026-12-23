import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCanvas, DEFAULT_BASE } from '../src/canvas.js';
import { gradeCohort, DEFAULT_CUTOFFS } from '../src/grading.js';
import {
  decodeQuotedPrintable, isMHTML, mhtmlHtml, parseRoster, readRoster, fieldValue, courseOf, compareRoster, overlap,
} from '../src/roster.js';
import { makeRosterMHTML, qpEncode, roster451 } from './fixtures/roster.js';

const dec = (b) => new TextDecoder().decode(b);
const fx = roster451();
const students = parseCanvas(readFileSync(new URL('./fixtures/synthetic_451.csv', import.meta.url), 'utf8')).cohorts[0].students;
const settings = { base: DEFAULT_BASE, curve: 0, cutoffs: DEFAULT_CUTOFFS };

test('quoted-printable: escapes, soft line breaks (CRLF and LF), UTF-8', () => {
  assert.equal(dec(decodeQuotedPrintable('a=3Db=\r\nc=C3=A9 d=\ne')), 'a=bcé de');
  const s = `${'x'.repeat(200)} id="GRADE$0" é ✓`;
  assert.equal(dec(decodeQuotedPrintable(qpEncode(s))), s);
});

test('the committed fixture file is what the generator makes', () => {
  assert.equal(readFileSync(new URL('./fixtures/synthetic_roster_451.mhtml', import.meta.url), 'utf8'), fx.mhtml);
});

test('MHTML: detection and the HTML part', () => {
  assert.ok(isMHTML(fx.mhtml));
  assert.ok(!isMHTML('Student,ID,SIS User ID\n'));
  const html = mhtmlHtml(fx.mhtml);
  assert.match(html, /<title>PeopleUX: Grade Roster: Fall 2026<\/title>/);
  assert.ok(!html.includes('=3D'));
  assert.throws(() => mhtmlHtml('Student,ID\n'), /not an MHTML/);
});

test('roster header and rows', () => {
  const r = readRoster(fx.mhtml);
  assert.equal(r.className, 'CECS 451 - 02 (90001)');
  assert.equal(r.course, 'CECS 451');
  assert.equal(r.classTitle, 'Artificial Intelligence (Seminar)');
  assert.equal(r.term, 'Fall 2026');
  assert.equal(r.rosterType, 'Final Grade');
  assert.equal(r.approval, 'Ready for Review');
  assert.equal(r.editable, false);
  assert.equal(r.rows.length, fx.count);
  assert.ok(r.rows.every((x) => /^[1-9]\d*$/.test(x.emplid)), 'leading zeros stripped');
  const w = r.rows.find((x) => x.emplid === fx.rosterOnly);
  assert.deepEqual([w.rosterGrade, w.officialGrade, w.basis, w.career], ['', 'W', 'Administra', 'Post-baccalaureate']);
  assert.ok(r.rows.every((x) => x.name.includes(',')));
});

test('roster grades in edit mode (select) and entities in names', () => {
  const r = readRoster(makeRosterMHTML({
    className: 'CECS 558 - 01 (90003)', classTitle: 'Deep Learning', term: 'Spring 2027', approval: 'Not Reviewed',
    rows: [
      { emplid: '000123456', name: 'Ampers & Co, Testa', grade: 'B', editable: true },
      { emplid: '7654321', name: 'Plain, Row', grade: '' , editable: true },
    ],
  }));
  assert.equal(r.course, 'CECS 558');
  assert.equal(r.editable, true);
  assert.deepEqual(r.rows.map((x) => [x.emplid, x.name, x.rosterGrade]), [['123456', 'Ampers & Co, Testa', 'B'], ['7654321', 'Plain, Row', '']]);
});

test('field values: exact ids only, selects, inputs, missing ids', () => {
  const html = '<span id="X$1">one</span><span id="X$10">ten</span><input id="V" value="a&amp;b"><select id="S"><option>p</option><option selected>q</option></select>';
  assert.equal(fieldValue(html, 'X$1'), 'one');
  assert.equal(fieldValue(html, 'X$10'), 'ten');
  assert.equal(fieldValue(html, 'V'), 'a&b');
  assert.equal(fieldValue(html, 'S'), 'q');
  assert.equal(fieldValue(html, 'nope'), null);
  assert.equal(courseOf('CECS 458 - 01  (10298)'), 'CECS 458');
  assert.throws(() => parseRoster('<html><body>no roster</body></html>'), /no grade roster rows/);
});

test('compare: same, different, not entered, not on roster, only on roster, excluded', () => {
  const roster = readRoster(fx.mhtml);
  const ids = new Set(students.map((s) => s.sisId));
  assert.equal(overlap(roster, ids), fx.count - 1);

  const rows = gradeCohort(students, settings);
  const cmp = compareRoster(rows, roster);
  assert.equal(cmp.byId.get(fx.changed).status, 'differs');
  assert.equal(cmp.byId.get(fx.blank).status, 'not-entered');
  assert.equal(cmp.byId.get(fx.missing).status, 'not-on-roster');
  assert.deepEqual(cmp.rosterOnly.map((x) => x.emplid), [fx.rosterOnly]);
  const graded = rows.filter((r) => r.letter).length;
  assert.equal(cmp.counts.match, graded - 3);
  assert.equal(cmp.counts['roster-only'], 1);

  // A student excluded here is not counted as different.
  const rows2 = gradeCohort(students, settings, { excluded: new Map([[fx.changed, 'incomplete']]) });
  const cmp2 = compareRoster(rows2, roster);
  assert.equal(cmp2.byId.get(fx.changed).status, 'excluded');
  assert.equal(cmp2.counts.differs, 0);

  // Changing the cutoffs here changes what differs from the roster.
  const rows3 = gradeCohort(students, { ...settings, curve: 30 });
  assert.ok(compareRoster(rows3, roster).counts.differs > 1);
});
