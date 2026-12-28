import { execFile } from 'node:child_process';
import { AppError } from '../core/app-error.js';

const DISMISSED = 126; // exit code of pkexec when the user closes the password window

/**
 * Installs a .deb file. Ubuntu asks for the password in its own window, so the app never sees it.
 * @param pkexec only different in the tests
 */
export function installPackage(file, pkexec = '/usr/bin/pkexec') {
  // Another installation, such as the automatic updates of Ubuntu, may be running: wait for it
  // Without the internal agent pkexec never waits for a password in a terminal
  const command = ['--disable-internal-agent', '/usr/bin/apt-get', 'install', '--yes', '-o', 'DPkg::Lock::Timeout=120', file];
  return new Promise((resolve, reject) => {
    execFile(pkexec, command, { maxBuffer: 16 * 1024 * 1024 }, (error, output, errorOutput) => {
      if (!error) {
        resolve();
      } else if (error.code === DISMISSED) {
        reject(new AppError('update-dismissed'));
      } else {
        const lastLine = errorOutput.trim().split('\n').at(-1);
        reject(new AppError('update-install', { message: lastLine || error.message }));
      }
    });
  });
}
