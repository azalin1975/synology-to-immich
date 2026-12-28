import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { AppUpdater } from '../src/main/app-updater.js';
import { installPackage } from '../src/main/install-package.js';
import { isNewer } from '../src/main/is-newer.js';

const PACKAGE = Buffer.alloc(300_000, 'package');
const sha256 = (data) => `sha256:${createHash('sha256').update(data).digest('hex')}`;

let server;
let url;
let release;
let sendPackage;
let installed; // contents and path of what was installed

const updater = (currentVersion = '1.0.9', install = async (file) => {
  installed = { file, content: await readFile(file) };
}) => new AppUpdater({ currentVersion, releaseUrl: `${url}/latest`, install });

beforeEach(async () => {
  installed = null;
  sendPackage = (response) => response.end(PACKAGE);
  server = http.createServer((request, response) => {
    if (request.url === '/latest') {
      response.writeHead(release ? 200 : 404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(release ?? { message: 'Not Found' }));
    } else if (request.url === '/package') {
      response.writeHead(302, { Location: '/storage' }).end(); // like GitHub does
    } else {
      sendPackage(response);
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  release = {
    tag_name: 'v1.0.10',
    assets: [{ name: 'app_1.0.10_amd64.deb', size: PACKAGE.length, digest: sha256(PACKAGE), browser_download_url: `${url}/package` }],
  };
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
});

test('compares versions by number', () => {
  assert.equal(isNewer('1.0.10', '1.0.9'), true);
  assert.equal(isNewer('2.0.0', '1.9.9'), true);
  assert.equal(isNewer('1.0.9', '1.0.9'), false);
  assert.equal(isNewer('1.0.9', '1.1.0'), false);
});

test('finds only a newer version, and downloads nothing by itself', async () => {
  sendPackage = () => assert.fail('nothing may be downloaded');
  assert.deepEqual(await updater('1.0.9').check(), { version: '1.0.10' });
  assert.equal(await updater('1.0.10').check(), null);
  release = null;
  await assert.rejects(updater().check(), { code: 'update-http', details: { status: 404 } });
});

test('downloads the package, installs it and cleans up', async () => {
  const app = updater();
  await app.check();
  const events = [];
  await app.update((event) => events.push(event));
  assert.deepEqual(installed.content, PACKAGE);
  assert.deepEqual(events.at(-2), { step: 'download', done: PACKAGE.length, total: PACKAGE.length });
  assert.deepEqual(events.at(-1), { step: 'install' });
  await assert.rejects(access(installed.file));
});

test('does not install a package with another checksum or without one', async () => {
  const app = updater();
  release.assets[0].digest = sha256('something else');
  await app.check();
  await assert.rejects(app.update(() => {}), { code: 'update-damaged' });
  release.assets[0].digest = null;
  await app.check();
  await assert.rejects(app.update(() => {}), { code: 'update-no-package' });
  assert.equal(installed, null);
});

test('does not install when the download is cancelled or breaks off', async () => {
  const app = updater();
  await app.check();
  sendPackage = (response) => response.write(PACKAGE.subarray(0, 1000));
  await assert.rejects(app.update(() => app.cancel()), { code: 'cancelled' });
  sendPackage = (response) => {
    response.writeHead(200, { 'Content-Length': PACKAGE.length });
    response.write(PACKAGE.subarray(0, 1000), () => response.destroy());
  };
  await assert.rejects(app.update(() => {}), { code: 'update-connection' });
  assert.equal(installed, null);
});

test('installs with apt-get and explains why that failed', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pkexec-'));
  const pkexec = join(folder, 'pkexec');
  const behave = async (script) => {
    await writeFile(pkexec, `#!/bin/sh\n${script}\n`);
    await chmod(pkexec, 0o755);
  };
  try {
    await behave(`echo "$@" > ${folder}/arguments`);
    await installPackage('/tmp/app.deb', pkexec);
    assert.match(await readFile(join(folder, 'arguments'), 'utf8'), / \/usr\/bin\/apt-get install --yes .*\/tmp\/app\.deb\n$/);
    await behave('exit 126');
    await assert.rejects(installPackage('/tmp/app.deb', pkexec), { code: 'update-dismissed' });
    await behave('echo "E: broken" >&2; exit 100');
    await assert.rejects(installPackage('/tmp/app.deb', pkexec), { code: 'update-install', details: { message: 'E: broken' } });
  } finally {
    await rm(folder, { recursive: true });
  }
});
