// Generates the synthetic Canvas exports in this folder and src/demo-data.js.
// Every name, ID and score here is invented (seeded random); no real student data.
// Run: node tests/fixtures/generate.js

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { toCSV } from '../../src/csv.js';

const here = dirname(fileURLToPath(import.meta.url));

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ['Ada', 'Bram', 'Cleo', 'Dorian', 'Elio', 'Fenna', 'Galen', 'Hester', 'Ione', 'Jory', 'Kesra', 'Lumen',
  'Maren', 'Nilo', 'Oriel', 'Perrin', 'Quill', 'Rowan', 'Sable', 'Tamsin', 'Ulric', 'Vela', 'Wren', 'Xanthe', 'Yarrow', 'Zephyr'];
const LAST = ['Applewood', 'Brightwater', 'Cobblestone', 'Dewberry', 'Emberly', 'Fernwhistle', 'Glimmerton', 'Hollowell',
  'Inkwater', 'Juniperson', 'Kettleby', 'Larkspur', 'Mossbank', 'Nettlefield', 'Oakhaven', 'Pebbleworth', 'Quillfeather',
  'Rookwood', 'Starling', 'Thistledown', 'Underhill', 'Vintersky', 'Willowmere', 'Yewbrook', 'Zinnfeld'];

const LETTER = (x) => (x >= 90 ? 'A' : x >= 80 ? 'B' : x >= 70 ? 'C' : x >= 60 ? 'D' : 'F');
const f2 = (x) => (x === null ? '' : x.toFixed(2));

function makeCourse(cfg) {
  const r = rng(cfg.seed);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const items = cfg.groups.flatMap((g) => g.items.map((it) => ({ ...it, group: g.name })));
  const header = ['Student', 'ID', 'SIS User ID', 'SIS Login ID', 'Section',
    ...items.map((it) => `${it.title} (${it.id})`)];
  for (const g of cfg.groups) for (const k of ['Current', 'Unposted Current', 'Final', 'Unposted Final']) header.push(`${g.name} ${k} Score`);
  header.push('Current Score', 'Unposted Current Score', 'Final Score', 'Unposted Final Score',
    'Current Grade', 'Unposted Current Grade', 'Final Grade', 'Unposted Final Grade',
    'Override Score', 'Override Grade', 'Override Status');
  const nGroupCols = cfg.groups.length * 4;
  const rows = [header];
  rows.push(['', '', '', '', '', ...items.map((it) => it.posting ?? ''), ...Array(nGroupCols + 11).fill('')]);
  rows.push(['    Points Possible', '', '', '', '', ...items.map((it) => it.possible.toFixed(2)),
    ...Array(nGroupCols + 8).fill('(read only)'), '', '(read only)', '']);

  const usedNames = new Set();
  const students = [];
  for (const sec of cfg.sections) {
    for (let i = 0; i < sec.count; i++) {
      let name;
      do {
        name = `${LAST[Math.floor(r() * LAST.length)]}, ${FIRST[Math.floor(r() * FIRST.length)]}`;
      } while (usedNames.has(name));
      usedNames.add(name);
      const sis = '0' + String(10000000 + Math.floor(r() * 89999999));
      students.push({ name, canvasId: String(400000 + Math.floor(r() * 99999)), sis, section: sec.section });
    }
  }
  for (const [i, name] of Object.entries(cfg.renames ?? {})) students[i].name = name;
  students.push({ name: 'Student, Test', canvasId: '499999', sis: '', section: cfg.testSection, test: true });

  students.forEach((s, idx) => {
    const ability = s.test ? 0.5 : Math.max(0.42, Math.min(0.995, (cfg.mean + cfg.sd * gauss()) / 100));
    const earned = items.map((it, k) => {
      if (s.test) return k % 2 ? null : it.possible * 0.5;
      if ((cfg.blanks ?? []).some(([si, title]) => si === idx && title === it.title)) return null;
      const frac = Math.max(0, Math.min(1, ability + 0.07 * gauss()));
      return Math.round(it.possible * frac * 4) / 4;
    });
    const groupVals = cfg.groups.map((g) => {
      let pAll = 0, eAll = 0, pGraded = 0, eGraded = 0, ePosted = 0, pPostedGraded = 0, ePostedGraded = 0;
      items.forEach((it, k) => {
        if (it.group !== g.name) return;
        const e = earned[k];
        pAll += it.possible;
        eAll += e ?? 0;
        if (e !== null) { pGraded += it.possible; eGraded += e; }
        if (!it.unposted) {
          ePosted += e ?? 0;
          if (e !== null) { pPostedGraded += it.possible; ePostedGraded += e; }
        }
      });
      return {
        Current: pPostedGraded ? (100 * ePostedGraded) / pPostedGraded : null,
        'Unposted Current': pGraded ? (100 * eGraded) / pGraded : null,
        Final: (100 * ePosted) / pAll,
        'Unposted Final': (100 * eAll) / pAll,
      };
    });
    const total = (kind) => {
      let w = 0, t = 0;
      cfg.groups.forEach((g, gi) => {
        const v = groupVals[gi][kind];
        if (v === null) return;
        w += g.weight;
        t += g.weight * v;
      });
      return w ? t / w : null;
    };
    const tot = ['Current', 'Unposted Current', 'Final', 'Unposted Final'].map(total);
    const ov = cfg.overrides?.[idx] ?? ['', '', ''];
    rows.push([
      s.name, s.canvasId, s.sis, s.sis, s.section,
      ...earned.map(f2),
      ...groupVals.flatMap((v) => ['Current', 'Unposted Current', 'Final', 'Unposted Final'].map((k) => f2(v[k]))),
      ...tot.map(f2),
      ...tot.map((x) => (x === null ? '' : LETTER(x))),
      ...ov,
    ]);
  });
  return (cfg.bom ? '\ufeff' : '') + toCSV(rows).replace(/\r\n/g, '\n');
}

const project = (ids, posting) => [
  { title: 'Phase 1', id: ids[0], possible: 40, posting },
  { title: 'Phase 2', id: ids[1], possible: 30, posting },
  { title: 'Phase 3', id: ids[2], possible: 30, posting: 'Manual Posting', unposted: true },
  { title: 'Peer Review', id: ids[3], possible: 50, posting: 'Manual Posting', unposted: true },
];

export const fixture451 = makeCourse({
  seed: 451,
  mean: 84,
  sd: 10,
  sections: [{ section: 'CECS 451 Sec02 90001 Artificial Intelligence', count: 40 }],
  testSection: 'CECS 451 Sec02 90001 Artificial Intelligence',
  renames: { 3: 'Oakhaven, Jr., Perrin', 7: "O'Larkspur, Mae \"Mo\"" },
  blanks: [[5, 'Exam 1'], [12, 'Exam 3'], [21, 'Exam 1'], [30, 'Exam 3']],
  overrides: { 9: ['88.00', 'B', ''] },
  groups: [
    { name: 'Assignments', weight: 30, items: [
      { title: 'Assignment 1: Word Vectors', id: '7000101', possible: 30, posting: 'Manual Posting' },
      { title: 'Assignment 2: Graph Search', id: '7000102', possible: 40, posting: 'Manual Posting' },
      { title: 'Assignment 3: Optimization', id: '7000103', possible: 40, posting: 'Manual Posting' },
      { title: 'Assignment 4: Sampling', id: '7000104', possible: 45, posting: 'Manual Posting' },
      { title: 'Assignment 5: Trees', id: '7000105', possible: 40, posting: 'Manual Posting' },
    ] },
    { name: 'Midterms', weight: 40, items: [
      { title: 'Exam 1', id: '7000106', possible: 100, posting: 'Manual Posting' },
      { title: 'Exam 2', id: '7000107', possible: 100, posting: 'Manual Posting' },
      { title: 'Exam 3', id: '7000108', possible: 90, posting: 'Manual Posting' },
    ] },
    { name: 'Final Project', weight: 30, items: project(['7000109', '7000110', '7000111', '7000112'], 'Manual Posting') },
  ],
});

export const fixture458 = makeCourse({
  seed: 458,
  mean: 85,
  sd: 9,
  bom: true,
  sections: [
    { section: 'CECS 458 Sec01 90002 Deep Learning', count: 18 },
    { section: 'CECS 558 Sec01 90003 Deep Learning', count: 9 },
  ],
  testSection: 'CECS 458 Sec01 90002 Deep Learning and CECS 558 Sec01 90003 Deep Learning',
  blanks: [[20, 'Exam 2']],
  overrides: { 4: ['', 'A', ''] },
  groups: [
    { name: 'Assignments', weight: 30, items: [
      { title: 'Assignment 1: Regression Networks', id: '7000201', possible: 50, posting: 'Manual Posting' },
      { title: 'Assignment 2: Tuning', id: '7000202', possible: 45 },
      { title: 'Assignment 3: Image Classes', id: '7000203', possible: 45 },
      { title: 'Assignment 4: Embeddings', id: '7000204', possible: 70, posting: 'Manual Posting' },
    ] },
    { name: 'Midterm Exams', weight: 40, items: [
      { title: 'Exam 1', id: '7000205', possible: 90 },
      { title: 'Exam 2', id: '7000206', possible: 95 },
      { title: 'Exam 3', id: '7000207', possible: 85 },
    ] },
    { name: 'Term Project', weight: 30, items: project(['7000208', '7000209', '7000210', '7000211'], 'Manual Posting') },
  ],
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(here, 'synthetic_451.csv'), fixture451);
  writeFileSync(join(here, 'synthetic_458_558.csv'), fixture458);
  const demo = '// Generated by tests/fixtures/generate.js. Synthetic students only (invented names, IDs, scores).\n' +
    `export const DEMO = ${JSON.stringify({
      'synthetic_451.csv': fixture451,
      'synthetic_458_558.csv': fixture458,
    }, null, 2)};\n`;
  writeFileSync(join(here, '../../src/demo-data.js'), demo);
  console.log('wrote fixtures and src/demo-data.js');
}
