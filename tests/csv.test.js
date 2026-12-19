import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, toCSV } from '../src/csv.js';

test('quoted names with commas and escaped quotes', () => {
  const rows = parseCSV('Student,ID\n"Oakhaven, Jr., Perrin",1\n"O\'Larkspur, Mae ""Mo""",2\n');
  assert.deepEqual(rows, [['Student', 'ID'], ['Oakhaven, Jr., Perrin', '1'], ['O\'Larkspur, Mae "Mo"', '2']]);
});

test('BOM is stripped', () => {
  const rows = parseCSV('\ufeffStudent,ID\r\nA,1\r\n');
  assert.equal(rows[0][0], 'Student');
  assert.equal(rows.length, 2);
});

test('CRLF, newline inside quotes, empty trailing fields', () => {
  const rows = parseCSV('a,b,c\r\n"x\ny",,\r\n');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x\ny', '', '']]);
});

test('no trailing newline', () => {
  assert.deepEqual(parseCSV('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
});

test('toCSV round trip', () => {
  const rows = [['Name', 'Note'], ['Oakhaven, Jr., Perrin', 'said "hi"'], ['plain', '']];
  assert.deepEqual(parseCSV(toCSV(rows)), rows);
});
