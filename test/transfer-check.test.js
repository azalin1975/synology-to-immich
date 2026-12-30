import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { HttpClient } from '../src/core/http-client.js';
import { Immich } from '../src/core/immich.js';
import { Synology } from '../src/core/synology.js';
import { TransferCheck } from '../src/core/transfer-check.js';
import { startServers } from './fake-servers.js';
import { album, asset, photo } from './test-data.js';

const TAKEN = 1719835200; // 2024-07-01 12:00:00, like the photos in Immich
const LATER = 1751371200; // a year later

let servers;
let assets; // photos in Immich
let http;
let synology;
let links; // Synology album => Immich album

beforeEach(async () => {
  assets = [
    asset('a1', 'u-alex', 'A1.jpg', 'aaaa'),
    asset('a2', 'u-alex', 'A2.jpg', 'archived', { visibility: 'archive' }),
    asset('i1', 'u-inge', 'I1.jpg', 'iiii'),
  ];
  servers = await startServers({
    logins: { alex: { id: 1, password: 'pw' } },
    immichUsers: { 'key-alex': 'u-alex', 'key-inge': 'u-inge' },
    assets,
    albums: [album(1, 'Vakantie', 1, [photo(1, 'a1.JPG', 'aaaa', 1), photo(2, 'A2.jpg', 'archived', 1), photo(3, 'I1.jpg', 'iiii', 2)])],
    space: { 1: [photo(1, 'a1.JPG', 'aaaa', 1), photo(2, 'A2.jpg', 'archived', 1)] },
  });
  servers.synology.files = { 1: [{ path: '/home/Moments/a1.jpg', content: 'aaaa', mtime: TAKEN }] };
  addImmichAlbum('Vakantie', ['a1', 'a2', 'i1']);
  links = {};
  http = new HttpClient({ retryDelay: 1 });
  synology = new Synology({ http, url: servers.url, username: 'alex' });
  await synology.login('pw');
});

afterEach(() => {
  http.close();
  servers.close();
});

function addImmichAlbum(albumName, assetIds) {
  const id = `album-${albumName}`;
  servers.immich.albums.set(id, { id, albumName, users: new Map([['u-alex', 'owner']]), assets: new Set(assetIds) });
}

function check(options = {}) {
  const person = (id, synologyUserId) => ({
    id,
    name: id,
    synologyUsers: [{ id, synologyUsername: id, synologyUserId }],
    immich: new Immich({ http, url: servers.url, apiKey: `key-${id}` }),
  });
  return new TransferCheck({
    synology,
    personId: 'alex',
    people: [person('alex', 1), person('inge', 2)],
    links: { get: (key) => links[key], isUsed: (id) => Object.values(links).some(({ albumId }) => albumId === id) },
    momentsFolder: '/home/Moments',
    ...options,
  }).run();
}

const reasons = ({ problems }) => problems.map(({ filename, reason }) => [filename, reason.code]);

test('reports nothing when everything is in Immich, also in the archive', async () => {
  const { albums, space, moments } = await check();
  assert.deepEqual(albums, [{ name: 'Vakantie', total: 3, exists: true, problems: [] }]);
  assert.deepEqual([space.total, space.problems], [2, []]);
  assert.deepEqual([moments.total, moments.problems], [1, []]);
  assert.equal(servers.synology.downloads, 0);
  assert.deepEqual(servers.immich.writes, []);
});

test('says which photos are not in an album, and when the album itself is missing', async () => {
  servers.immich.albums.get('album-Vakantie').assets.delete('i1');
  servers.synology.albums.push(album(2, 'Kerst', 1, [photo(1, 'A1.jpg', 'aaaa', 1), photo(4, 'new.jpg', 'new', 1)]), album(3, 'Leeg', 1, []));
  const { albums } = await check();
  assert.deepEqual(reasons(albums[0]), [['I1.jpg', 'not-in-album']]);
  assert.equal(albums[0].problems[0].personId, 'inge');
  assert.deepEqual([albums[1].exists, reasons(albums[1])], [false, [['A1.jpg', 'album-missing'], ['new.jpg', 'not-copied']]]);
  assert.deepEqual(reasons(albums[2]), []);
});

test('uses the album of an earlier run, also after a rename in Immich', async () => {
  servers.immich.albums.get('album-Vakantie').albumName = 'Zomer';
  assert.equal((await check()).albums[0].exists, false);
  links['alex:1'] = { albumId: 'album-Vakantie' };
  assert.equal((await check()).albums[0].exists, true);
});

test('explains why a photo is not in Immich, and where it is in Synology', async () => {
  assets.push(
    asset('t1', 'u-alex', 'trash.jpg', 'trash', { isTrashed: true }),
    asset('l1', 'u-alex', 'no video.heic', 'live 1'),
    asset('l2', 'u-alex', 'video.heic', 'live 2', { livePhotoVideoId: 'v1' }),
  );
  servers.synology.folders = { 7: '/Mobile/2024' };
  servers.synology.space[1] = [
    { ...photo(10, 'new.jpg', 'new', 1), folder_id: 7 },
    { ...photo(11, 'trash.jpg', 'trash', 1), folder_id: 8 },
    photo(12, 'notes.txt', 'text', 1),
    photo(13, 'I1.jpg', 'iiii', 1),
    photo(14, 'A1.jpg', 'another size', 1, LATER),
    photo(15, 'from inge.jpg', 'inge', 2),
    { ...photo(16, 'no video.heic', 'live 1', 1), type: 'live' },
    { ...photo(17, 'video.heic', 'live 2', 1), type: 'live' },
  ];
  const { space } = await check();
  assert.deepEqual(reasons(space), [
    ['new.jpg', 'not-copied'], ['trash.jpg', 'trashed'], ['notes.txt', 'unsupported'], ['I1.jpg', 'other-account'],
    ['A1.jpg', 'same-name'], ['from inge.jpg', 'other-owner'], ['no video.heic', 'live-video'],
  ]);
  assert.deepEqual(space.problems.slice(0, 2).map(({ folder }) => folder), ['/Mobile/2024', null]);
  assert.equal(space.problems[3].reason.personId, 'inge');
});

test('does not know whose photo it is when that person never logged in', async () => {
  servers.synology.albums[0].items.push(photo(5, 'stranger.jpg', 'stranger', 5));
  assert.deepEqual(reasons((await check()).albums[0]), [['stranger.jpg', 'owner-unknown']]);
});

test('recognizes photos with another name when the content is compared', async () => {
  const items = [photo(20, 'renamed.jpg', 'aaaa', 1), photo(21, 'new.jpg', 'new', 1), { ...photo(22, 'gone.jpg', 'gone', 1), content: null }];
  servers.synology.space[1] = items;
  servers.synology.albums[0].items.push(items[0]);
  servers.synology.files[1].push({ path: '/home/Moments/2024/copied.jpg', content: 'archived', mtime: LATER });

  const quick = await check();
  assert.deepEqual(reasons(quick.space).map(([name]) => name), ['renamed.jpg', 'new.jpg', 'gone.jpg']);
  assert.deepEqual(reasons(quick.albums[0]), [['renamed.jpg', 'not-copied']]);
  assert.equal(quick.moments.problems[0].folder, '/home/Moments/2024');

  const thorough = await check({ compareContent: true });
  assert.deepEqual(reasons(thorough.space), [['new.jpg', 'not-copied'], ['gone.jpg', 'not-downloadable']]);
  assert.deepEqual([thorough.albums[0].problems, thorough.moments.problems], [[], []]);
  assert.deepEqual(servers.immich.writes, []);
});

test('still checks the rest when there is no Moments folder', async () => {
  const { albums, moments } = await check({ momentsFolder: '/home/Drive/Moments' });
  assert.equal(moments.error.code, 'folder-not-found');
  assert.equal(albums.length, 1);
  assert.equal((await check({ momentsFolder: null })).moments, null);
});

test('stops when the Synology session expires, instead of reporting photos as missing', async () => {
  servers.synology.space[1] = [photo(21, 'new.jpg', 'new', 1)];
  const onProgress = ({ step, file }) => step === 'comparing' && file && servers.synology.sessions.clear();
  await assert.rejects(check({ compareContent: true, onProgress }), { code: 'synology-session' });
});
