// Canvas gradebook CSV export -> { students, cohorts, assignments, groups, warnings }.
// Pure functions, no DOM. Student data stays in memory only.

import { parseCSV } from './csv.js';

export const TOTAL_KINDS = ['Current', 'Unposted Current', 'Final', 'Unposted Final'];
export const TOTAL_COLUMNS = TOTAL_KINDS.map((k) => `${k} Score`);
export const DEFAULT_BASE = 'Unposted Final Score';

const ASSIGNMENT_RE = /^(.*) \((\d+)\)$/;
const GROUP_RE = /^(.+?) (Current|Unposted Current|Final|Unposted Final) Score$/;
const COURSE_RE = /\b([A-Z]{2,5})\s?(\d{3,4}[A-Z]?)\b/g;
const TOL = 0.0051; // Canvas rounds percentages to 2 decimals

/** Parse a number cell. '' -> null, non-numeric -> NaN. */
export function num(cell) {
  const s = (cell ?? '').trim();
  if (s === '') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : NaN;
}

/** Strip leading zeros from a SIS User ID (Faculty Center format). */
export function stripLeadingZeros(id) {
  const s = (id ?? '').trim();
  return s.replace(/^0+(?=\d)/, '');
}

/** Course numbers ("CECS 458") found in a Section string, de-duplicated, in order. */
export function coursesInSection(section) {
  const out = [];
  for (const m of (section ?? '').matchAll(COURSE_RE)) {
    const c = `${m[1]} ${m[2]}`;
    if (!out.includes(c)) out.push(c);
  }
  return out;
}

export function isTestStudent(name, sisId) {
  return (name ?? '').trim() === 'Student, Test' || (sisId ?? '').trim() === '';
}

/** Classify header columns. */
export function classifyColumns(header) {
  const assignments = [];
  const groupMap = new Map();
  const totals = {};
  const col = {};
  header.forEach((h, i) => {
    const name = h.trim();
    col[name] = i;
    if (i < 5) return;
    if (TOTAL_COLUMNS.includes(name)) {
      totals[name] = i;
      return;
    }
    let m = name.match(ASSIGNMENT_RE);
    if (m) {
      assignments.push({ index: i, header: name, title: m[1], id: m[2] });
      return;
    }
    m = name.match(GROUP_RE);
    if (m) {
      const g = groupMap.get(m[1]) ?? { name: m[1], cols: {} };
      g.cols[m[2]] = i;
      groupMap.set(m[1], g);
    }
  });
  return { assignments, groups: [...groupMap.values()], totals, col };
}

/**
 * Parse a Canvas gradebook export.
 * @param {string} text CSV text
 * @returns {object}
 */
export function parseCanvas(text) {
  const rows = parseCSV(text).filter((r) => r.some((c) => c.trim() !== ''));
  if (rows.length === 0) throw new Error('The file is empty.');
  const header = rows[0];
  const { assignments, groups, totals, col } = classifyColumns(header);
  for (const required of ['Student', 'SIS User ID', 'Section']) {
    if (!(required in col)) throw new Error(`Not a Canvas gradebook export: missing column "${required}".`);
  }
  const baseColumns = TOTAL_COLUMNS.filter((c) => c in totals);
  if (baseColumns.length === 0) throw new Error('No total score columns (e.g. "Unposted Final Score") found.');

  const cell = (r, name) => (name in col ? (r[col[name]] ?? '') : '');
  const students = [];
  const testRows = [];
  let pointsRow = null;
  let postingRow = null;

  for (const r of rows.slice(1)) {
    const first = (r[0] ?? '').trim();
    if (first === 'Points Possible') {
      pointsRow = r;
      continue;
    }
    if (first === '') {
      if (assignments.some((a) => /posting/i.test(r[a.index] ?? '')) || !postingRow) postingRow = r;
      continue;
    }
    const sisRaw = cell(r, 'SIS User ID').trim();
    if (isTestStudent(first, sisRaw)) {
      testRows.push(first);
      continue;
    }
    const section = cell(r, 'Section').trim();
    const courses = coursesInSection(section);
    const scores = {};
    for (const c of baseColumns) scores[c] = num(r[totals[c]]);
    const items = assignments.map((a) => num(r[a.index]));
    const groupScores = {};
    for (const g of groups) {
      groupScores[g.name] = {};
      for (const [kind, i] of Object.entries(g.cols)) groupScores[g.name][kind] = num(r[i]);
    }
    const blanks = assignments.filter((a, k) => items[k] === null).map((a) => a.title);
    const s = {
      name: first,
      canvasId: cell(r, 'ID').trim(),
      sisRaw,
      sisId: stripLeadingZeros(sisRaw),
      login: cell(r, 'SIS Login ID').trim(),
      section,
      course: courses[0] ?? null,
      courses,
      scores,
      items,
      groupScores,
      blanks,
      override: {
        score: cell(r, 'Override Score').trim(),
        grade: cell(r, 'Override Grade').trim(),
        status: cell(r, 'Override Status').trim(),
      },
    };
    s.hasOverride = Boolean(s.override.score || s.override.grade || s.override.status);
    s.unposted = differs(scores['Final Score'], scores['Unposted Final Score']) ||
      differs(scores['Current Score'], scores['Unposted Current Score']);
    students.push(s);
  }

  for (const a of assignments) {
    a.possible = pointsRow ? num(pointsRow[a.index]) : null;
    a.posting = postingRow ? (postingRow[a.index] ?? '').trim() : '';
  }

  const membership = inferGroups(assignments, groups, students);
  const unpostedAssignments = inferUnposted(assignments, groups, students, membership);

  const cohortMap = new Map();
  for (const s of students) {
    const key = s.course ?? `Section: ${s.section || '(blank)'}`;
    if (!cohortMap.has(key)) cohortMap.set(key, { key, label: key, students: [] });
    cohortMap.get(key).students.push(s);
  }
  const cohorts = [...cohortMap.values()].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));

  const data = { header, assignments, groups, membership, baseColumns, students, cohorts, testRows, unpostedAssignments };
  data.warnings = importWarnings(data);
  return data;
}

function differs(a, b) {
  if (a === null || b === null || Number.isNaN(a) || Number.isNaN(b)) return false;
  return Math.abs(a - b) > 1e-9;
}

function pct(earned, possible) {
  return possible > 0 ? (100 * earned) / possible : null;
}

/** Best subset of `cands` (indices) for which f(subset, student) matches the most students. */
function bestSubset(cands, students, target, value) {
  if (cands.length === 0 || cands.length > 16) return null;
  let best = null;
  for (let mask = 1; mask < 1 << cands.length; mask++) {
    const subset = cands.filter((_, k) => mask & (1 << k));
    let hits = 0;
    let tried = 0;
    for (const s of students) {
      const t = target(s);
      if (t === null || Number.isNaN(t)) continue;
      tried++;
      const v = value(subset, s);
      if (v !== null && Math.abs(v - t) <= TOL) hits++;
    }
    if (tried === 0) continue;
    if (!best || hits > best.hits || (hits === best.hits && subset.length < best.subset.length)) {
      best = { subset, hits, tried };
    }
  }
  return best && best.hits >= Math.max(1, Math.ceil(0.8 * best.tried)) ? best : null;
}

/**
 * Infer which assignments belong to each group, by matching
 * "<Group> Unposted Final Score" = earned / possible over a subset of assignments.
 * Returns Map(groupName -> [assignment index in `assignments`]) for groups it could resolve.
 */
export function inferGroups(assignments, groups, students) {
  const out = new Map();
  if (!assignments.every((a) => a.possible > 0)) return out;
  let free = assignments.map((_, k) => k);
  for (const g of groups) {
    if (!('Unposted Final' in g.cols)) continue;
    const best = bestSubset(
      free,
      students,
      (s) => s.groupScores[g.name]['Unposted Final'],
      (subset, s) => {
        let e = 0;
        let p = 0;
        for (const k of subset) {
          const v = s.items[k];
          if (Number.isNaN(v)) return null;
          e += v ?? 0;
          p += assignments[k].possible;
        }
        return pct(e, p);
      },
    );
    if (best) {
      out.set(g.name, best.subset);
      free = free.filter((k) => !best.subset.includes(k));
    }
  }
  return out;
}

/**
 * Infer unposted assignments: within a group, the subset U whose removal turns
 * "Unposted Final" into "Final" (unposted counted as 0) for most students.
 * Returns [{ group, titles: [..] | null }] for groups whose posted and unposted scores differ.
 */
export function inferUnposted(assignments, groups, students, membership) {
  const out = [];
  for (const g of groups) {
    const affected = students.filter(
      (s) => differs(s.groupScores[g.name].Final, s.groupScores[g.name]['Unposted Final']) ||
        differs(s.groupScores[g.name].Current, s.groupScores[g.name]['Unposted Current']),
    );
    if (affected.length === 0) continue;
    const members = membership.get(g.name);
    let titles = null;
    if (members) {
      const possible = members.reduce((t, k) => t + assignments[k].possible, 0);
      const best = bestSubset(
        members,
        affected,
        (s) => s.groupScores[g.name].Final,
        (unposted, s) => {
          let e = 0;
          for (const k of members) if (!unposted.includes(k)) e += s.items[k] ?? 0;
          return pct(e, possible);
        },
      );
      if (best) titles = best.subset.map((k) => assignments[k].title);
    }
    out.push({ group: g.name, titles, students: affected.length });
  }
  return out;
}

/** Warnings shown at import (independent of the chosen base column). */
export function importWarnings(data) {
  const w = [];
  const { students, testRows, unpostedAssignments } = data;
  if (testRows.length) {
    w.push({ kind: 'info', title: `Excluded ${testRows.length} test student row(s) (Student, Test / blank SIS User ID).`, items: [] });
  }
  const blankStudents = students.filter((s) => s.blanks.length);
  if (blankStudents.length) {
    const cells = blankStudents.reduce((t, s) => t + s.blanks.length, 0);
    w.push({
      kind: 'warn',
      title: `${cells} blank assignment cell(s) for ${blankStudents.length} student(s). Blanks count as 0 in Final / Unposted Final Score and are ignored in Current scores.`,
      items: blankStudents.map((s) => `${s.name} (${s.course ?? s.section}): ${s.blanks.join(', ')}`),
    });
  }
  for (const u of unpostedAssignments) {
    w.push({
      kind: 'warn',
      title: u.titles
        ? `Unposted grades in ${u.group}: ${u.titles.join(', ')} (${u.students} student(s) affected).`
        : `Unposted grades in ${u.group} (${u.students} student(s) affected; assignment not identified).`,
      items: [],
    });
  }
  const ov = students.filter((s) => s.hasOverride);
  if (ov.length) {
    w.push({
      kind: 'warn',
      title: `${ov.length} student(s) have a Canvas Override Score/Grade.`,
      items: ov.map((s) => `${s.name}: ${[s.override.score, s.override.grade, s.override.status].filter(Boolean).join(' / ')}`),
    });
  }
  const seen = new Map();
  for (const s of students) seen.set(s.sisId, (seen.get(s.sisId) ?? 0) + 1);
  const dups = [...seen].filter(([, n]) => n > 1);
  if (dups.length) {
    w.push({ kind: 'error', title: `Duplicate SIS User ID(s): ${dups.length}.`, items: dups.map(([id, n]) => `${id} × ${n}`) });
  }
  const noCourse = students.filter((s) => s.courses.length === 0);
  if (noCourse.length) {
    w.push({
      kind: 'error',
      title: `${noCourse.length} student(s) in a section with no course number; grouped by section text.`,
      items: [...new Set(noCourse.map((s) => s.section || '(blank)'))],
    });
  }
  const multi = students.filter((s) => s.courses.length > 1);
  if (multi.length) {
    w.push({
      kind: 'warn',
      title: `${multi.length} student(s) in a section naming several courses; assigned to the first.`,
      items: multi.map((s) => `${s.name}: ${s.section}`),
    });
  }
  return w;
}

/** Warnings that depend on the base column: missing or non-numeric base scores. */
export function baseWarnings(students, base) {
  const bad = students.filter((s) => s.scores[base] === null || Number.isNaN(s.scores[base]));
  if (!bad.length) return [];
  return [{
    kind: 'error',
    title: `${bad.length} student(s) have a blank or non-numeric "${base}"; they are not graded.`,
    items: bad.map((s) => s.name),
  }];
}

/** Students whose four total columns are not all equal, and per-column differences from `ref`. */
export function totalsDiffer(students, baseColumns, ref = DEFAULT_BASE) {
  const anyDiff = students.filter((s) => {
    const v = baseColumns.map((c) => s.scores[c]);
    return v.some((x) => differs(x, v[0]) || (x === null) !== (v[0] === null));
  }).length;
  const vsRef = {};
  for (const c of baseColumns) {
    vsRef[c] = students.filter((s) => differs(s.scores[c], s.scores[ref])).length;
  }
  return { anyDiff, vsRef };
}

/** Term hint like "26f" from a Canvas export file name "2026-12-18T1707_Grades-...". */
export function termFromFileName(fileName, now = new Date()) {
  const m = (fileName ?? '').match(/(20\d\d)-(\d\d)-\d\d/);
  const year = m ? Number(m[1]) : now.getFullYear();
  const month = m ? Number(m[2]) : now.getMonth() + 1;
  const season = month <= 5 ? 's' : month <= 7 ? 'u' : 'f';
  return `${String(year).slice(2)}${season}`;
}
