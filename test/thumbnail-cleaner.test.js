import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { HttpClient } from '../src/core/http-client.js';
import { Immich } from '../src/core/immich.js';
import { ThumbnailCleaner } from '../src/core/thumbnail-cleaner.js';
import { startServers } from './fake-servers.js';
import { asset } from './test-data.js';

let servers;
let assets; // photos in Immich
let http;

beforeEach(async () => {
  assets = [
    asset('t1', 'u-alex', 'SYNOFILE_THUMB_M.jpg', 'small'),
    asset('t2', 'u-alex', 'synofil_1.jpg', 'smaller'),
    asset('photo', 'u-alex', 'Synology NAS.jpg', 'a real photo'),
    asset('other', 'u-alex', 'my SYNOFILE_THUMB_M.jpg', 'another name'),
    asset('trashed', 'u-alex', 'SYNOFILE_THUMB_S.jpg', 'trash', { isTrashed: true }),
    asset('external', 'u-alex', 'SYNOPHOTO_THUMB_XL.jpg', 'external', { libraryId: 'library' }),
    asset('partner', 'u-inge', 'SYNOFILE_THUMB_M.jpg', 'of inge'),
  ];
  servers = await startServers({
    logins: {}, albums: [], immichUsers: { 'key-alex': 'u-alex', 'key-inge': 'u-inge' }, assets,
  });
  http = new HttpClient({ retryDelay: 1 });
});

afterEach(() => {
  http.close();
  servers.close();
});

const cleaner = (options) => new ThumbnailCleaner({
  immich: new Immich({ http, url: servers.url, apiKey: 'key-alex' }), ...options,
});
const trashedIds = () => assets.filter(({ isTrashed }) => isTrashed).map(({ id }) => id);

async function trash(ids, options) {
  let trashed = 0;
  await cleaner(options).trash(ids, (count) => {
    trashed = count;
  });
  return trashed;
}

test('finds only thumbnails of this person, without changing anything', async () => {
  const { files, external } = await cleaner().find();
  assert.deepEqual(files, [
    { id: 't1', filename: 'SYNOFILE_THUMB_M.jpg', taken: '2024-07-01T12:00:00.000Z', size: 5 },
    { id: 't2', filename: 'synofil_1.jpg', taken: '2024-07-01T12:00:00.000Z', size: 7 },
  ]);
  assert.equal(external, 1);
  assert.deepEqual(servers.immich.writes, []);
});

test('moves only what was shown to the trash', async () => {
  assert.equal(await trash(['t1']), 1);
  assert.deepEqual(trashedIds(), ['t1', 'trashed']);
});

test('never moves real photos, photos of others or external files, whatever is asked', async () => {
  assert.equal(await trash(assets.map(({ id }) => id)), 2);
  assert.deepEqual(trashedIds(), ['t1', 't2', 'trashed']);
});

test('handles large numbers in parts', async () => {
  const many = Array.from({ length: 1100 }, (_, index) => asset(`m${index}`, 'u-alex', 'SYNOFILE_THUMB_XL.jpg', `m${index}`));
  assets.push(...many);
  const events = [];
  assert.equal(await trash(many.map(({ id }) => id), { onProgress: (event) => events.push(event) }), 1100);
  assert.deepEqual(events.filter(({ step }) => step === 'trashing').map(({ done, total }) => [done, total]),
    [[500, 1100], [1000, 1100], [1100, 1100]]);
  assert.deepEqual((await cleaner().find()).files.map(({ id }) => id), ['t1', 't2']);
});

test('removes nothing when Immich has no trash', async () => {
  servers.immich.hasTrash = false;
  await assert.rejects(trash(['t1']), { code: 'trash-disabled' });
  assert.deepEqual(servers.immich.writes, []);
});

test('explains that the API key may not remove photos', async () => {
  servers.immich.forbidden = 'DELETE';
  await assert.rejects(trash(['t1']), { code: 'no-delete-permission' });
  assert.deepEqual(trashedIds(), ['trashed']);
});
