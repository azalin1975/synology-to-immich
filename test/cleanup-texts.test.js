import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countPerName, summarizeCleanup } from '../src/renderer/cleanup-texts.js';

test('counts the files per name, most common first', () => {
  const found = ['b.jpg', 'c.jpg', 'a.jpg', 'c.jpg'].map((filename) => ({ filename }));
  assert.deepEqual(countPerName(found), [
    { filename: 'c.jpg', count: 2 }, { filename: 'a.jpg', count: 1 }, { filename: 'b.jpg', count: 1 },
  ]);
});

test('tells what was moved when a cleanup was stopped', () => {
  assert.deepEqual(summarizeCleanup({ cancelled: true, trashed: 0 }), { title: 'Opruimen gestopt.', text: 'Er is niets verplaatst.' });
  assert.match(summarizeCleanup({ cancelled: false, trashed: 1200 }).text, /^1\.200 bestanden naar de prullenbak/);
});
