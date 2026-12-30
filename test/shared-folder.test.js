import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { HttpClient } from '../src/core/http-client.js';
import { Immich } from '../src/core/immich.js';
import { PhotoUploader } from '../src/core/photo-uploader.js';
import { albumNameOf, sharedFolder } from '../src/core/shared-folder.js';
import { SharedFolderSync } from '../src/core/shared-folder-sync.js';
import { Synology } from '../src/core/synology.js';
import { startServers } from './fake-servers.js';
import { asset } from './test-data.js';

const TAKEN = 1719835200; // 2024-07-01 12:00:00, like the photos in Immich
const LATER = 1751371200; // a year later

let servers;
let assets; // photos in Immich
let http;
let synology;
let checksums;

const file = (path, content, mtime = TAKEN) => ({ path: `/photo/${path}`, content, mtime });

beforeEach(async () => {
  assets = [
    asset('k1', 'u-familie', 'k1.jpg', 'kerst 1'),
    asset('k2', 'u-familie', 'k2.jpg', 'kerst 2'),
    asset('v1', 'u-familie', 'v1.jpg', 'vakantie 2012'),
  ];
  servers = await startServers({
    logins: { sysadmin: { id: 9, password: 'pw' } },
    immichUsers: { 'key-familie': 'u-familie' },
    assets,
    albums: [],
  });
  setFiles([
    file('Kerst/k1.jpg', 'kerst 1'),
    file('Kerst/k2.jpg', 'kerst 2', LATER), // copied later, so the date differs
    file('2012/Vakantie/v1.jpg', 'vakantie 2012'),
  ]);
  addAlbum('Kerst', ['k1', 'k2']);
  addAlbum('Vakantie', ['v1']);
  checksums = new Map();
  http = new HttpClient({ retryDelay: 1 });
  synology = new Synology({ http, url: servers.url, username: 'sysadmin' });
  await synology.login('pw');
});

afterEach(() => {
  http.close();
  servers.close();
});

function setFiles(files) {
  servers.synology.files = { 9: files };
}

function addFiles(...files) {
  servers.synology.files[9].push(...files);
}

function addAlbum(albumName, assetIds, id = `album-${albumName}`) {
  servers.immich.albums.set(id, { id, albumName, users: new Map([['u-familie', 'owner']]), assets: new Set(assetIds) });
}

function createSync(options = {}) {
  return new SharedFolderSync({
    synology,
    account: { id: 'familie', name: 'Familie', immich: new Immich({ http, url: servers.url, apiKey: 'key-familie' }) },
    folder: '/photo',
    photoUploader: new PhotoUploader({ synology, checksums, signal: options.signal, onProgress: () => {} }),
    checksums,
    apply: false,
    ...options,
  });
}

const run = (options) => createSync(options).run();
const problems = ({ folders }) => folders.flatMap(({ name, problems: list = [] }) =>
  list.map(({ filename, reason }) => [name, filename, reason.code]));
const albumAssets = (name) => [...servers.immich.albums.values()].filter(({ albumName }) => albumName === name).map((album) => [...album.assets]);

test('accepts only the folder of the Shared Space', () => {
  assert.equal(sharedFolder(' photo/Kerst 2012/ '), '/photo/Kerst 2012');
  for (const folder of ['', '/', '/home/Moments', '/photo/../docker', '/photos']) {
    assert.throws(() => sharedFolder(folder), { code: 'folder-not-shared' });
  }
  assert.equal(albumNameOf('/photo'), null);
  assert.equal(albumNameOf('/photo/2012/Vakantie'), 'Vakantie');
});

test('a complete folder has no problems, and checking changes and downloads nothing', async () => {
  const report = await run();
  assert.deepEqual(report.folders.map(({ name, total }) => [name, total]), [['/photo/2012/Vakantie', 1], ['/photo/Kerst', 2]]);
  assert.deepEqual([problems(report), report.toUpload], [[], 0]);
  assert.deepEqual([servers.synology.downloads, servers.immich.writes], [0, []]);
});

test('reports everything that is not in Immich, also what cannot be uploaded', async () => {
  assets.push(asset('t1', 'u-familie', 'trash.jpg', 'trash', { isTrashed: true }));
  addFiles(
    file('loose.jpg', 'loose'),
    file('Kerst/new.jpg', 'new'),
    file('Kerst/k1.jpg.txt', 'notes'),
    file('Kerst/trash.jpg', 'trash'),
    file('Secret/x.jpg', 'secret'),
    file('Kerst/SYNOPHOTO_THUMB_XL.jpg', 'loose thumbnail'),
    file('Kerst/@eaDir/k1.jpg/SYNOPHOTO_THUMB_M.jpg', 'thumbnail'),
    file('#recycle/old.jpg', 'removed'),
  );
  servers.synology.unreadable = ['/photo/Secret'];
  const report = await run();
  assert.deepEqual(problems(report), [
    ['/photo', 'loose.jpg', 'not-copied'],
    ['/photo/Kerst', 'new.jpg', 'not-copied'],
    ['/photo/Kerst', 'k1.jpg.txt', 'unsupported'],
    ['/photo/Kerst', 'trash.jpg', 'trashed'],
  ]);
  assert.deepEqual(report.folders.filter(({ error }) => error), [
    { name: '/photo/Secret', error: { code: 'folder-no-access', details: { folder: '/photo/Secret' } } },
  ]);
  assert.deepEqual([report.toUpload, report.toUploadBytes, report.skipped], [2, 8, 1]);
});

test('fails when the folder itself cannot be read', async () => {
  servers.synology.unreadable = ['/photo'];
  await assert.rejects(run(), { code: 'folder-no-access' });
});

test('uploads what is missing to the existing album, and running again adds nothing', async () => {
  addFiles(file('2013/Vakantie/v2.jpg', 'vakantie 2013'), file('Pasen/p1.jpg', 'pasen'), file('loose.jpg', 'loose'));
  const events = [];
  const first = await run({ apply: true, onProgress: (event) => events.push(event) });
  assert.deepEqual([first.uploaded, first.addedToAlbums, first.toUpload, problems(first)], [3, 2, 0, []]);
  assert.deepEqual(events.filter(({ type }) => type === 'folder-start').map(({ folder, done, total }) => [folder, done, total]),
    [['/photo', 0, 3], ['/photo/2013/Vakantie', 1, 3], ['/photo/Pasen', 2, 3]]);
  assert.equal(servers.immich.albums.size, 3);
  assert.equal(albumAssets('Vakantie')[0].length, 2);
  assert.equal(albumAssets('Pasen')[0].length, 1);

  const second = await run({ apply: true, completeAlbums: true });
  assert.deepEqual([second.uploaded, second.addedToAlbums, problems(second), assets.length], [0, 0, [], 6]);
});

test('adds photos that are already in Immich to their album only when that is wanted', async () => {
  servers.immich.albums.get('album-Kerst').assets.delete('k2');
  servers.immich.albums.delete('album-Vakantie');
  const expected = [['/photo/2012/Vakantie', 'v1.jpg', 'album-missing'], ['/photo/Kerst', 'k2.jpg', 'not-in-album']];
  assert.deepEqual(problems(await run()), expected);
  assert.deepEqual(problems(await run({ apply: true })), expected);
  assert.deepEqual(servers.immich.writes, []);

  const report = await run({ apply: true, completeAlbums: true });
  assert.deepEqual([report.uploaded, report.addedToAlbums, problems(report)], [0, 2, []]);
  assert.deepEqual(albumAssets('Vakantie'), [['v1']]);
});

test('completes the album that has most photos of the folder when there are two with its name', async () => {
  addAlbum('Kerst', [], 'another-kerst');
  addFiles(file('Kerst/new.jpg', 'new'));
  await run({ apply: true });
  assert.deepEqual(albumAssets('Kerst').map(({ length }) => length), [3, 0]);
});

test('does not mistake two files with the same name and size for the one that is in Immich', async () => {
  addFiles(file('Scans/k2.jpg', 'KERST 2', LATER));
  assert.deepEqual(problems(await run()), [['/photo/Kerst', 'k2.jpg', 'same-name'], ['/photo/Scans', 'k2.jpg', 'same-name']]);

  const report = await run({ apply: true });
  assert.deepEqual([report.uploaded, problems(report)], [1, []]);
  assert.deepEqual(problems(await run()), []); // remembers what was in the files
});

test('comparing the content finds a file that only looks the same, and recognizes another name', async () => {
  setFiles([file('Kerst/k1.jpg', 'KERST 1'), file('Kerst/renamed.jpg', 'kerst 2'), file('Kerst/notes.txt', 'notes')]);
  assert.deepEqual(problems(await run()).map(([, name]) => name), ['renamed.jpg', 'notes.txt']);

  const report = await run({ compareContent: true });
  assert.deepEqual(problems(report).map(([, name, code]) => [name, code]), [['k1.jpg', 'not-copied'], ['notes.txt', 'unsupported']]);
  const { downloads } = servers.synology;
  await run({ compareContent: true });
  assert.equal(servers.synology.downloads, downloads); // what was read before is not read again
});

test('recognizes the video of a Live Photo, which Immich hides and keeps out of albums', async () => {
  assets.push(asset('m1', 'u-familie', 'k1.mp4', 'moving', { visibility: 'hidden' }));
  addFiles(file('Kerst/k1.mp4', 'moving'));
  assert.deepEqual(problems(await run()), []);
});

test('does not put a photo back that somebody removed in Immich', async () => {
  assets.push(asset('t1', 'u-familie', 'another name.jpg', 'trash', { isTrashed: true }));
  addFiles(file('Kerst/trash.jpg', 'trash'));
  const report = await run({ apply: true });
  assert.deepEqual([report.uploaded, problems(report)], [0, [['/photo/Kerst', 'trash.jpg', 'trashed']]]);
  assert.equal(albumAssets('Kerst')[0].length, 2);
});

test('still has a report after it was stopped halfway', async () => {
  addFiles(file('Pasen/p1.jpg', 'pasen 1'), file('Pasen/p2.jpg', 'pasen 2'));
  const stop = new AbortController();
  const sync = createSync({
    apply: true, signal: stop.signal, onProgress: ({ step, done }) => step === 'uploading' && done === 1 && stop.abort(),
  });
  await assert.rejects(sync.run());
  assert.deepEqual([sync.report.uploaded, sync.report.toUpload], [1, 1]);
});

test('stops when the Synology session expires, instead of reporting files as missing', async () => {
  const onProgress = ({ step, file: current }) => step === 'comparing' && current && servers.synology.sessions.clear();
  await assert.rejects(run({ compareContent: true, onProgress }), { code: 'synology-session' });
});
