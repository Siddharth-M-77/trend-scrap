import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dedupeAndSort,
  deriveColor,
  deriveSize,
  extractRecordsFromPayload,
  filterRecordsForInterval,
  getIssueCode,
  normalizeRow,
  parseDomRowText,
} from '../src/normalizer.js';
import { ALL_INTERVALS } from '../src/config.js';

test('deriveSize follows WinGo 0-4 small / 5-9 big rule', () => {
  assert.equal(deriveSize(0), 'small');
  assert.equal(deriveSize(4), 'small');
  assert.equal(deriveSize(5), 'big');
  assert.equal(deriveSize(9), 'big');
});

test('deriveColor maps WinGo digits correctly', () => {
  assert.equal(deriveColor(0), 'red,violet');
  assert.equal(deriveColor(5), 'green,violet');
  assert.equal(deriveColor(1), 'green');
  assert.equal(deriveColor(2), 'red');
  assert.equal(deriveColor(7), 'green');
  assert.equal(deriveColor(8), 'red');
});

test('extractRecordsFromPayload finds nested list items and sorts newest-first with BigInt precision', () => {
  const payload = {
    code: 0,
    data: {
      list: [
        { issueNumber: '20261228100010101', number: '0', color: 'red,violet', premium: '410' },
        { issueNumber: '20261228100010103', number: 7, color: 'green', premium: '417' },
        { issueNumber: '20261228100010102', number: '5', color: 'green,violet' },
      ],
    },
  };

  const results = extractRecordsFromPayload(payload, '1min', 'https://example.test/api');
  assert.equal(results.length, 3);
  assert.deepEqual(
    results.map((r) => r.issue),
    ['20261228100010103', '20261228100010102', '20261228100010101']
  );
  assert.equal(results[0].number, 7);
  assert.equal(results[0].size, 'big');
  assert.equal(results[2].size, 'small');
  assert.equal(results[2].color, 'red,violet');
});

test('normalizeRow rejects invalid records', () => {
  assert.equal(normalizeRow({ issueNumber: '12', number: 5 }, '30s'), null);
  assert.equal(normalizeRow({ issueNumber: '20261228100010101', number: 12 }, '30s'), null);
  assert.equal(normalizeRow(null, '30s'), null);
});

test('parseDomRowText parses rendered WinGo row text', () => {
  const row = parseDomRowText('20261228100010250  8  Big  Red', '3min');
  assert.ok(row);
  assert.equal(row.issue, '20261228100010250');
  assert.equal(row.number, 8);
  assert.equal(row.size, 'big');
  assert.equal(row.color, 'red');
  assert.equal(row.source, 'dom');
});

test('dedupeAndSort prefers API record over DOM record for identical issue', () => {
  const apiRec = normalizeRow({ issueNumber: '20261228100010300', number: 3 }, '5min', 'api:test');
  const domRec = parseDomRowText('20261228100010300 3 Small Green', '5min');
  const merged = dedupeAndSort([domRec, apiRec]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].source, 'api:test');
});

test('getIssueCode and filterRecordsForInterval prevent cross-interval contamination', () => {
  assert.equal(getIssueCode('20261228100051153'), '10005');
  assert.equal(getIssueCode('20261228100010576'), '10001');
  assert.equal(getIssueCode('20261228100020192'), '10002');
  assert.equal(getIssueCode('20261228100030115'), '10003');

  const mixed = [
    parseDomRowText('20261228100051153 7 Big', '1min'),
    parseDomRowText('20261228100010576 2 Small', '1min'),
    parseDomRowText('20261228100020192 6 Big', '1min'),
  ];
  const oneMin = ALL_INTERVALS.find((i) => i.key === '1min');
  const filtered = filterRecordsForInterval(mixed, oneMin, ALL_INTERVALS);
  assert.deepEqual(filtered.map((r) => r.issue), ['20261228100010576']);
});
