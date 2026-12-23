// Faculty Center grade roster, saved from the browser as MHTML ("Save page as… > Webpage, Single File").
// Reads the class header and one row per student from the page's PeopleSoft field ids, and compares
// the roster with this page's letters. Pure functions, no DOM; runs in the browser and in Node tests.

import { stripLeadingZeros } from './canvas.js';
import { LETTERS } from './grading.js';

// PeopleSoft field ids on the Faculty Center "Grade Roster" page (SS_GRADE_ROSTER); `$i` is the row.
export const FIELDS = Object.freeze({
  emplid: 'GRADE_ROSTER_EMPLID$',
  name: 'DERIVED_SSSMAIL_EMAIL_ADDR$span$',
  rosterGrade: 'DERIVED_SR_RSTR_CRSE_GRADE_INPUT$',
  officialGrade: 'STDNT_ENRL_CRSE_GRADE_OFF$',
  career: 'ACADCAR$',
  basis: 'GBE$',
  className: 'DERIVED_SSR_FC_SSR_CLASSNAME_LONG',
  classTitle: 'DERIVED_SSR_FC_DESCR254',
  rosterType: 'DERIVED_SR_GRD_RSTR_TYPE_SEQ',
  approval: 'GRADE_RSTR_TYPE_GR_APPROVAL_STATUS$0',
});

/** Quoted-printable text (RFC 2045) to bytes; soft line breaks removed. */
export function decodeQuotedPrintable(text) {
  const out = [];
  const enc = new TextEncoder();
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '=') {
      if (text[i + 1] === '\r' && text[i + 2] === '\n') { i += 2; continue; }
      if (text[i + 1] === '\n') { i += 1; continue; }
      const hex = text.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) { out.push(parseInt(hex, 16)); i += 2; continue; }
      out.push(61);
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 128) out.push(code);
    else out.push(...enc.encode(ch));
  }
  return new Uint8Array(out);
}

function decodeBase64(text) {
  const bin = atob(text.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** True when the text looks like an MHTML (MIME multipart) web archive. */
export function isMHTML(text) {
  const head = text.slice(0, 4000);
  return /^MIME-Version:/im.test(head) && /multipart\/related/i.test(head);
}

/** The main HTML document of an MHTML file: its first text/html part, decoded. */
export function mhtmlHtml(text) {
  const m = /boundary="?([^";\r\n]+)"?/i.exec(text.slice(0, 4000));
  if (!m) throw new Error('not an MHTML file (no MIME boundary)');
  for (const part of text.split(`--${m[1]}`)) {
    const sep = /\r?\n\r?\n/.exec(part);
    if (!sep) continue;
    const head = part.slice(0, sep.index);
    if (!/^content-type:\s*text\/html/im.test(head)) continue;
    const body = part.slice(sep.index + sep[0].length);
    const enc = (/^content-transfer-encoding:\s*([\w-]+)/im.exec(head)?.[1] ?? '8bit').toLowerCase();
    const charset = /charset="?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
    const bytes = enc === 'quoted-printable' ? decodeQuotedPrintable(body)
      : enc === 'base64' ? decodeBase64(body)
        : new TextEncoder().encode(body);
    return new TextDecoder(charset).decode(bytes);
  }
  throw new Error('no HTML part in the MHTML file');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

function textOf(html) {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/**
 * The value shown by the element with this exact id: the selected option of a <select>,
 * the value of an <input>, otherwise its text. null when the id is not on the page.
 */
export function fieldValue(html, id) {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) return null;
  const start = html.lastIndexOf('<', at);
  const tag = /^<([a-z0-9]+)/i.exec(html.slice(start, start + 20))?.[1]?.toLowerCase() ?? '';
  const openEnd = html.indexOf('>', at);
  const attrs = html.slice(start, openEnd + 1);
  if (tag === 'input') return decodeEntities(/\bvalue="([^"]*)"/i.exec(attrs)?.[1] ?? '').trim();
  const close = html.indexOf(`</${tag}`, openEnd);
  const inner = html.slice(openEnd + 1, close < 0 ? openEnd + 1 : close);
  if (tag === 'select') {
    for (const o of inner.matchAll(/<option([^>]*)>([^<]*)/gi)) {
      if (/\bselected\b/i.test(o[1])) return decodeEntities(o[2]).trim();
    }
    return '';
  }
  return textOf(inner);
}

function tagOf(html, id) {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) return null;
  const start = html.lastIndexOf('<', at);
  return /^<([a-z0-9]+)/i.exec(html.slice(start, start + 20))?.[1]?.toLowerCase() ?? null;
}

/** "CECS 451" from "CECS 451 - 02  (7356)". */
export function courseOf(className) {
  const m = /\b([A-Z]{2,5})\s+(\d{3}[A-Z]?)\b/.exec(className ?? '');
  return m ? `${m[1]} ${m[2]}` : null;
}

/**
 * Parse the Faculty Center grade roster page.
 * @returns {{className:string, course:string|null, classTitle:string, term:string, rosterType:string,
 *   approval:string, editable:boolean, rows:{emplid:string, name:string, rosterGrade:string,
 *   officialGrade:string, career:string, basis:string}[]}}
 */
export function parseRoster(html) {
  const rows = [];
  let editable = false;
  for (let i = 0; ; i++) {
    const id = fieldValue(html, `${FIELDS.emplid}${i}`);
    if (id === null) break;
    if (tagOf(html, `${FIELDS.rosterGrade}${i}`) === 'select') editable = true;
    rows.push({
      emplid: stripLeadingZeros(id),
      name: fieldValue(html, `${FIELDS.name}${i}`) ?? '',
      rosterGrade: (fieldValue(html, `${FIELDS.rosterGrade}${i}`) ?? '').toUpperCase(),
      officialGrade: fieldValue(html, `${FIELDS.officialGrade}${i}`) ?? '',
      career: fieldValue(html, `${FIELDS.career}${i}`) ?? '',
      basis: fieldValue(html, `${FIELDS.basis}${i}`) ?? '',
    });
  }
  if (!rows.length) throw new Error('no grade roster rows found (expected the Faculty Center "Grade Roster" page)');
  const className = fieldValue(html, FIELDS.className) ?? '';
  const title = textOf(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
  return {
    className,
    course: courseOf(className),
    classTitle: fieldValue(html, FIELDS.classTitle) ?? '',
    term: /(Spring|Summer|Fall|Winter)\s+20\d\d/i.exec(title)?.[0] ?? '',
    rosterType: fieldValue(html, FIELDS.rosterType) ?? '',
    approval: fieldValue(html, FIELDS.approval) ?? '',
    editable,
    rows,
  };
}

/** Parse a saved MHTML grade roster file. */
export function readRoster(text) {
  return parseRoster(mhtmlHtml(text));
}

/** Number of roster students whose id is among `ids` (Canvas SIS User IDs, leading zeros stripped). */
export function overlap(roster, ids) {
  return roster.rows.filter((r) => ids.has(r.emplid)).length;
}

/**
 * Compare graded rows (gradeCohort output) with a roster. Matching is by student id.
 * Status per Canvas student: match | differs | not-entered | not-on-roster | excluded | no-score.
 * @returns {{byId:Map<string,{grade:string, official:string, basis:string, status:string}>,
 *   rosterOnly:object[], counts:object}}
 */
export function compareRoster(rows, roster) {
  const byEmplid = new Map(roster.rows.map((r) => [r.emplid, r]));
  const counts = { match: 0, differs: 0, 'not-entered': 0, 'not-on-roster': 0, excluded: 0, 'no-score': 0 };
  const byId = new Map();
  for (const r of rows) {
    const id = r.student.sisId;
    const ro = byEmplid.get(id);
    let status;
    if (!ro) status = 'not-on-roster';
    else if (r.excluded) status = 'excluded';
    else if (!ro.rosterGrade) status = 'not-entered';
    else if (r.letter === null) status = 'no-score';
    else status = ro.rosterGrade === r.letter ? 'match' : 'differs';
    counts[status]++;
    byId.set(id, {
      grade: ro?.rosterGrade ?? '',
      official: ro?.officialGrade ?? '',
      basis: ro?.basis ?? '',
      nonLetter: Boolean(ro?.rosterGrade) && !LETTERS.includes(ro.rosterGrade),
      status,
    });
  }
  const ids = new Set(rows.map((r) => r.student.sisId));
  const rosterOnly = roster.rows.filter((r) => !ids.has(r.emplid));
  return { byId, rosterOnly, counts: { ...counts, 'roster-only': rosterOnly.length } };
}
