import { readJson, writeJson } from './json-file.js';

/** Remembers which Immich album belongs to which Synology album, as { albumId, syncedAt }. */
export class AlbumLinks {
  #file;
  #links;

  static async load(file) {
    const instance = new AlbumLinks();
    instance.#file = file;
    instance.#links = await readJson(file, {});
    return instance;
  }

  get(key) {
    return this.#links[key];
  }

  isUsed(albumId) {
    return Object.values(this.#links).some((link) => link.albumId === albumId);
  }

  /** All links, to export them. */
  get all() {
    return structuredClone(this.#links);
  }

  /** Adds exported links. The newest one is kept, because the file may be older than what was copied since. */
  async merge(links) {
    for (const [key, { albumId, syncedAt }] of Object.entries(links)) {
      if (!this.#links[key] || this.#links[key].syncedAt < syncedAt) {
        this.#links[key] = { albumId, syncedAt };
      }
    }
    await writeJson(this.#file, this.#links);
  }

  async set(key, albumId) {
    this.#links[key] = { albumId, syncedAt: new Date().toISOString() };
    await writeJson(this.#file, this.#links);
  }
}
