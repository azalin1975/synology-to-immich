import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { HttpClient } from '../src/core/http-client.js';
import { Immich } from '../src/core/immich.js';
import { PhotoUploader } from '../src/core/photo-uploader.js';
import { SpaceUploader } from '../src/core/space-uploader.js';
import { Synology } from '../src/core/synology.js';
import { startServers } from './fake-servers.js';
import { asset } from './test-data.js';

const TAKEN = 1719835200; // 2024-07-01 12:00:00, like the photos in Immich
const LATER = 1751371200; // a year later

let servers;
let assets; // photos in Immich
let http;
let synology;

const file = (path, content, mtime = TAKEN) => ({ path: `/home/Moments/${path}`, content, mtime });

beforeEach(async () => {
  assets = [
    asset('a1', 'u-alex', 'A1.jpg', 'aaaa'),
    asset('a2', 'u-alex', 'copied.jpg', 'copied later'),
  ];
  servers = await startServers({
    logins: { alex: { id: 1, password: 'pw' } },
    immichUsers: { 'key-alex': 'u-alex' },
    assets,
    albums: [],
  });
  servers.synology.files = {
    1: [
      file('a1.jpg', 'aaaa'),
      file('Mobile/Phone, "old"/2024-07/IMG 1.JPG', 'one'),
      file('Mobile/Phone, "old"/2024-07/film.mp4', 'film'),
      file('copied.jpg', 'copied later', LATER),
      file('Thumbs.db', 'not a photo'),
      file('Old copy/SYNOPHOTO_THUMB_XL.jpg', 'loose thumbnail'),
      file('@eaDir/a1.jpg/SYNOPHOTO_THUMB_M.jpg', 'thumbnail'),
      { path: '/home/Drive/other.jpg', content: 'other', mtime: TAKEN },
    ],
  };
  http = new HttpClient({ retryDelay: 1 });
  synology = new Synology({ http, url: servers.url, username: 'alex' });
  await synology.login('pw');
});

afterEach(() => {
  http.close();
  servers.close();
});

function uploader({ onProgress = () => {}, ...options }) {
  return new SpaceUploader({
    synology,
    account: { name: 'Alex', immich: new Immich({ http, url: servers.url, apiKey: 'key-alex' }) },
    folder: '/home/Moments',
    photoUploader: new PhotoUploader({ synology, onProgress }),
    onProgress,
    ...options,
  });
}

const newNames = () => assets.filter(({ id }) => id.startsWith('new-')).map(({ originalFileName }) => originalFileName).sort();

test('a dry run counts the photos in all subfolders, without downloading or changing anything', async () => {
  const events = [];
  const result = await uploader({ apply: false, onProgress: (event) => events.push(event) }).run();
  assert.deepEqual([result.total, result.present, result.remaining, result.ignored], [4, 1, 3, 1]);
  assert.equal(servers.synology.downloads, 0);
  assert.deepEqual(servers.immich.writes, []);
  assert.equal(events.findLast(({ step }) => step === 'reading').found, 5);
});

test('uploads what is missing, and running again adds nothing', async () => {
  const first = await uploader({ apply: true }).run();
  assert.deepEqual(newNames(), ['IMG 1.JPG', 'film.mp4']);
  assert.deepEqual([first.uploaded, first.present, first.remaining, first.failed], [2, 2, 0, []]);
  assert.equal(assets.at(-1).localDateTime, '2024-07-01T12:00:00.000Z');

  const second = await uploader({ apply: true }).run();
  assert.deepEqual([second.uploaded, second.present, newNames().length], [0, 4, 2]);
});

test('reads folders with more files than fit in one answer', async () => {
  servers.synology.files[1] = Array.from({ length: 1001 }, (_, i) => file(`${i}.jpg`, `photo ${i}`));
  const result = await uploader({ apply: false }).run();
  assert.equal(result.total, 1001);
});

test('says that a folder does not exist', async () => {
  await assert.rejects(uploader({ apply: false, folder: '/home/moments' }).run(), {
    code: 'folder-not-found', details: { folder: '/home/moments' },
  });
});

test('stops when the Synology session expires, instead of reporting every file as missing', async () => {
  const onProgress = ({ step, done }) => step === 'uploading' && done === 1 && servers.synology.sessions.clear();
  await assert.rejects(uploader({ apply: true, onProgress }).run(), { code: 'synology-session' });
});
