import assert from 'node:assert/strict';
import { test } from 'node:test';
import { partRows } from '../src/renderer/check-texts.js';
import { countSharedFolder, summarizeSharedFolder } from '../src/renderer/shared-folder-texts.js';

const problem = (code) => ({ filename: 'a.jpg', folder: null, personId: 'familie', taken: null, reason: { code, extension: '.txt' } });
const folder = (codes, extra = {}) => ({ name: '/photo/Kerst', total: 5, album: 'Kerst', albumExists: true, problems: codes.map(problem), ...extra });
const report = (folders, toUpload = 0) => ({ folder: '/photo', applied: false, uploaded: 0, addedToAlbums: 0, toUpload, folders });
const summary = (...args) => summarizeSharedFolder(report(...args), { cancelled: false });

test('only says that everything is in Immich when that is so', () => {
  assert.deepEqual(summary([folder([])]), { title: 'Alles uit /photo staat in Immich.', text: '', complete: true });
  assert.match(summary([]).title, /geen bestanden/);
  assert.match(summary([folder(['unsupported'])]).title, /behalve bestanden die Immich niet ondersteunt/);
  assert.match(summary([folder(['not-in-album'])]).title, /nog niet alles staat in een album/);
  for (const incomplete of [folder(['trashed']), { name: '/photo/x', error: { code: 'folder-no-access' } }]) {
    assert.match(summary([folder([]), incomplete]).title, /^Nog niet alles/);
  }
  assert.ok([summary([]), summary([folder(['unsupported'])]), summary([folder(['trashed'])])].every(({ complete }) => !complete));
});

test('counts every file once', () => {
  const codes = ['not-copied', 'same-name', 'trashed', 'unsupported'];
  const counts = countSharedFolder(report([
    folder(codes), folder(['album-missing'], { album: 'Pasen', albumExists: false }), folder(['not-copied'], { album: 'Pasen', albumExists: false }),
    folder(['unsupported'], { album: 'Scans', albumExists: false }),
  ], 3));
  assert.deepEqual(counts, {
    total: 20, inImmich: 14, toUpload: 3, notInAlbum: 1, unsupported: 2, otherProblems: 1, newAlbums: 1, unreadable: 0,
  });
});

test('the saved report has a row for every file and every unread folder', () => {
  const parts = [folder(['not-copied', 'same-name', 'not-in-album', 'album-missing', 'unsupported']),
    { name: '/photo/x', error: { code: 'folder-no-access', details: { folder: '/photo/x' } } }];
  const [, ...rows] = partRows(parts.map((part) => ({ kind: 'folder', ...part })), () => ({ name: 'Familie' }));
  assert.equal(rows.length, 6);
  assert.ok(rows.every((row) => row.at(-1).length > 10 && !row.at(-1).includes('tabblad')));
});
