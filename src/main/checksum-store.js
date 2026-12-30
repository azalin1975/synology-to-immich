import { readJson, writeJson } from './json-file.js';

/**
 * Remembers the checksums of photos in Synology that were downloaded before. Without
 * them, a photo that is in Immich under another name would be copied again in every run.
 */
export class ChecksumStore {
  /** Map that a run reads and fills, as described in PhotoChecksums. */
  checksums;
  #file;

  static async load(file) {
    const instance = new ChecksumStore();
    instance.#file = file;
    instance.checksums = new Map(Object.entries(await readJson(file, {})));
    return instance;
  }

  async save() {
    await writeJson(this.#file, Object.fromEntries(this.checksums));
  }

  async clear() {
    this.checksums.clear();
    await this.save();
  }
}
