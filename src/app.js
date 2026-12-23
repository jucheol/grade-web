// Wires state to the page. Student data lives only in memory; settings
// (curve, cutoffs, base column, borderline, target) go to localStorage per course and term.

import { parseCanvas, baseWarnings, totalsDiffer, termFromFileName, DEFAULT_BASE, TOTAL_COLUMNS } from './canvas.js';
import {
  gradeCohort, summarize, minCurveForGPA, largestGaps, nearestCutoff, moveCutoff, cutoffsValid,
  effectiveCutoffs, LETTERS, CUT_LETTERS, DEFAULT_CUTOFFS, DEFAULT_CURVE, DEFAULT_BORDERLINE, clean,
} from './grading.js';
import { sha256Hex, gradesCSV, decisionJSON, readDecision, courseSlug } from './export.js';
import { createChart } from './chart.js';
import { isMHTML, readRoster, compareRoster, overlap } from './roster.js';

const $ = (id) => document.getElementById(id);
const STORE = 'grade-web:v1';

const state = {
  data: null,
  fileName: '',
  sha256: '',
  term: '',
  active: null,
  cohorts: new Map(), // key -> { settings, excluded: Map, overrides: Map }
  sort: 'score',
  filter: null, // 'canvas': letter differs from Canvas's default scheme; 'roster': differs from / missing on the roster
  rosters: new Map(), // cohort key -> { roster, fileName }: Faculty Center grade rosters (.mhtml)
  pendingRosters: [], // rosters loaded before the gradebook CSV
  expanded: new Set(),
  pendingDecision: null,
};

// ---------- helpers ----------

function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
}

const f2 = (x) => (x === null || x === undefined ? '–' : x.toFixed(2));
const signed = (x) => (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(2);
const pct = (x) => `${Math.round(x)}%`;

function message(text, kind = 'info') {
  $('messages').replaceChildren(h('div', { class: `msg msg-${kind}` }, text));
}

function defaults() {
  return {
    base: state.data?.baseColumns.includes(DEFAULT_BASE) ? DEFAULT_BASE : state.data?.baseColumns.at(-1),
    curve: DEFAULT_CURVE,
    cutoffs: { ...DEFAULT_CUTOFFS },
    borderline: DEFAULT_BORDERLINE,
    target: 3.0,
  };
}

const storeKey = (key) => `${STORE}:${key}:${state.term}`;

function loadSettings(key) {
  const d = defaults();
  try {
    const raw = localStorage.getItem(storeKey(key));
    if (!raw) return d;
    const s = JSON.parse(raw);
    const cutoffs = { ...d.cutoffs, ...(s.cutoffs ?? {}) };
    return {
      base: state.data.baseColumns.includes(s.base) ? s.base : d.base,
      curve: Number.isFinite(s.curve) ? s.curve : d.curve,
      cutoffs: cutoffsValid(cutoffs) ? cutoffs : d.cutoffs,
      borderline: Number.isFinite(s.borderline) ? s.borderline : d.borderline,
      target: Number.isFinite(s.target) ? s.target : d.target,
    };
  } catch {
    return d;
  }
}

function saveSettings() {
  const c = cur();
  if (!c) return;
  try {
    localStorage.setItem(storeKey(state.active), JSON.stringify(c.settings));
  } catch {
    /* storage unavailable: settings just are not remembered */
  }
}

const cur = () => state.cohorts.get(state.active);
const cohortData = () => state.data?.cohorts.find((c) => c.key === state.active);

function compute() {
  const c = cur();
  const cd = cohortData();
  const rows = gradeCohort(cd.students, c.settings, c);
  const summary = summarize(rows);
  const gaps = largestGaps(rows, 4, 0.5);
  const ro = state.rosters.get(cd.key);
  const roster = ro ? { ...ro, ...compareRoster(rows, ro.roster) } : null;
  for (const r of rows) r.roster = roster ? roster.byId.get(r.student.sisId) : null;
  return { c, cd, rows, summary, gaps, roster };
}

// ---------- loading ----------

async function loadFile(file) {
  const text = await file.text();
  if (/\.mht(ml)?$/i.test(file.name) || isMHTML(text)) return loadRoster(text, file.name);
  if (/\.json$/i.test(file.name) || /^\s*\{/.test(text)) return loadDecision(text, file.name);
  return loadCSV(text, file.name);
}

/** Several files at once: the gradebook CSV first, then decisions and rosters. */
async function loadFiles(files) {
  const rank = (f) => (/\.csv$/i.test(f.name) ? 0 : /\.json$/i.test(f.name) ? 1 : 2);
  for (const f of [...files].sort((a, b) => rank(a) - rank(b))) await loadFile(f);
}

function loadRoster(text, fileName) {
  let roster;
  try {
    roster = readRoster(text);
  } catch (e) {
    message(`Could not read ${fileName}: ${e.message}.`, 'error');
    return;
  }
  if (!state.data) {
    state.pendingRosters.push({ roster, fileName });
    message(`Faculty Center roster ${roster.className} loaded (${roster.rows.length} students). Now load the Canvas gradebook CSV.`, 'info');
    return;
  }
  attachRoster({ roster, fileName });
  render();
}

/** Attach a roster to the cohort with the same course number, else the one sharing the most students. */
function attachRoster({ roster, fileName }) {
  const cohorts = state.data.cohorts;
  const ids = (cd) => new Set(cd.students.map((s) => s.sisId));
  let cd = cohorts.find((x) => x.key === roster.course);
  if (!cd || overlap(roster, ids(cd)) === 0) {
    cd = [...cohorts].sort((a, b) => overlap(roster, ids(b)) - overlap(roster, ids(a)))[0];
  }
  const matched = overlap(roster, ids(cd));
  if (!matched) {
    message(`${fileName}: none of the roster's ${roster.rows.length} students are in the loaded Canvas CSV.`, 'error');
    return;
  }
  state.rosters.set(cd.key, { roster, fileName });
  state.active = cd.key;
  const notes = [];
  if (roster.course && roster.course !== cd.key) notes.push(`its course (${roster.course}) is not ${cd.key}`);
  if (roster.rosterType && roster.rosterType !== 'Final Grade') notes.push(`roster type is ${roster.rosterType}`);
  if (roster.editable) notes.push('it was saved while grades were being edited; save the roster in Faculty Center, then save the page again');
  const head = `Faculty Center roster ${roster.className} → ${cd.label}: ${roster.rows.length} students, ${matched} found in Canvas.`;
  if (notes.length) message(`${head} Check: ${notes.join('; ')}.`, 'error');
  else message(head, 'ok');
}

async function loadCSV(text, fileName) {
  let data;
  try {
    data = parseCanvas(text);
  } catch (e) {
    message(`Could not read ${fileName}: ${e.message}`, 'error');
    return;
  }
  if (!data.students.length) {
    message(`${fileName}: no students found.`, 'error');
    return;
  }
  state.data = data;
  state.fileName = fileName;
  state.sha256 = await sha256Hex(text);
  state.term = termFromFileName(fileName);
  $('term').value = state.term;
  state.cohorts = new Map();
  state.rosters = new Map();
  for (const cd of data.cohorts) {
    state.cohorts.set(cd.key, { settings: loadSettings(cd.key), excluded: new Map(), overrides: new Map() });
  }
  state.active = data.cohorts[0].key;
  state.expanded.clear();
  const counts = data.cohorts.map((c) => `${c.label} ${c.students.length}`).join(', ');
  message(`Loaded ${data.students.length} students (${counts}).`, 'ok');
  $('workspace').hidden = false;
  if (state.pendingDecision) {
    const d = state.pendingDecision;
    state.pendingDecision = null;
    applyDecision(d);
  }
  for (const p of state.pendingRosters.splice(0)) attachRoster(p);
  render();
}

function loadDecision(text, fileName) {
  let d;
  try {
    d = readDecision(JSON.parse(text));
  } catch (e) {
    message(`Could not read ${fileName}: ${e.message}`, 'error');
    return;
  }
  if (!state.data) {
    state.pendingDecision = d;
    message(`Decision for ${d.course} (${d.term}) loaded. Now load the gradebook CSV it was made from${d.fileName ? ` (${d.fileName})` : ''}.`, 'info');
    return;
  }
  applyDecision(d);
  render();
}

function applyDecision(d) {
  if (!state.cohorts.has(d.course)) {
    message(`This decision is for ${d.course}, which is not in the loaded CSV.`, 'error');
    return;
  }
  state.active = d.course;
  const c = cur();
  const base = state.data.baseColumns.includes(d.settings.base) ? d.settings.base : c.settings.base;
  c.settings = {
    ...c.settings,
    base,
    curve: d.settings.curve,
    cutoffs: { ...d.settings.cutoffs },
    borderline: d.settings.borderline ?? c.settings.borderline,
  };
  if (d.term) {
    state.term = d.term;
    $('term').value = d.term;
  }
  const ids = new Set(cohortData().students.map((s) => s.sisId));
  c.excluded = new Map([...d.excluded].filter(([id]) => ids.has(id)));
  c.overrides = new Map([...d.overrides].filter(([id]) => ids.has(id)));
  const missing = d.excluded.size + d.overrides.size - c.excluded.size - c.overrides.size;
  saveSettings();
  const parts = [`Restored settings for ${d.course}: curve ${signed(d.settings.curve)}, cutoffs ${CUT_LETTERS.map((L) => `${L} ${d.settings.cutoffs[L]}`).join(' / ')}.`];
  if (c.excluded.size || c.overrides.size) parts.push(`${c.excluded.size} exclusion(s), ${c.overrides.size} override(s).`);
  if (missing > 0) parts.push(`${missing} marked student(s) not found in this CSV.`);
  if (d.sha256 && d.sha256 !== state.sha256) {
    parts.unshift('Warning: this decision was made from a different CSV (SHA-256 differs).');
    message(parts.join(' '), 'error');
  } else {
    message(parts.join(' '), 'ok');
  }
}

// ---------- rendering ----------

let chart;

function render() {
  if (!state.data) return;
  const view = compute();
  renderFile();
  renderTabs();
  renderControls(view);
  renderWarnings(view);
  chart.render({
    rows: view.rows,
    cutoffs: view.c.settings.cutoffs,
    curve: view.c.settings.curve,
    borderline: view.c.settings.borderline,
    summary: view.summary,
    gaps: view.gaps,
    nearest: (x) => nearestCutoff(view.c.settings.cutoffs, x),
  });
  $('chart-title').textContent = `${view.cd.label}: distribution of curved scores (curve ${signed(view.c.settings.curve)})`;
  renderSummary(view);
  renderRoster(view);
  renderTable(view);
}

function renderFile() {
  $('file-name').replaceChildren(
    h('strong', {}, state.fileName),
    h('span', { class: 'hash', title: `SHA-256 ${state.sha256}` }, ` · SHA-256 ${state.sha256.slice(0, 12)}…`),
  );
}

function renderTabs() {
  $('tabs').replaceChildren(...state.data.cohorts.map((cd) => h('button', {
    type: 'button',
    role: 'tab',
    class: `tab${cd.key === state.active ? ' on' : ''}`,
    'aria-selected': String(cd.key === state.active),
    onclick: () => {
      state.active = cd.key;
      state.expanded.clear();
      render();
    },
  }, `${cd.label} (${cd.students.length})`)));
}

function setIfIdle(input, value) {
  if (document.activeElement !== input) input.value = value;
}

function renderControls({ c, cd }) {
  const s = c.settings;
  const base = $('base');
  base.replaceChildren(...state.data.baseColumns.map((col) => h('option', { value: col, selected: col === s.base }, col)));
  const td = totalsDiffer(cd.students, state.data.baseColumns, s.base);
  base.title = TOTAL_COLUMNS.filter((col) => col in td.vsRef)
    .map((col) => `${col}: differs from ${s.base} for ${td.vsRef[col]} student(s)`).join('\n');
  $('base-note').textContent = td.anyDiff
    ? `The four total columns differ for ${td.anyDiff} of ${cd.students.length} students${state.data.unpostedAssignments.length ? ' (unposted grades)' : ''}. Hover the menu for details.`
    : 'All four total columns agree.';

  setIfIdle($('curve'), s.curve.toFixed(2));
  const range = $('curve-range');
  range.max = String(Math.max(15, Math.ceil(s.curve)));
  range.min = String(Math.min(0, Math.floor(s.curve)));
  range.value = String(s.curve);
  for (const L of CUT_LETTERS) {
    const inp = $(`cut-${L}`);
    setIfIdle(inp, String(s.cutoffs[L]));
    inp.classList.remove('invalid');
  }
  const raw = effectiveCutoffs(s.cutoffs, s.curve);
  $('raw-cutoffs').textContent = `Raw-score equivalent: ${CUT_LETTERS.map((L) => `${L} ${+raw[L].toFixed(2)}`).join(' / ')}`;
  setIfIdle($('borderline'), String(s.borderline));
  setIfIdle($('target'), s.target.toFixed(2));
  renderTarget();
}

let targetCurve = null;
function renderTarget() {
  const c = cur();
  const cd = cohortData();
  const t = c.settings.target;
  const out = $('target-result');
  const btn = $('target-apply');
  targetCurve = null;
  if (!Number.isFinite(t) || t < 0 || t > 4) {
    out.textContent = 'Enter a GPA between 0 and 4.';
    btn.disabled = true;
    return;
  }
  const res = minCurveForGPA(cd.students, c.settings.base, c.settings.cutoffs, t, c);
  if (!res) {
    out.textContent = `→ not reachable at these cutoffs`;
    btn.disabled = true;
    return;
  }
  targetCurve = res.curve;
  out.textContent = `→ minimal curve ${signed(res.curve)} (GPA ${res.gpa.toFixed(2)})`;
  btn.disabled = Math.abs(res.curve - c.settings.curve) < 1e-9;
}

function renderWarnings({ c, cd }) {
  const all = [...state.data.warnings, ...baseWarnings(cd.students, c.settings.base)];
  const box = $('warnings');
  box.hidden = all.length === 0;
  const serious = all.filter((w) => w.kind !== 'info').length;
  $('warnings-summary').textContent = `Import notes: ${all.length} (${serious} to review)`;
  $('warnings-list').replaceChildren(...all.map((w) => h('li', { class: `w-${w.kind}` },
    w.title,
    w.items.length ? h('ul', {}, ...w.items.map((i) => h('li', {}, i))) : null)));
}

const ROSTER_LABELS = {
  match: 'same', differs: 'different', 'not-entered': 'not entered', 'not-on-roster': 'not on roster',
  excluded: 'excluded here', 'no-score': 'no base score', 'roster-only': 'only on roster',
};

function renderRoster(view) {
  const box = $('roster');
  const ro = view.roster;
  box.hidden = !ro;
  $('roster-only').disabled = !ro;
  if (!ro && state.filter === 'roster') setFilter(null);
  if (!ro) {
    box.replaceChildren();
    return;
  }
  const r = ro.roster;
  const bad = ro.counts.differs + ro.counts['not-entered'] + ro.counts['not-on-roster'] + ro.counts['roster-only'];
  const counts = Object.entries(ro.counts).filter(([k, v]) => v || k === 'match' || k === 'differs')
    .map(([k, v]) => h('span', { class: ['differs', 'not-entered', 'not-on-roster', 'roster-only'].includes(k) && v ? 'roster-bad' : '' }, `${ROSTER_LABELS[k]} ${v}`));
  const sep = (items) => items.flatMap((x, i) => (i ? [' · ', x] : [x]));
  box.replaceChildren(
    h('div', { class: 'roster-line' },
      h('strong', {}, 'Faculty Center roster '),
      `${r.className}${r.term ? ` · ${r.term}` : ''}${r.rosterType ? ` · ${r.rosterType}` : ''}${r.approval ? ` · ${r.approval}` : ''} · ${r.rows.length} students`,
      h('button', {
        type: 'button', class: 'link', title: `Remove ${ro.fileName}`,
        onclick: () => { state.rosters.delete(view.cd.key); if (state.filter === 'roster') setFilter(null); render(); },
      }, 'remove')),
    h('div', { class: `roster-line sub${bad ? '' : ' ok'}` }, 'Roster grade vs letter here: ', ...sep(counts)),
    ro.rosterOnly.length ? h('ul', { class: 'roster-only-list' }, ...ro.rosterOnly.map((x) => h('li', {},
      `${x.name || '(no name)'} (${x.emplid}) — only on the roster`,
      [x.rosterGrade && `roster grade ${x.rosterGrade}`, x.officialGrade && `official grade ${x.officialGrade}`, x.basis && `grading basis ${x.basis}`]
        .filter(Boolean).map((t) => `, ${t}`).join('')))) : null,
  );
}

function renderSummary({ summary: s }) {
  const parts = LETTERS.map((L) => h('span', { class: 'sum-item' },
    h('span', { class: `chip bg-${L}` }, L), ` ${s.counts[L]} (${pct(s.percents[L])})`));
  $('summary').replaceChildren(
    h('div', { class: 'sum-line' }, ...parts,
      h('span', { class: 'gpa' }, 'Class GPA ', h('strong', {}, s.gpa === null ? '–' : s.gpa.toFixed(2)))),
    h('div', { class: 'sum-line sub' },
      `Counted ${s.n} · Mean ${f2(s.mean)} · Median ${f2(s.median)} · Excluded ${s.excluded}`,
      s.overridden ? ` · Overrides ${s.overridden}` : '',
      s.ungraded ? ` · No base score ${s.ungraded}` : '',
      ' · ',
      h('span', {
        class: s.canvasDiffers ? 'canvas-count on' : 'canvas-count',
        title: "Students whose letter differs from Canvas's default scheme (A 90 / B 80 / C 70 / D 60) applied to the base score before the curve",
      }, `Differs from Canvas default scheme ${s.canvasDiffers}`)),
  );
}

function flagsFor(r) {
  const s = r.student;
  const f = [];
  if (r.curved === null) f.push(h('span', { class: 'flag flag-err' }, 'no score'));
  if (r.borderline) f.push(h('span', { class: 'flag flag-border', title: `Within ±${cur().settings.borderline} of ${r.nearCut.join(', ')} cutoff` }, `±${cur().settings.borderline} ${r.nearCut.join('')}`));
  if (s.blanks.length) f.push(h('span', { class: 'flag flag-warn', title: `Blank: ${s.blanks.join(', ')}` }, `blank ${s.blanks.length}`));
  if (s.unposted) f.push(h('span', { class: 'flag', title: 'Posted and unposted totals differ' }, 'unposted'));
  if (s.hasOverride) f.push(h('span', { class: 'flag flag-warn', title: `Canvas override: ${[s.override.score, s.override.grade, s.override.status].filter(Boolean).join(' / ')}` }, 'Canvas override'));
  return f;
}

function canvasCell(r) {
  if (r.canvasLetter === null) return '–';
  if (!r.canvasDiffers) return h('span', { class: 'canvas-same', title: "Same letter under Canvas's default scheme" }, r.canvasLetter);
  return h('span', {
    class: `chip bg-${r.canvasLetter} canvas-diff`,
    title: `Canvas's default scheme (A 90 / B 80 / C 70 / D 60) gives ${r.canvasLetter} for the base score ${f2(r.base)} (before the curve); this page gives ${r.letter}`,
  }, `≠ ${r.canvasLetter}`);
}

const ROSTER_PROBLEMS = new Set(['differs', 'not-entered', 'not-on-roster']);

function rosterCell(r) {
  const ro = r.roster;
  if (!ro) return '';
  const g = ro.grade;
  const chipClass = (x) => `chip ${LETTERS.includes(x) ? `bg-${x}` : 'bg-X'}`;
  switch (ro.status) {
    case 'match': return h('span', { class: 'canvas-same', title: 'Same grade on the Faculty Center roster' }, g);
    case 'differs': return h('span', { class: `${chipClass(g)} roster-diff`, title: `Faculty Center roster grade ${g}; this page gives ${r.letter}` }, `≠ ${g}`);
    case 'not-entered': return h('span', { class: 'flag flag-warn', title: 'No roster grade entered in Faculty Center' }, 'none');
    case 'not-on-roster': return h('span', { class: 'flag flag-err', title: 'This Canvas student is not on the Faculty Center roster' }, 'missing');
    default: return h('span', { class: 'canvas-same', title: `Roster grade ${g || '(none)'}${ro.official ? `, official ${ro.official}` : ''}` }, g || '–');
  }
}

function renderTable({ c, rows }) {
  const focusKey = document.activeElement?.dataset?.key;
  let sorted = state.sort === 'name'
    ? [...rows].sort((a, b) => a.student.name.localeCompare(b.student.name, 'en'))
    : rows;
  if (state.filter === 'canvas') sorted = sorted.filter((r) => r.canvasDiffers);
  if (state.filter === 'roster') sorted = sorted.filter((r) => r.roster && ROSTER_PROBLEMS.has(r.roster.status));
  const body = [];
  if (!sorted.length) {
    body.push(h('tr', {}, h('td', { colspan: 14, class: 'empty' },
      state.filter === 'canvas' ? "No student's letter differs from Canvas's default scheme."
        : state.filter === 'roster' ? 'Every student is on the roster with the same grade.' : 'No students.')));
  }
  for (const r of sorted) {
    const s = r.student;
    const id = s.sisId;
    const open = state.expanded.has(id);
    const cls = ['row', r.excluded ? 'excluded' : '', r.borderline && !r.excluded ? 'borderline' : '',
      r.canvasDiffers ? 'canvas-diff-row' : '', open ? 'open' : ''].join(' ');
    const ovSelect = h('select', {
      'data-key': `ov:${id}`,
      'aria-label': `Override letter for ${s.name}`,
      onchange: (e) => {
        const v = e.target.value;
        if (v) c.overrides.set(id, { letter: v, reason: c.overrides.get(id)?.reason ?? reasonOf(c, id) });
        else c.overrides.delete(id);
        render();
      },
    }, h('option', { value: '' }, '—'), ...LETTERS.map((L) => h('option', { value: L, selected: r.overridden && r.letter === L }, L)));
    body.push(h('tr', { class: cls },
      h('td', { class: 'r' }, r.rank ?? ''),
      h('td', { class: 'name' }, h('button', {
        type: 'button', class: 'expander', 'aria-expanded': String(open), 'data-key': `ex:${id}`,
        onclick: () => {
          if (open) state.expanded.delete(id); else state.expanded.add(id);
          render();
        },
      }, open ? '▾ ' : '▸ ', s.name)),
      h('td', { class: 'mono' }, id),
      h('td', { class: 'r mono' }, f2(r.base)),
      h('td', { class: 'r mono strong' }, f2(r.curved)),
      h('td', {}, r.letter ? h('span', { class: `chip bg-${r.letter}`, title: r.overridden ? `Override (computed ${r.computed})` : '' }, r.letter + (r.overridden ? '*' : '')) : '–'),
      h('td', {}, canvasCell(r)),
      h('td', {}, rosterCell(r)),
      h('td', { class: 'r mono' }, r.gapBelow === null ? '–' : r.gapBelow.toFixed(2)),
      h('td', { class: 'r mono' }, r.toNextCutoff === null ? '–' : `${r.toNextCutoff.toFixed(2)} → ${r.nextLetter}`),
      h('td', { class: 'flags' }, h('div', { class: 'flag-list' }, ...flagsFor(r))),
      h('td', { class: 'c' }, h('input', {
        type: 'checkbox', checked: r.excluded, 'data-key': `x:${id}`, 'aria-label': `Exclude ${s.name}`,
        onchange: (e) => {
          if (e.target.checked) c.excluded.set(id, reasonOf(c, id));
          else c.excluded.delete(id);
          render();
        },
      })),
      h('td', {}, ovSelect),
      h('td', {}, h('input', {
        type: 'text', class: 'reason', placeholder: 'reason', value: reasonOf(c, id), 'data-key': `r:${id}`,
        'aria-label': `Reason for ${s.name}`,
        oninput: (e) => {
          const v = e.target.value;
          reasons.set(`${state.active}:${id}`, v);
          if (c.excluded.has(id)) c.excluded.set(id, v);
          if (c.overrides.has(id)) c.overrides.get(id).reason = v;
        },
      })),
    ));
    if (open) body.push(h('tr', { class: 'detail' }, h('td', { colspan: 14 }, detailFor(r))));
  }
  $('tbody').replaceChildren(...body);
  if (focusKey) document.querySelector(`[data-key="${CSS.escape(focusKey)}"]`)?.focus();
}

const reasons = new Map();
function reasonOf(c, id) {
  return reasons.get(`${state.active}:${id}`) ?? c.overrides.get(id)?.reason ?? c.excluded.get(id) ?? '';
}

function detailFor(r) {
  const s = r.student;
  const kinds = ['Current', 'Unposted Current', 'Final', 'Unposted Final'];
  const groups = state.data.groups;
  const table = h('table', { class: 'groups' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Group'), ...kinds.map((k) => h('th', { class: 'r' }, k)))),
    h('tbody', {},
      ...groups.map((g) => h('tr', {}, h('td', {}, g.name), ...kinds.map((k) => h('td', { class: 'r mono' }, f2(s.groupScores[g.name][k]))))),
      h('tr', { class: 'total' }, h('td', {}, 'Total'), ...kinds.map((k) => h('td', { class: 'r mono' }, f2(s.scores[`${k} Score`]))))),
  );
  const info = [
    h('div', {}, h('strong', {}, 'Section: '), s.section),
    h('div', {}, h('strong', {}, 'Blank items: '), s.blanks.length ? s.blanks.join(', ') : 'none'),
  ];
  if (s.hasOverride) info.push(h('div', {}, h('strong', {}, 'Canvas override: '), [s.override.score, s.override.grade, s.override.status].filter(Boolean).join(' / ')));
  if (r.overridden) info.push(h('div', {}, h('strong', {}, 'Letter override: '), `${r.letter} (computed ${r.computed ?? '–'})`));
  if (r.roster) {
    const ro = r.roster;
    info.push(h('div', {}, h('strong', {}, 'Faculty Center: '), ro.status === 'not-on-roster' ? 'not on the roster'
      : [`roster grade ${ro.grade || '(none)'}`, ro.official && `official grade ${ro.official}`, ro.basis && `grading basis ${ro.basis}`].filter(Boolean).join(', ')));
  }
  return h('div', { class: 'detail-box' }, table, h('div', { class: 'detail-info' }, ...info));
}

// ---------- events ----------

function update(fn) {
  const c = cur();
  if (!c) return;
  fn(c.settings);
  saveSettings();
  render();
}

function bind() {
  chart = createChart($('chart'), {
    onCutoff: (L, v, done) => {
      const next = moveCutoff(cur().settings.cutoffs, L, v);
      if (!next) return;
      cur().settings.cutoffs = next;
      if (done) saveSettings();
      render();
    },
    onGap: (g) => {
      const c = cur();
      const L = nearestCutoff(c.settings.cutoffs, g.mid);
      const next = moveCutoff(c.settings.cutoffs, L, g.mid);
      if (!next) {
        message(`Moving ${L} to ${g.mid.toFixed(2)} would break the cutoff order.`, 'error');
        return;
      }
      c.settings.cutoffs = next;
      saveSettings();
      message(`${L} cutoff moved to ${g.mid.toFixed(2)}: middle of the gap ${g.lo.toFixed(2)}–${g.hi.toFixed(2)}.`, 'ok');
      render();
    },
  });

  const input = $('file');
  input.addEventListener('change', () => {
    if (input.files.length) loadFiles(input.files);
    input.value = '';
  });
  const drop = $('drop');
  // The whole drop zone opens the file chooser (it is a div, so the steps list can be a real <ol>).
  drop.addEventListener('click', (e) => {
    if (e.target !== input) input.click();
  });
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (e.dataTransfer.files.length) loadFiles(e.dataTransfer.files);
  });
  // Dropping a file anywhere else must not navigate away from the page.
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  $('term').addEventListener('change', (e) => {
    state.term = e.target.value.trim() || termFromFileName('');
    saveSettings();
  });
  $('base').addEventListener('change', (e) => update((s) => { s.base = e.target.value; }));
  const num = (el) => {
    const v = parseFloat(el.value);
    return Number.isFinite(v) ? v : null;
  };
  $('curve').addEventListener('input', (e) => {
    const v = num(e.target);
    if (v !== null) update((s) => { s.curve = clean(v); });
  });
  $('curve').addEventListener('change', render);
  $('curve-range').addEventListener('input', (e) => update((s) => { s.curve = clean(Number(e.target.value)); }));
  for (const L of CUT_LETTERS) {
    const inp = $(`cut-${L}`);
    inp.addEventListener('input', () => {
      const v = num(inp);
      const next = v === null ? null : moveCutoff(cur().settings.cutoffs, L, v);
      inp.classList.toggle('invalid', !next);
      if (next) update((s) => { s.cutoffs = next; });
    });
    inp.addEventListener('change', render);
  }
  $('borderline').addEventListener('input', (e) => {
    const v = num(e.target);
    if (v !== null && v >= 0) update((s) => { s.borderline = v; });
  });
  $('target').addEventListener('input', (e) => {
    const v = num(e.target);
    cur().settings.target = v ?? NaN;
    if (v !== null) saveSettings();
    renderTarget();
  });
  $('target-apply').addEventListener('click', () => {
    if (targetCurve === null) return;
    update((s) => { s.curve = targetCurve; });
    message(`Curve set to ${signed(targetCurve)} for target GPA ${cur().settings.target.toFixed(2)}.`, 'ok');
  });
  $('reset').addEventListener('click', () => {
    const c = cur();
    c.settings = { ...defaults(), target: c.settings.target };
    saveSettings();
    render();
  });
  $('sort-score').addEventListener('click', () => setSort('score'));
  $('sort-name').addEventListener('click', () => setSort('name'));
  $('canvas-only').addEventListener('click', () => { setFilter(state.filter === 'canvas' ? null : 'canvas'); render(); });
  $('roster-only').addEventListener('click', () => { setFilter(state.filter === 'roster' ? null : 'roster'); render(); });
  $('export-csv').addEventListener('click', exportCSV);
  $('export-json').addEventListener('click', exportJSON);
  $('print').addEventListener('click', () => window.print());
}

function setFilter(f) {
  state.filter = f;
  for (const [id, key] of [['canvas-only', 'canvas'], ['roster-only', 'roster']]) {
    $(id).classList.toggle('on', f === key);
    $(id).setAttribute('aria-pressed', String(f === key));
  }
}

function setSort(s) {
  state.sort = s;
  $('sort-score').classList.toggle('on', s === 'score');
  $('sort-name').classList.toggle('on', s === 'name');
  render();
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileBase() {
  return `${courseSlug(state.active)}_${state.term || 'term'}`;
}

function exportCSV() {
  const { c, rows } = compute();
  download(`grades_${fileBase()}.csv`, gradesCSV(rows, c.settings), 'text/csv');
  message(`Saved grades_${fileBase()}.csv (name order). Keep it in a private folder.`, 'ok');
}

function exportJSON() {
  const { c, rows, summary } = compute();
  const d = decisionJSON({
    course: state.active, term: state.term, fileName: state.fileName, sha256: state.sha256,
    settings: c.settings, summary, rows,
  });
  download(`decision_${fileBase()}.json`, JSON.stringify(d, null, 2) + '\n', 'application/json');
  message(`Saved decision_${fileBase()}.json.`, 'ok');
}

bind();
