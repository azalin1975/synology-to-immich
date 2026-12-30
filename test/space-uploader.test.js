import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { HttpClient } from '../src/core/http-client.js';
import { Immich } from '../src/core/immich.js';
import { PhotoUploader } from '../src/core/photo-uploader.js';
import { SpaceUploader } from '../src/core/space-uploader.js';
import { Synology } from '../src/core/synology.js';
import { startServers } from './fake-servers.js';
import { asset, photo } from './test-data.js';

const LATER = 1751371200; // 2025-07-01, a year after the other photos

let servers;
let assets; // photos in Immich
let http;
let synology;

beforeEach(async () => {
  assets = [
    asset('a1', 'u-alex', 'A1.jpg', 'aaaa'),
    asset('a2', 'u-alex', 'other name.jpg', 'same content'),
    asset('a3', 'u-alex', 'trash.jpg', 'trash', { isTrashed: true }),
    asset('a4', 'u-alex', 'DSC_0001.jpg', 'size'),
    asset('i1', 'u-inge', 'partner.jpg', 'pppp'),
  ];
  servers = await startServers({
    logins: { alex: { id: 1, password: 'pw' } },
    immichUsers: { 'key-alex': 'u-alex' },
    assets,
    albums: [],
    space: {
      1: [
        photo(1, 'a1.JPG', 'aaaa', 1),
        photo(2, 'renamed.jpg', 'same content', 1),
        photo(3, 'trash.jpg', 'trash', 1),
        photo(4, 'DSC_0001.jpg', 'SIZE', 1, LATER), // the camera started counting again
        photo(5, 'partner.jpg', 'pppp', 1),
        { ...photo(6, 'live.heic', 'live photo', 1), type: 'live' },
        photo(7, 'from inge.jpg', 'inge', 2),
      ],
      2: [photo(8, 'private.jpg', 'private', 2)],
    },
  });
  http = new HttpClient({ retryDelay: 1 });
  synology = new Synology({ http, url: servers.url, username: 'alex' });
  await synology.login('pw');
});

afterEach(() => {
  http.close();
  servers.close();
});

function uploader(options) {
  const { signal, onProgress = () => {} } = options;
  return new SpaceUploader({
    synology,
    account: { name: 'Alex', immich: new Immich({ http, url: servers.url, apiKey: 'key-alex' }) },
    photoUploader: new PhotoUploader({ synology, signal, onProgress }),
    ...options,
  });
}

const newAssets = () => assets.filter(({ id }) => id.startsWith('new-'));

test('a dry run counts what is missing, without downloading or changing anything', async () => {
  const result = await uploader({ apply: false }).run();
  assert.deepEqual([result.total, result.present, result.remaining, result.uploaded], [7, 1, 5, 0]);
  assert.equal(result.remainingBytes, 'same content'.length + 'trash'.length + 'SIZE'.length + 'pppp'.length + 'live photo'.length);
  assert.equal(servers.synology.downloads, 0);
  assert.deepEqual(servers.immich.writes, []);
});

test('uploads what is missing to the account of this person only', async () => {
  const result = await uploader({ apply: true }).run();
  assert.deepEqual(newAssets().map(({ ownerId, originalFileName }) => [ownerId, originalFileName]), [
    ['u-alex', 'DSC_0001.jpg'], ['u-alex', 'partner.jpg'], ['u-alex', 'live.heic'],
  ]);
  assert.deepEqual([result.present, result.uploaded, result.uploadedLive, result.remaining, result.remainingBytes], [2, 3, 1, 0, 0]);
  assert.deepEqual(result.failed.map(({ filename, reason }) => [filename, reason.code]), [
    ['from inge.jpg', 'other-owner'], ['trash.jpg', 'trashed'],
  ]);
});

test('leaves out thumbnails that Synology made, and counts them', async () => {
  const names = ['SYNOFILE_THUMB_M.png', 'SYNOPHOTO_THUMB_XL.jpg', 'SYNOPHOTO_FILM_M.mp4', 'synofil_1.jpg'];
  servers.synology.space[1] = [
    ...names.map((name, index) => photo(20 + index, name, name, 1)),
    photo(30, 'Synology NAS.jpg', 'a real photo', 1),
  ];
  const result = await uploader({ apply: true }).run();
  assert.deepEqual([result.total, result.ignored, result.uploaded, result.failed.length], [1, 4, 1, 0]);
  assert.deepEqual(newAssets().map(({ originalFileName }) => originalFileName), ['Synology NAS.jpg']);
});

test('running again uploads nothing new', async () => {
  await uploader({ apply: true }).run();
  const result = await uploader({ apply: true }).run();
  assert.deepEqual([result.uploaded, result.present, newAssets().length], [0, 5, 3]);
});

test('can be tried with a few photos first', async () => {
  servers.synology.space[1] = [10, 11, 12].map((id) => photo(id, `${id}.jpg`, `photo ${id}`, 1));
  const result = await uploader({ apply: true, limit: 2 }).run();
  assert.deepEqual([result.uploaded, result.remaining, newAssets().length], [2, 1, 2]);
});

test('reports a file that cannot be uploaded and continues with the others', async () => {
  servers.synology.space[1] = [
    { ...photo(10, 'gone.jpg', 'gone', 1), content: null },
    photo(11, 'notes.txt', 'text', 1),
    photo(12, 'good.jpg', 'good', 1),
  ];
  const events = [];
  const result = await uploader({ apply: true, onProgress: (event) => events.push(event) }).run();
  assert.equal(result.uploaded, 1);
  assert.deepEqual(result.failed.map(({ reason }) => reason.code), ['not-downloadable', 'refused']);
  assert.deepEqual(events.at(-2), {
    type: 'progress', step: 'uploading', done: 2, total: 3, file: { name: 'good.jpg', done: 4, size: 4 }, failed: 2,
  });
  assert.deepEqual(events.at(-1), { type: 'progress', step: 'uploading', done: 3, total: 3, file: undefined, failed: 2 });
});

test('stops when the Synology session expires, instead of reporting every photo as missing', async () => {
  const onProgress = ({ step, done }) => step === 'uploading' && done === 2 && servers.synology.sessions.clear();
  const run = uploader({ apply: true, onProgress });
  await assert.rejects(run.run(), { code: 'synology-session' });
  assert.ok(run.result.failed.every(({ reason }) => reason.code !== 'not-downloadable'));
});
