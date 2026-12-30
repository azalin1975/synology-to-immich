import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { mayGainPrivileges } from '../src/main/may-gain-privileges.js';
import { startAfterExit } from '../src/main/start-after-exit.js';

let folder;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'start-after-exit-'));
});

afterEach(() => rm(folder, { recursive: true }));

test('starts the app only after the old one has ended, and with the right to use pkexec', async () => {
  const old = spawn('sleep', ['60']);
  const status = join(folder, 'new status');
  startAfterExit(old.pid, '/bin/cp', ['/proc/self/status', status]);
  await sleep(500);
  await assert.rejects(access(status));
  old.kill();
  for (let i = 0; i < 100 && !await access(status).then(() => true, () => false); i++) {
    await sleep(50);
  }
  await sleep(50); // until it is written completely
  assert.match(await readFile(status, 'utf8'), /^NoNewPrivs:\s*0$/m);
});

test('notices when Linux does not allow pkexec', async () => {
  const status = join(folder, 'status');
  await writeFile(status, 'Name:\tapp\nNoNewPrivs:\t1\nSeccomp:\t0\n');
  assert.equal(await mayGainPrivileges(status), false);
  await writeFile(status, 'Name:\tapp\nNoNewPrivs:\t0\nSeccomp:\t0\n');
  assert.equal(await mayGainPrivileges(status), true);
});
