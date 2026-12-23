// Grades CSV and decision JSON, plus SHA-256. Pure functions except sha256Hex,
// which uses SubtleCrypto when available (secure contexts) and a JS fallback otherwise.

import { toCSV } from './csv.js';
import { LETTERS, CUT_LETTERS } from './grading.js';

export const DECISION_KIND = 'grade-web/decision';

/** SHA-256 of a string (UTF-8) or ArrayBuffer/Uint8Array, as lowercase hex. */
export async function sha256Hex(input) {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : new Uint8Array(input);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const buf = await subtle.digest('SHA-256', bytes);
    return hex(new Uint8Array(buf));
  }
  return hex(sha256js(bytes));
}

function hex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Plain JS SHA-256 (used only where SubtleCrypto is unavailable, e.g. plain http). */
export function sha256js(msg) {
  const len = msg.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(len / 0x20000000));
  dv.setUint32(total - 4, (len * 8) >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + 4 * i);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  H.forEach((v, i) => odv.setUint32(4 * i, v));
  return out;
}

/** "CECS 451" -> "cecs451" for file names. */
export function courseSlug(course) {
  return String(course).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const fmt2 = (x) => (x === null || x === undefined ? '' : x.toFixed(2));

/**
 * Grades CSV for Faculty Center entry, in name order.
 * Columns: SIS ID (leading zeros stripped), name, section, base, curve, curved,
 * letter, computed letter, excluded, override, reason, and the letter Canvas's default scheme
 * (A 90 / B 80 / C 70 / D 60) gives the base score before the curve, and the Faculty Center roster
 * grade when a roster is loaded.
 */
export function gradesCSV(rows, settings) {
  const sorted = [...rows].sort((a, b) => a.student.name.localeCompare(b.student.name, 'en'));
  const out = [[
    'SIS User ID', 'Student', 'Section', settings.base, 'Curve', 'Curved', 'Letter',
    'Computed Letter', 'Excluded', 'Override', 'Reason', 'Canvas Default Letter', 'Roster Grade',
  ]];
  for (const r of sorted) {
    out.push([
      r.student.sisId,
      r.student.name,
      r.student.section,
      fmt2(r.base),
      fmt2(settings.curve),
      fmt2(r.curved),
      r.letter ?? '',
      r.computed ?? '',
      r.excluded ? 'yes' : '',
      r.overridden ? 'yes' : '',
      [r.excluded ? r.excludeReason : '', r.overridden ? r.overrideReason : ''].filter(Boolean).join('; '),
      r.canvasLetter ?? '',
      r.roster?.grade ?? '',
    ]);
  }
  return toCSV(out);
}

/** Decision record (no names; SIS IDs only for overrides/exclusions). */
export function decisionJSON({ course, term, fileName, sha256, settings, summary, rows, generatedAt = new Date() }) {
  return {
    kind: DECISION_KIND,
    version: 1,
    generatedAt: generatedAt.toISOString(),
    course,
    term,
    source: { fileName, sha256 },
    baseColumn: settings.base,
    curve: settings.curve,
    curveMethod: 'flat addition, not capped at 100',
    cutoffs: Object.fromEntries(CUT_LETTERS.map((L) => [L, settings.cutoffs[L]])),
    rawCutoffs: Object.fromEntries(CUT_LETTERS.map((L) => [L, Math.round((settings.cutoffs[L] - settings.curve) * 1e6) / 1e6])),
    comparison: 'curved >= cutoff, no rounding',
    borderline: settings.borderline,
    distribution: Object.fromEntries(LETTERS.map((L) => [L, { count: summary.counts[L], percent: round2(summary.percents[L]) }])),
    counted: summary.n,
    classGPA: summary.gpa === null ? null : round4(summary.gpa),
    mean: summary.mean === null ? null : round4(summary.mean),
    median: summary.median === null ? null : round4(summary.median),
    excluded: rows.filter((r) => r.excluded).map((r) => ({ sisId: r.student.sisId, reason: r.excludeReason })),
    overrides: rows.filter((r) => r.overridden).map((r) => ({
      sisId: r.student.sisId, letter: r.letter, computedLetter: r.computed, reason: r.overrideReason,
    })),
  };
}

const round2 = (x) => Math.round(x * 100) / 100;
const round4 = (x) => Math.round(x * 1e4) / 1e4;

/** Validate a decision JSON object and return the parts needed to restore it. */
export function readDecision(obj) {
  if (!obj || obj.kind !== DECISION_KIND) throw new Error('Not a decision file from this page.');
  const cutoffs = {};
  for (const L of CUT_LETTERS) {
    const v = Number(obj.cutoffs?.[L]);
    if (!Number.isFinite(v)) throw new Error(`Decision file has no valid cutoff for ${L}.`);
    cutoffs[L] = v;
  }
  const curve = Number(obj.curve);
  if (!Number.isFinite(curve)) throw new Error('Decision file has no valid curve.');
  return {
    course: obj.course,
    term: obj.term,
    sha256: obj.source?.sha256 ?? null,
    fileName: obj.source?.fileName ?? null,
    settings: {
      base: obj.baseColumn,
      curve,
      cutoffs,
      borderline: Number.isFinite(Number(obj.borderline)) ? Number(obj.borderline) : undefined,
    },
    excluded: new Map((obj.excluded ?? []).map((e) => [String(e.sisId), e.reason ?? ''])),
    overrides: new Map((obj.overrides ?? []).filter((o) => LETTERS.includes(o.letter))
      .map((o) => [String(o.sisId), { letter: o.letter, reason: o.reason ?? '' }])),
  };
}
