import { spawn } from 'node:child_process';

// Gives up waiting after 15 seconds. A second app then only brings the first one to the front
const WAIT_AND_START = 'timeout 15 tail --pid="$1" -f /dev/null; shift; exec "$@"';

/**
 * Starts a command as soon as a process has ended.
 *
 * The app restarts itself with this instead of with app.relaunch(). Electron starts the new app with
 * "no new privileges", and Linux then ignores that pkexec may ask for administrator rights.
 * The next update would fail with "pkexec must be setuid root".
 */
export function startAfterExit(pid, command, args) {
  spawn('/bin/sh', ['-c', WAIT_AND_START, 'sh', String(pid), command, ...args], { detached: true, stdio: 'ignore' }).unref();
}
