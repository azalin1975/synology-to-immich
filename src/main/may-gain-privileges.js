import { readFile } from 'node:fs/promises';

/**
 * Whether Linux lets this process start a program with more rights, such as pkexec.
 * Versions up to 1.0.15 restarted the app after an update in a way that takes this away until it is closed.
 */
export async function mayGainPrivileges(statusFile = '/proc/self/status') {
  return !/^NoNewPrivs:\s*1$/m.test(await readFile(statusFile, 'utf8'));
}
