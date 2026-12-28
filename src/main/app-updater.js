import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { AppError } from '../core/app-error.js';
import { isNewer } from './is-newer.js';

const PACKAGE_SUFFIX = '_amd64.deb'; // the only package that is published

/** Finds a newer release on GitHub, and downloads and installs it when asked to. */
export class AppUpdater {
  #currentVersion;
  #releaseUrl;
  #install;
  #release = null; // the newer release that was found
  #download = null; // AbortController of the current download

  /**
   * @param releaseUrl address of the latest release in the API of GitHub
   * @param install function that installs the package at a path
   */
  constructor({ currentVersion, releaseUrl, install }) {
    this.#currentVersion = currentVersion;
    this.#releaseUrl = releaseUrl;
    this.#install = install;
  }

  /** Returns { version } of a newer release, or null when this is the latest version. */
  async check() {
    const response = await this.#fetch(this.#releaseUrl, { headers: { Accept: 'application/vnd.github+json' } });
    const release = await response.json();
    const version = release.tag_name.replace(/^v/, '');
    this.#release = isNewer(version, this.#currentVersion) ? { version, assets: release.assets } : null;
    return this.#release && { version };
  }

  /**
   * Downloads and installs the release that check() found.
   * @param onProgress receives { step: 'download', done, total } in bytes, and then { step: 'install' }
   */
  async update(onProgress) {
    if (this.#download) {
      throw new AppError('update-busy');
    }
    this.#download = new AbortController();
    // Only this user can write in the folder, so the package cannot be replaced before it is installed
    const folder = await mkdtemp(join(tmpdir(), 'synology-to-immich-update-'));
    try {
      const file = await this.#downloadPackage(folder, this.#download.signal, onProgress);
      onProgress({ step: 'install' });
      await this.#install(file);
    } finally {
      this.#download = null;
      await rm(folder, { recursive: true, force: true });
    }
  }

  /** Stops the download. An installation that has started is not stopped, because that could leave the app broken. */
  cancel() {
    this.#download?.abort();
  }

  async #downloadPackage(folder, signal, onProgress) {
    const asset = this.#release?.assets.find(({ name }) => name.endsWith(PACKAGE_SUFFIX));
    if (!asset?.digest?.startsWith('sha256:')) {
      throw new AppError('update-no-package');
    }
    const file = join(folder, basename(asset.name));
    const response = await this.#fetch(asset.browser_download_url, { signal });
    const hash = createHash('sha256');
    try {
      await pipeline(response.body, async function* measure(chunks) {
        let done = 0;
        for await (const chunk of chunks) {
          hash.update(chunk);
          done += chunk.length;
          onProgress({ step: 'download', done, total: asset.size });
          yield chunk;
        }
      }, createWriteStream(file), { signal });
    } catch (error) {
      throw this.#translate(error, asset.browser_download_url, signal);
    }
    if (`sha256:${hash.digest('hex')}` !== asset.digest) {
      throw new AppError('update-damaged');
    }
    return file;
  }

  async #fetch(url, options) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      throw this.#translate(error, url, options.signal);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new AppError('update-http', { status: response.status });
    }
    return response;
  }

  #translate(error, url, signal) {
    if (signal?.aborted) {
      return new AppError('cancelled');
    }
    if (error.code === 'ENOSPC') {
      return new AppError('update-disk-full');
    }
    return new AppError('update-connection', {
      host: new URL(url).host,
      reason: error.cause?.code ?? error.code ?? error.message,
    });
  }
}
