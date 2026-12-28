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

  async set(key, albumId) {
    this.#links[key] = { albumId, syncedAt: new Date().toISOString() };
    await writeJson(this.#file, this.#links);
  }
}
