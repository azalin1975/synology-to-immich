import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { AlbumLinks } from '../src/main/album-links.js';
import { ChecksumStore } from '../src/main/checksum-store.js';
import { Service } from '../src/main/service.js';
import { Settings } from '../src/main/settings.js';
import { startServers } from './fake-servers.js';
import { album, asset, photo } from './test-data.js';

const vault = {
  available: true,
  encrypt: (text) => Buffer.from(text).toString('base64'),
  decrypt: (text) => Buffer.from(text, 'base64').toString(),
};

let folder;
let servers;
let assets; // photos in Immich
let service;
let ids;

async function openService(options = {}) {
  service = new Service({
    settings: await Settings.load(join(folder, 'settings.json'), options.vault ?? vault),
    links: await AlbumLinks.load(join(folder, 'links.json')),
    checksumStore: await ChecksumStore.load(join(folder, 'checksums.json')),
  });
}

async function copy(albumIds, apply, person = 'alex', uploadMissing = false) {
  const events = [];
  await service.fetchAlbums(ids[person], '123456');
  await service.copyAlbums({ personId: ids[person], albumIds, apply, uploadMissing }, (event) => events.push(event));
  return events.filter(({ type }) => type === 'album-result');
}

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'synology-to-immich-'));
  assets = [
    asset('a1', 'u-alex', 'A1.jpg', 'aaaa'),
    asset('a2', 'u-alex', 'other-name.jpg', 'found by checksum'),
    asset('a3', 'u-alex', 'trash.jpg', 'trash', { isTrashed: true }),
    asset('i1', 'u-inge', 'I1.jpg', 'iiii'),
    asset('i2', 'u-inge', 'nosize.jpg', 'by time', { exifInfo: {} }),
    asset('t1', 'u-tim', 'T1.jpg', 'tttt'),
    asset('f1', 'u-familie', 'Café.jpg', 'ffff'),
    ...Array.from({ length: 1100 }, (_, i) => asset(`x${i}`, 'u-alex', `x${i}.jpg`, 'x', { localDateTime: '2020-01-01T12:00:00.000Z' })),
  ];
  servers = await startServers({
    logins: { alex: { id: 1, password: 'pw-a' }, inge: { id: 2, password: 'pw-i', otp: '123456' }, sysadmin: { id: 9, password: 'pw-s' } },
    immichUsers: { 'key-alex': 'u-alex', 'key-inge': 'u-inge', 'key-tim': 'u-tim', 'key-familie': 'u-familie' },
    assets,
    albums: [
      album(1, 'Vakantie', 1, [
        photo(1, 'a1.JPG', 'aaaa', 1),
        photo(2, 'original.jpg', 'found by checksum', 1),
        photo(3, 'trash.jpg', 'trash', 1),
        photo(4, 'I1.jpg', 'iiii', 2),
        photo(5, 'nosize.jpg', 'by time', 2),
        photo(6, 'T1.jpg', 'tttt', 3),
        photo(7, 'Cafe\u0301.jpg', 'ffff', 0),
        photo(8, 'A1.jpg', 'aaaa', 1),
      ], [{ name: 'Inge', role: 'view' }, { name: 'opa', role: 'view' }]),
      album(2, 'Kerst', 1, [photo(20, 'A1.jpg', 'aaaa', 1)], [{ name: 'inge', role: 'view' }]),
      album(3, 'Kerst', 1, [photo(21, 'A1.jpg', 'aaaa', 1)]),
      album(4, 'Van Inge', 2, [photo(30, 'I1.jpg', 'iiii', 2)], [{ name: 'alex', role: 'upload' }]),
      album(5, 'Van sysadmin', 9, [photo(40, 'Café.jpg', 'ffff', 0), photo(41, 'I1.jpg', 'iiii', 2)],
        [{ name: 'alex', role: 'view' }, { name: 'sysadmin', role: 'manage' }]),
    ],
  });
  await openService();
  await service.saveServers({ synology: { url: `${servers.url}/` }, immich: { url: `${servers.url}/api` } });
  ids = {};
  for (const name of ['alex', 'inge', 'tim', 'familie']) {
    const person = { name, immichApiKey: `key-${name}` };
    if (['alex', 'inge'].includes(name)) {
      Object.assign(person, { synologyUsername: name, synologyPassword: `pw-${name[0]}` });
    }
    ids[name] = (await service.savePerson(person)).id;
  }
  await service.saveSharedSpacePerson(ids.familie);
});

afterEach(async () => {
  await service.close();
  servers.close();
  await rm(folder, { recursive: true });
});

test('lists only the albums of the chosen person', async () => {
  const { albums } = await service.fetchAlbums(ids.alex);
  assert.deepEqual(albums.map(({ name }) => name), ['Vakantie', 'Kerst', 'Kerst']);
  assert.deepEqual(albums[0].sharedWith, ['Inge', 'opa']);
});

test('keeps albums when Synology reports another owner id than that of the user', async () => {
  Object.assign(servers.synology.albums[0], { owner_user_id: 0, creator: 1 });
  const { albums, otherSources } = await service.fetchAlbums(ids.alex);
  assert.equal(albums.length, 3);
  assert.equal(otherSources, null);
});

test('explains what is visible when somebody has no albums', async () => {
  servers.synology.albums.length = 0;
  const { albums, otherSources } = await service.fetchAlbums(ids.alex);
  assert.equal(albums.length, 0);
  assert.deepEqual(otherSources, { sharedAlbums: ['Vakantie'], sharedSpaceFolders: ['Kerst 2012'] });
});

test('dry run finds the photos but writes nothing', async () => {
  const [result] = await copy([1], false);
  assert.equal(servers.immich.writes.length, 0);
  assert.deepEqual(result.found, [
    { personId: ids.alex, count: 2 },
    { personId: ids.inge, count: 2 },
    { personId: ids.tim, count: 1 },
    { personId: ids.familie, count: 1 },
  ]);
  assert.deepEqual(result.missing.map(({ filename }) => filename), ['trash.jpg']);
  assert.equal(result.identical, 1);
  assert.deepEqual(result.unknownMembers, ['opa']);
  assert.equal(result.exists, false);
});

test('only loads photos from the period of the album', async () => {
  await copy([2], false);
  assert.ok(servers.immich.loadedPhotos < 10, `${servers.immich.loadedPhotos} photos loaded`);
});

test('finds a photo with another date by its name, without downloading it', async () => {
  servers.synology.albums[1].items.push(photo(22, 'x5.jpg', 'x', 1));
  const [result] = await copy([2], false);
  assert.equal(result.missing.length, 0);
  assert.equal(servers.synology.downloads, 0);
});

test('does not download the same photo again in the real run', async () => {
  await copy([1], false);
  const { downloads } = servers.synology;
  assert.equal(downloads, 2);
  await copy([1], true);
  assert.equal(servers.synology.downloads, downloads);
});

test('real run creates a shared album and everybody adds their own photos', async () => {
  const [result] = await copy([1], true);
  assert.equal(result.added, 6);
  assert.equal(result.immichCount, 6);
  const [created] = servers.immich.albums.values();
  assert.deepEqual([...created.assets].sort(), ['a1', 'a2', 'f1', 'i1', 'i2', 't1']);
  assert.deepEqual(Object.fromEntries(created.users), {
    'u-alex': 'owner', 'u-inge': 'editor', 'u-tim': 'editor', 'u-familie': 'editor',
  });
});

test('running again completes the same album, also after a rename in Immich', async () => {
  await copy([1], true);
  const [created] = servers.immich.albums.values();
  created.albumName = 'Renamed';
  created.assets.delete('i1');
  created.users.set('u-inge', 'viewer');
  const [result] = await copy([1], true);
  assert.equal(servers.immich.albums.size, 1);
  assert.deepEqual([result.added, result.present], [1, 5]);
  assert.equal(created.users.get('u-inge'), 'editor');
});

test('someone without an Immich account can use the account of someone else', async () => {
  const { id } = await service.savePerson({
    name: 'sysadmin', synologyUsername: 'sysadmin', synologyPassword: 'pw-s', immichPersonId: ids.familie,
  });
  ids.sysadmin = id;
  const [result] = await copy([5], true, 'sysadmin');
  assert.equal(result.added, 2);
  await copy([5], true, 'sysadmin');
  assert.equal(servers.immich.albums.size, 1);
  assert.deepEqual(Object.fromEntries([...servers.immich.albums.values()][0].users), {
    'u-familie': 'owner', 'u-alex': 'viewer', 'u-inge': 'editor',
  });
  assert.ok((await service.fetchAlbums(id)).albums[0].syncedAt);
  assert.equal((await service.checkPerson(id)).immich.name, 'u-familie');

  // Links are one level deep, and disappear together with the account
  await assert.rejects(service.savePerson({ id: ids.tim, name: 'tim', immichPersonId: id }), { code: 'invalid-link' });
  await assert.rejects(service.savePerson({ id: ids.familie, name: 'familie', immichPersonId: ids.tim }), { code: 'invalid-link' });
  await service.removePerson(ids.familie);
  await assert.rejects(service.copyAlbums({ personId: id, albumIds: [5], apply: true }), { code: 'no-api-key' });
});

test('compares an album that changed on both sides after it was copied', async () => {
  await copy([1], true);
  const [created] = servers.immich.albums.values();
  created.assets.add('x1'); // added in Immich only
  servers.synology.albums[0].items.push(photo(9, 'x5.jpg', 'x', 1)); // added in Synology only

  const { albums } = await service.fetchAlbums(ids.alex);
  assert.deepEqual([albums[0].immichCount, albums[1].immichCount], [7, null]);

  const [dry] = await copy([1], false);
  assert.deepEqual([dry.total, dry.immichCount, dry.toAdd, dry.onlyInImmich], [9, 7, 1, 1]);
  // The reasons have to explain the whole difference
  assert.equal(dry.total - dry.toAdd - dry.missing.length - dry.identical + dry.onlyInImmich, dry.immichCount);

  const [real] = await copy([1], true);
  assert.deepEqual([real.added, real.immichCount, real.toAdd], [1, 8, 0]);
  assert.ok(created.assets.has('x1'));
});

test('still shows the Synology albums when Immich cannot be reached', async () => {
  await service.savePerson({ id: ids.alex, name: 'alex', synologyUsername: 'alex', immichApiKey: 'wrong' });
  const { albums, immichError } = await service.fetchAlbums(ids.alex);
  assert.equal(albums.length, 3);
  assert.equal(immichError.code, 'http');
});

test('albums with the same name stay separate', async () => {
  await copy([2, 3], true);
  await copy([2, 3], true);
  assert.equal(servers.immich.albums.size, 2);
});

test('copies missing photos to the account of their owner and adds them to the album', async () => {
  await service.checkPerson(ids.inge, '123456'); // so it is known which photos are from Inge
  const video = Buffer.alloc(3_000_000, 'video');
  servers.synology.albums[1].items.push(
    photo(23, 'Zoë "1".jpg', 'from alex', 1),
    photo(24, 'film.mp4', video, 2),
    { ...photo(25, 'shared.heic', 'from the shared space', 0), type: 'live' },
    photo(26, 'same photo.jpg', 'from alex', 1),
  );
  const [dry] = await copy([2], false, 'alex', true);
  assert.deepEqual(dry.missing.map(({ reason }) => reason), [null, null, null, null]);
  const [declined] = await copy([2], true);
  assert.equal(declined.missing.length, 4);
  assert.ok(!servers.immich.writes.includes('POST /assets'));

  const [result] = await copy([2], true, 'alex', true);
  assert.deepEqual([result.missing.length, result.uploaded, result.uploadedLive, result.added, result.identical], [0, 3, 1, 3, 1]);
  const added = assets.slice(-3);
  assert.deepEqual(added.map(({ ownerId, originalFileName }) => [ownerId, originalFileName]), [
    ['u-alex', 'Zoë "1".jpg'], ['u-inge', 'film.mp4'], ['u-familie', 'shared.heic'],
  ]);
  assert.equal(added[1].checksum, asset('', '', '', video).checksum);
  assert.equal(added[0].localDateTime, '2024-07-01T12:00:00.000Z');
  const [created] = servers.immich.albums.values();
  assert.deepEqual([...created.assets].sort(), ['a1', ...added.map(({ id }) => id)].sort());
  assert.equal(created.users.get('u-inge'), 'editor');

  const [again] = await copy([2], true, 'alex', true);
  assert.deepEqual([again.missing.length, again.uploaded, again.added], [0, 0, 0]);
});

test('explains why a missing photo cannot be copied, and still copies the others', async () => {
  servers.synology.albums[0].items.push(
    photo(9, 'from tim.jpg', 'tim never logged in to Synology', 3), // his other photo is recognized
    photo(10, 'notes.txt', 'not a photo', 1),
    { ...photo(11, 'short.jpg', 'incomplete', 1), filesize: 1000 },
    { ...photo(12, 'long.jpg', 'longer than expected', 1), filesize: 5 },
    photo(13, 'good.jpg', 'a good photo', 1),
  );
  const [result] = await copy([1], true, 'alex', true);
  assert.deepEqual(Object.fromEntries(result.missing.map(({ filename, reason }) => [filename, reason])), {
    'trash.jpg': { code: 'trashed' },
    'from tim.jpg': { code: 'owner-unknown' },
    'notes.txt': { code: 'refused', message: 'Unsupported file type notes.txt' },
    'short.jpg': { code: 'size-differs' },
    'long.jpg': { code: 'size-differs' },
  });
  assert.deepEqual([result.uploaded, result.added], [1, 7]);
  assert.equal(assets.filter(({ id }) => id.startsWith('new-')).length, 1);
});

test('can be cancelled while photos are copied', async () => {
  servers.synology.albums[1].items.push(photo(23, 'one.jpg', 'one', 1), photo(24, 'two.jpg', 'two', 1));
  await service.fetchAlbums(ids.alex);
  const outcome = await service.copyAlbums({ personId: ids.alex, albumIds: [2], apply: true, uploadMissing: true },
    ({ step, done }) => step === 'uploading' && done === 1 && service.cancel());
  assert.equal(outcome.cancelled, true);
  assert.equal(assets.filter(({ id }) => id.startsWith('new-')).length, 1);

  // The next run finds the photo that was already copied
  const [result] = await copy([2], true, 'alex', true);
  assert.deepEqual([result.uploaded, result.added, result.missing.length], [1, 3, 0]);
});

test('reports the progress of every step', async () => {
  const video = Buffer.alloc(3_000_000, 'video');
  servers.synology.albums[1].items.push(photo(23, 'film.mp4', video, 1), photo(24, 'two.jpg', 'two', 1));
  await service.fetchAlbums(ids.alex);
  const events = [];
  await service.copyAlbums({ personId: ids.alex, albumIds: [2, 3], apply: true, uploadMissing: true }, (event) => events.push(event));

  const starts = events.filter(({ type }) => type === 'album-start');
  assert.deepEqual(starts.map(({ albumId, done, total }) => [albumId, done, total]), [[2, 0, 2], [3, 1, 2]]);

  const steps = events.filter(({ type }) => type === 'progress');
  assert.deepEqual([...new Set(steps.map(({ step }) => step))],
    ['connecting', 'reading', 'loading', 'comparing', 'checking', 'uploading', 'adding']);
  for (const { step, done, total, file } of steps) {
    assert.ok(total === null || (done >= 0 && done <= total), `${step} ${done} of ${total}`);
    assert.ok(!file || file.done <= file.size, `${step} ${file?.done} of ${file?.size} bytes`);
  }
  const last = (step) => steps.findLast((event) => event.step === step && event.albumId !== 3);
  assert.equal(last('loading').done, last('loading').total);
  assert.deepEqual([last('adding').done, last('adding').total], [3, 3]);

  // Large files show how much was read, both while comparing and while copying
  for (const step of ['comparing', 'uploading']) {
    const sizes = steps.filter(({ file, ...event }) => event.step === step && file?.name === 'film.mp4').map(({ file }) => file.done);
    assert.equal(sizes[0], 0);
    assert.equal(sizes.at(-1), video.length);
    assert.ok(sizes.length > 2);
  }
});

test('leaves thumbnails that Synology made out of an album', async () => {
  servers.synology.albums[1].items.push(photo(23, 'SYNOFILE_THUMB_M.jpg', 'thumbnail', 1));
  const [result] = await copy([2], true, 'alex', true);
  assert.deepEqual([result.total, result.uploaded, result.missing.length], [1, 0, 0]);
});

test('people without photos in the album keep view rights', async () => {
  await copy([2], true);
  assert.equal([...servers.immich.albums.values()][0].users.get('u-inge'), 'viewer');
});

test('asks for a verification code once and then trusts the device', async () => {
  await assert.rejects(service.fetchAlbums(ids.inge), { code: 'otp-required' });
  await assert.rejects(service.fetchAlbums(ids.inge, '000000'), { code: 'otp-invalid' });
  assert.equal((await service.fetchAlbums(ids.inge, '123456')).albums.length, 1);
  await service.close();
  await openService();
  assert.equal((await service.fetchAlbums(ids.inge)).albums.length, 1);
});

test('logs in again when the Synology session expired', async () => {
  await service.fetchAlbums(ids.alex);
  servers.synology.sessions.clear();
  assert.equal((await service.fetchAlbums(ids.alex)).albums.length, 3);
});

test('reports wrong passwords, wrong keys and double accounts', async () => {
  await service.savePerson({ id: ids.alex, name: 'alex', synologyUsername: 'alex', synologyPassword: 'wrong' });
  await assert.rejects(service.fetchAlbums(ids.alex), { code: 'synology-password' });
  await service.savePerson({ id: ids.tim, name: 'tim', immichApiKey: 'wrong' });
  await assert.rejects(service.checkPerson(ids.tim), { code: 'http' });
  await service.savePerson({ id: ids.tim, name: 'tim', immichApiKey: 'key-familie' });
  await service.savePerson({ id: ids.alex, name: 'alex', synologyUsername: 'alex', synologyPassword: 'pw-a' });
  await assert.rejects(copy([1], true), { code: 'same-immich-account' });
  assert.equal(servers.immich.writes.length, 0);
});

test('can be cancelled', async () => {
  await service.fetchAlbums(ids.alex);
  const outcome = await service.copyAlbums({ personId: ids.alex, albumIds: [1], apply: true }, () => service.cancel());
  assert.equal(outcome.cancelled, true);
  assert.equal(servers.immich.writes.length, 0);
});

test('uploads the Personal Space, logs in again when needed and can be cancelled', async () => {
  servers.synology.space = { 1: [photo(50, 'one.jpg', 'one', 1), photo(51, 'two.jpg', 'two', 1)] };
  const request = { personId: ids.alex, apply: true };
  const cancelled = await service.uploadSpace(request, ({ done }) => done === 1 && service.cancel());
  assert.equal(cancelled.cancelled, true);
  assert.deepEqual([cancelled.result.uploaded, cancelled.result.remaining], [1, 1]);

  servers.synology.sessions.clear();
  const { result } = await service.uploadSpace(request, () => {});
  assert.deepEqual([result.present, result.uploaded, result.remaining], [1, 1, 0]);
});

test('does not upload a photo again that Immich has under another name or date, also after a restart', async () => {
  servers.synology.space = { 1: [
    photo(50, 'copy of A1.jpg', 'aaaa', 1),
    photo(51, 'A1.jpg', 'aaaa', 1, 1751371200), // a year later
    photo(52, 'removed.jpg', 'trash', 1),
  ] };
  const request = { personId: ids.alex, apply: true };
  const first = await service.uploadSpace(request, () => {});
  assert.deepEqual([first.result.uploaded, first.result.present], [0, 2]);
  const { downloads } = servers.synology;

  await service.close();
  await openService();
  const { result } = await service.uploadSpace({ ...request, apply: false }, () => {});
  assert.deepEqual([result.present, result.remaining], [2, 0]);
  assert.deepEqual(result.failed.map(({ filename, reason }) => [filename, reason.code]), [['removed.jpg', 'trashed']]);
  const { report } = await service.checkTransfer({ personId: ids.alex }, () => {});
  assert.deepEqual(report.space.problems.map(({ filename }) => filename), ['removed.jpg']);
  assert.equal(servers.synology.downloads, downloads);
});

test('uploads the Personal Space of someone without an Immich account to the linked account', async () => {
  servers.synology.space = { 9: [photo(50, 'one.jpg', 'one', 9)] };
  const { id } = await service.savePerson({
    name: 'sysadmin', synologyUsername: 'sysadmin', synologyPassword: 'pw-s', immichPersonId: ids.familie,
  });
  await service.uploadSpace({ personId: id, apply: true }, () => {});
  assert.equal(assets.at(-1).ownerId, 'u-familie');
});

test('uploads a folder in the home folder of a person', async () => {
  servers.synology.files = { 1: [{ path: '/home/Drive/Moments/one.jpg', content: 'one', mtime: 1719835200 }] };
  const { result } = await service.uploadSpace({ personId: ids.alex, folder: ' home/Drive/Moments/ ', apply: true }, () => {});
  assert.deepEqual([result.uploaded, assets.at(-1).ownerId], [1, 'u-alex']);
});

test('refuses a folder outside the home folder, because the owner is not certain', async () => {
  for (const folder of ['/photo', '/homes/inge/Moments', '/home/../photo', '']) {
    await assert.rejects(service.uploadSpace({ personId: ids.alex, folder, apply: true }, () => {}), { code: 'folder-not-home' });
  }
});

test('can copy again after a run that could not start', async () => {
  await service.saveServers({ synology: { url: servers.url }, immich: { url: '' } });
  await service.fetchAlbums(ids.alex);
  const request = { personId: ids.alex, albumIds: [1], apply: false };
  await assert.rejects(service.copyAlbums(request), { code: 'no-server' });
  await assert.rejects(service.copyAlbums(request), { code: 'no-server' }); // and not 'busy'
});

test('secrets are encrypted on disk and never sent to the interface', async () => {
  const file = await readFile(join(folder, 'settings.json'), 'utf8');
  for (const text of [file, JSON.stringify(service.getSettings())]) {
    assert.doesNotMatch(text, /pw-a|key-alex/);
  }
  assert.equal(service.getSettings().people[0].hasImmichApiKey, true);
});

test('without a keyring secrets are not written to disk', async () => {
  await openService({ vault: { available: false } });
  await service.savePerson({ name: 'new', immichApiKey: 'key-new' });
  const settings = JSON.parse(await readFile(join(folder, 'settings.json'), 'utf8'));
  assert.ok(settings.people.every(({ secrets }) => Object.keys(secrets).length === 0));
});

test('keeps a password that was not filled in again, unless the username changes', async () => {
  await service.savePerson({ id: ids.alex, name: 'Alex', synologyUsername: 'alex', synologyPassword: '' });
  assert.equal(service.getSettings().people[0].hasSynologyPassword, true);
  await service.savePerson({ id: ids.alex, name: 'Alex', synologyUsername: 'other' });
  assert.equal(service.getSettings().people[0].hasSynologyPassword, false);
});

/** The app on another computer, that has no settings yet. */
async function openOtherComputer() {
  const load = async (name, Class, ...args) => Class.load(join(folder, 'other', name), ...args);
  return new Service({
    settings: await load('settings.json', Settings, vault),
    links: await load('links.json', AlbumLinks),
    checksumStore: await load('checksums.json', ChecksumStore),
  });
}

test('another computer continues with the exported settings and completes the same album', async () => {
  await copy([1], true);
  servers.immich.albums.get('album-1').albumName = 'Renamed in Immich';
  const file = JSON.parse(JSON.stringify(await service.exportSettings('correct horse')));
  const exported = service.getSettings();
  await service.close();

  service = await openOtherComputer();
  assert.deepEqual(await service.importSettings(file, 'correct horse'), exported);
  await copy([1], true);
  assert.equal(servers.immich.albums.size, 1);

  service = await openOtherComputer(); // everything was saved
  assert.deepEqual(service.getSettings(), exported);
});

test('exports secrets only encrypted, and never the device id', async () => {
  await service.fetchAlbums(ids.inge, '123456'); // Synology trusts this computer from now on
  const plain = JSON.stringify(await service.exportSettings());
  const encrypted = JSON.stringify(await service.exportSettings('correct horse'));
  assert.match(plain, /"synologyUsername":"alex"/);
  for (const secret of ['pw-a', 'key-alex', 'synologyDeviceId']) {
    assert.ok(!plain.includes(secret), secret);
  }
  for (const text of ['pw-a', 'key-alex', 'alex', servers.url]) {
    assert.ok(!encrypted.includes(text), text);
  }
  const other = await openOtherComputer();
  await other.importSettings(JSON.parse(encrypted), 'correct horse');
  await assert.rejects(other.fetchAlbums(ids.inge), { code: 'otp-required' });
  await other.close();
});

test('imports a file without secrets, which have to be filled in again', async () => {
  const { people } = await service.importSettings(await service.exportSettings());
  assert.deepEqual(people.map(({ name }) => name), ['alex', 'inge', 'tim', 'familie']);
  assert.ok(people.every(({ hasSynologyPassword, hasImmichApiKey }) => !hasSynologyPassword && !hasImmichApiKey));
  await assert.rejects(service.fetchAlbums(ids.alex), { code: 'no-synology-login' });
});

test('changes nothing when a file cannot be imported', async () => {
  const before = service.getSettings();
  const plain = await service.exportSettings();
  const encrypted = await service.exportSettings('correct horse');
  const changed = (change) => {
    const file = structuredClone(plain);
    change(file.content);
    return file;
  };
  await assert.rejects(service.importSettings(encrypted, 'wrong'), { code: 'settings-file-password' });
  await assert.rejects(service.importSettings(encrypted), { code: 'settings-file-password' });
  await assert.rejects(service.importSettings({ ...plain, version: 2 }), { code: 'settings-file-newer' });
  for (const file of [null, [], {}, { ...plain, app: 'other' }, { ...plain, content: {} }]) {
    await assert.rejects(service.importSettings(file), { code: 'settings-file-invalid' });
  }
  await assert.rejects(service.importSettings(changed(({ settings }) => {
    settings.synology.url = 'ftp://nas';
  })), { code: 'invalid-url' });
  await assert.rejects(service.importSettings(changed(({ settings }) => {
    settings.people[1].synologyUsername = 'ALEX';
  })), { code: 'username-in-use' });
  await assert.rejects(service.importSettings(changed(({ settings }) => {
    settings.sharedSpacePersonId = 'unknown';
  })), { code: 'person-not-found' });
  assert.deepEqual(service.getSettings(), before);
});

test('an old export does not replace newer album links', async () => {
  const links = await AlbumLinks.load(join(folder, 'merge.json'));
  await links.set('p:1', 'new');
  await links.merge({
    'p:1': { albumId: 'old', syncedAt: '2020-01-01T00:00:00.000Z' },
    'p:2': { albumId: 'other', syncedAt: '2020-01-01T00:00:00.000Z' },
  });
  const saved = await AlbumLinks.load(join(folder, 'merge.json'));
  assert.equal(saved.get('p:1').albumId, 'new');
  assert.equal(saved.get('p:2').albumId, 'other');
});

test('checks what is in Immich before and after copying the albums', async () => {
  servers.synology.space[1] = [photo(1, 'a1.JPG', 'aaaa', 1)];
  const incomplete = ({ report }) => report.albums.filter(({ problems }) => problems.length > 0).map(({ name }) => name);
  const request = { personId: ids.alex, momentsFolder: '' };
  assert.deepEqual(incomplete(await service.checkTransfer(request, () => {})), ['Vakantie', 'Kerst', 'Kerst']);

  await copy([1, 2, 3], true);
  const outcome = await service.checkTransfer({ ...request, compareContent: true }, () => {});
  assert.deepEqual(incomplete(outcome), ['Vakantie']);
  assert.deepEqual(outcome.report.albums[0].problems.map(({ filename, reason }) => [filename, reason.code]), [['trash.jpg', 'trashed']]);
  assert.deepEqual([outcome.cancelled, outcome.report.space.problems, outcome.report.moments], [false, [], null]);
});

test('a check can be stopped, and then gives no report', async () => {
  const outcome = await service.checkTransfer({ personId: ids.alex }, () => service.cancel());
  assert.deepEqual(outcome, { cancelled: true, report: null });
});

test('cleans up thumbnails in the Immich account that somebody uses, without logging in to Synology', async () => {
  const { id } = await service.savePerson({ name: 'sysadmin', synologyUsername: 'sysadmin', immichPersonId: ids.familie });
  assets.push(asset('thumb', 'u-familie', 'SYNOFILE_THUMB_M.jpg', 'small'), asset('own', 'u-alex', 'SYNOFILE_THUMB_M.jpg', 'small'));
  const { result } = await service.findThumbnails(id, () => {});
  assert.deepEqual(result.files.map((file) => file.id), ['thumb']);
  assert.deepEqual(await service.trashThumbnails(id, ['thumb'], () => {}), { cancelled: false, trashed: 1 });
  assert.deepEqual(assets.filter(({ isTrashed }) => isTrashed).map((item) => item.id), ['a3', 'thumb']);
});

test('synchronizes the shared folder to the account of the person chosen for the Shared Space', async () => {
  servers.synology.files = { 1: [{ path: '/photo/Pasen/p1.jpg', content: 'pasen', mtime: 1719835200 }] };
  const request = { personId: ids.alex, folder: '/photo', apply: true };
  await service.saveSharedSpacePerson(null);
  await assert.rejects(service.syncSharedFolder(request, () => {}), { code: 'no-shared-space-person' });

  await service.saveSharedSpacePerson(ids.familie);
  const { cancelled, report } = await service.syncSharedFolder(request, () => {});
  assert.deepEqual([cancelled, report.uploaded, report.toUpload], [false, 1, 0]);
  assert.equal(assets.at(-1).ownerId, 'u-familie');
  await assert.rejects(service.syncSharedFolder({ ...request, folder: '/home/Moments' }, () => {}), { code: 'folder-not-shared' });
});
