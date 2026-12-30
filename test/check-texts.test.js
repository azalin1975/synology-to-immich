import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportRows, summarizeCheck } from '../src/renderer/check-texts.js';

const problem = (code, extra = {}) => ({
  filename: 'a.jpg', folder: null, personId: 'inge', taken: 1719835200, reason: { code }, ...extra,
});
const complete = { name: null, total: 5, problems: [] };
const personOf = () => ({ name: 'Inge' });

test('only says that everything is in Immich when everything could be checked', () => {
  const report = { albums: [], space: complete, moments: null };
  assert.deepEqual(summarizeCheck(report, 'Alex'), { title: 'Alles van Alex staat in Immich.', text: '', complete: true });

  const moments = { name: '/home/Moments', error: { code: 'folder-not-found', details: { folder: '/home/Moments' } } };
  const partial = summarizeCheck({ ...report, moments }, 'Alex');
  assert.equal(partial.complete, false);
  assert.equal(partial.text, 'Niet gecontroleerd: Moments.');
});

test('counts what is not in order', () => {
  const albums = [{ name: 'Kerst', total: 2, exists: false, problems: [problem('album-missing')] }, { name: 'Leeg', total: 0, exists: false, problems: [] }];
  const { text } = summarizeCheck({ albums, space: { ...complete, problems: [problem('not-copied')] }, moments: null }, 'Alex');
  assert.equal(text, 'Niet in orde: 1 van 2 albums; Persoonlijke ruimte: 1 foto.');
});

test('the saved report has a reason for every photo', () => {
  const codes = ['not-copied', 'same-name', 'trashed', 'owner-unknown', 'not-downloadable', 'other-account', 'other-owner', 'live-video', 'unsupported', 'not-in-album', 'album-missing'];
  const problems = codes.map((code) => problem(code, { folder: '/Mobile' }));
  const [, ...rows] = reportRows({ albums: [], space: { ...complete, problems }, moments: null }, personOf);
  assert.equal(rows.length, codes.length);
  assert.deepEqual(rows[0], ['Persoonlijke ruimte', '', 'a.jpg', '/Mobile', 'Inge', '2024-07-01 12:00:00',
    'Niet gevonden in Immich. Upload wat ontbreekt op het tabblad Persoonlijke ruimte.']);
  assert.ok(rows.every((row) => row.at(-1).length > 10));
});
