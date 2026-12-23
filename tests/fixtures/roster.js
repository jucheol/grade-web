// Builds a synthetic Faculty Center grade roster saved as MHTML (test fixture only).
// Same PeopleSoft field ids and MHTML layout (quoted-printable HTML part) as the real page;
// every name, ID and grade is invented. Run: node tests/fixtures/roster.js

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseCanvas, DEFAULT_BASE } from '../../src/canvas.js';
import { gradeCohort, DEFAULT_CUTOFFS } from '../../src/grading.js';

const here = dirname(fileURLToPath(import.meta.url));
const BOUNDARY = '----MultipartBoundary--syntheticRosterFixture0000----';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Quoted-printable encoding with CRLF line ends and soft breaks, as Chrome writes MHTML. */
export function qpEncode(text) {
  const bytes = new TextEncoder().encode(text.replace(/\r?\n/g, '\n'));
  let out = '';
  let line = 0;
  for (const b of bytes) {
    if (b === 10) { out += '\r\n'; line = 0; continue; }
    const piece = b === 61 || b > 126 || (b < 32 && b !== 9) ? `=${b.toString(16).toUpperCase().padStart(2, '0')}` : String.fromCharCode(b);
    if (line + piece.length > 75) { out += '=\r\n'; line = 0; }
    out += piece;
    line += piece.length;
  }
  return out;
}

function select(id, options, selected) {
  return `<select id="${id}" class="PSDROPDOWNLIST">${options.map((o) =>
    `<option value="${esc(o)}"${o === selected ? ' selected="selected"' : ''}>${esc(o)}</option>`).join('')}</select>`;
}

/**
 * @param {{className:string, classTitle:string, term:string, approval:string, rosterType?:string,
 *   rows:{emplid:string, name:string, grade:string, official?:string, career?:string, basis?:string, editable?:boolean}[]}} cfg
 */
export function makeRosterMHTML(cfg) {
  const rows = cfg.rows.map((r, i) => `<tr>
<td class="gsfield"><div id="win0divDERIVED_SSSMAIL_EMAIL_ADDR$${i}"><span id="DERIVED_SSSMAIL_EMAIL_ADDR$span$${i}" class="PSHYPERLINKDISABLED" title="Send E-mail">${esc(r.name)}</span></div></td>
<th scope="row"><span class="psaccesshidden">Row</span> ${i + 1}</th>
<td class="gsfield"><b class="ui-table-cell-label">ID</b><div id="win0divGRADE_ROSTER_EMPLID$${i}"><span class="PSEDITBOX_DISPONLY" id="GRADE_ROSTER_EMPLID$${i}">${esc(r.emplid)}</span>
</div></td>
<td class="gsfield"><b class="ui-table-cell-label">Roster Grade</b><div id="win0divDERIVED_SR_RSTR_CRSE_GRADE_INPUT$${i}">${r.editable
    ? select(`DERIVED_SR_RSTR_CRSE_GRADE_INPUT$${i}`, ['', 'A', 'B', 'C', 'D', 'F', 'WU', 'I'], r.grade)
    : `<span class="PSDROPDOWNLIST_DISPONLY" id="DERIVED_SR_RSTR_CRSE_GRADE_INPUT$${i}">${esc(r.grade)}</span>`}
</div></td>
<td class="gsfield"><div id="win0divSTDNT_ENRL_CRSE_GRADE_OFF$${i}"><span class="PSEDITBOX_DISPONLY" id="STDNT_ENRL_CRSE_GRADE_OFF$${i}">${esc(r.official ?? '')}</span></div></td>
<td class="gsfield"><div id="win0divACADCAR$${i}"><span class="PSEDITBOX_DISPONLY" id="ACADCAR$${i}">${esc(r.career ?? 'Undergraduate')}</span></div></td>
<td class="gsfield"><div id="win0divGBE$${i}"><span class="PSEDITBOX_DISPONLY" id="GBE$${i}">${esc(r.basis ?? 'Graded')}</span></div></td>
</tr>`).join('\n');
  const html = `<!DOCTYPE html>
<html dir="ltr" lang="en"><head><meta charset="utf-8"><title>PeopleUX: Grade Roster: ${esc(cfg.term)}</title></head>
<body class="PSPAGE">
<div id="win0divDERIVED_SSR_FC_SSR_CLASSNAME_LONG"><span class="PSEDITBOX_DISPONLY" id="DERIVED_SSR_FC_SSR_CLASSNAME_LONG">${esc(cfg.className)}</span></div>
<div id="win0divDERIVED_SSR_FC_DESCR254"><span class="PSEDITBOX_DISPONLY" id="DERIVED_SSR_FC_DESCR254">${esc(cfg.classTitle)}</span></div>
<label for="DERIVED_SR_GRD_RSTR_TYPE_SEQ">Grade Roster Type</label>${select('DERIVED_SR_GRD_RSTR_TYPE_SEQ', ['Final Grade', 'Mid-Term Progress'], cfg.rosterType ?? 'Final Grade')}
<label>Approval Status</label>${select('GRADE_RSTR_TYPE_GR_APPROVAL_STATUS$0', ['Approved', 'Not Reviewed', 'Ready for Review'], cfg.approval)}
<table class="PSLEVEL1GRIDWBO" id="GRADE_ROSTER$scroll$0"><thead><tr><th>Select</th><th>Name</th><th>ID</th><th>Roster Grade</th><th>Official Grade</th><th>Academic Career</th><th>Grading Basis</th></tr></thead>
<tbody>
${rows}
</tbody></table>
</body></html>
`;
  return [
    'From: <Saved by Blink>',
    'Snapshot-Content-Location: https://example.invalid/psc/SS_GRADE_RSTR.GBL?Page=SS_GRADE_ROSTER',
    `Subject: PeopleUX: Grade Roster: ${cfg.term}`,
    'Date: Wed, 23 Dec 2026 05:00:00 GMT',
    'MIME-Version: 1.0',
    'Content-Type: multipart/related;',
    '\ttype="text/html";',
    `\tboundary="${BOUNDARY}"`,
    '',
    '',
    `--${BOUNDARY}`,
    'Content-Type: text/html',
    'Content-ID: <frame-synthetic@mhtml.blink>',
    'Content-Transfer-Encoding: quoted-printable',
    'Content-Location: https://example.invalid/psc/SS_GRADE_RSTR.GBL?Page=SS_GRADE_ROSTER',
    '',
    qpEncode(html),
    `--${BOUNDARY}`,
    'Content-Type: image/gif',
    'Content-Transfer-Encoding: base64',
    'Content-Location: https://example.invalid/cs/PT_GRID_NO_TABS_1.gif',
    '',
    'R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=',
    '',
    `--${BOUNDARY}--`,
    '',
  ].join('\r\n');
}

/**
 * Roster for the synthetic CECS 451 export: each student's letter at the default settings, then
 * four known differences: the first student's grade changed, the second not entered, the third
 * left off the roster, and one extra withdrawn student only on the roster.
 */
export function roster451() {
  const data = parseCanvas(readFileSync(join(here, 'synthetic_451.csv'), 'utf8'));
  const students = data.cohorts[0].students;
  const rows = gradeCohort(students, { base: DEFAULT_BASE, curve: 0, cutoffs: DEFAULT_CUTOFFS });
  const byName = [...rows].sort((a, b) => a.student.name.localeCompare(b.student.name, 'en'));
  const pick = byName.filter((r) => r.letter);
  const changed = pick[0];
  const blank = pick[1];
  const missing = pick[2];
  const out = byName.filter((r) => r !== missing).map((r) => ({
    emplid: `0${r.student.sisId}`,
    name: r.student.name.replace(', ', ','),
    grade: r === blank ? '' : r === changed ? (r.letter === 'A' ? 'B' : 'A') : (r.letter ?? ''),
  }));
  out.push({ emplid: '012340000', name: 'Withdrawnly, Testa', grade: '', official: 'W', basis: 'Administra', career: 'Post-baccalaureate' });
  return {
    mhtml: makeRosterMHTML({
      className: 'CECS 451 - 02  (90001)', classTitle: 'Artificial Intelligence (Seminar)',
      term: 'Fall 2026', approval: 'Ready for Review', rows: out,
    }),
    changed: changed.student.sisId,
    blank: blank.student.sisId,
    missing: missing.student.sisId,
    rosterOnly: '12340000',
    count: students.length,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(here, 'synthetic_roster_451.mhtml'), roster451().mhtml);
  console.log('wrote synthetic_roster_451.mhtml');
}
