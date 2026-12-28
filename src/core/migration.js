import { AlbumCopier } from './album-copier.js';
import { AppError } from './app-error.js';
import { PhotoFinder } from './photo-finder.js';
import { PhotoUploader } from './photo-uploader.js';

/**
 * Copies albums of one person to Immich. Links photos that are already in Immich
 * and, when uploadMissing is true, uploads the others to the account of the person
 * they belong to. Photos are never changed or deleted.
 *
 * People are Immich accounts: { id, name, synologyUsers, immich }. Usually one
 * Synology user belongs to an account, but others may be linked to it as well.
 * Synology users are { id, synologyUsername, synologyUserId }.
 * Links remember which Immich album belongs to which Synology album.
 * Checksums is a Map that saves downloading the same photo again in a next run.
 */
export class Migration {
  #synology;
  #people;
  #apply;
  #signal;
  #onProgress;
  #photoFinder;
  #albumCopier;

  constructor({ synology, albumMakerId, people, sharedSpacePerson, links, checksums = new Map(), apply, uploadMissing = false, signal, onProgress = () => {} }) {
    this.#synology = synology;
    this.#people = people;
    this.#apply = apply;
    this.#signal = signal;
    this.#onProgress = onProgress;

    const owner = people.find(({ synologyUsers }) => synologyUsers.some(({ id }) => id === albumMakerId));
    this.#photoFinder = new PhotoFinder({
      synology, albumOwner: owner, people, sharedSpacePerson, checksums, signal, onProgress,
    });
    this.#albumCopier = new AlbumCopier({
      albumMakerId,
      owner,
      people,
      photoFinder: this.#photoFinder,
      photoUploader: new PhotoUploader({ synology, signal, onProgress }),
      links,
      apply,
      uploadMissing,
      signal,
    });
  }

  /** @param selected albums to copy, @param all every album of the owner (to recognize double names) */
  async run(selected, all = selected) {
    await this.#connect();
    const items = await this.#readItems(selected);
    await this.#photoFinder.prepare([...items.values()].flat());

    for (const album of selected) {
      this.#signal?.throwIfAborted();
      this.#onProgress({ type: 'album-start', albumId: album.id });
      const uniqueName = all.filter(({ name }) => name === album.name).length === 1;
      const result = await this.#copy(album, items.get(album.id), uniqueName);
      this.#onProgress({ type: 'album-result', albumId: album.id, applied: this.#apply, ...result });
    }
  }

  async #connect() {
    this.#onProgress({ type: 'connecting' });
    await Promise.all(this.#people.map(({ immich }) => immich.connect(this.#signal)));
    const seen = new Map();
    for (const { name, immich } of this.#people) {
      if (seen.has(immich.id)) {
        throw new AppError('same-immich-account', { first: seen.get(immich.id), second: name });
      }
      seen.set(immich.id, name);
    }
  }

  /** Returns the photos per album id. */
  async #readItems(albums) {
    this.#onProgress({ type: 'reading' });
    const items = new Map();
    for (const album of albums) {
      items.set(album.id, await this.#synology.items(album.id, this.#signal));
    }
    return items;
  }

  /** An album that fails is reported as such, so the other albums can still be copied. */
  async #copy(album, items, uniqueName) {
    try {
      return await this.#albumCopier.copy(album, items, uniqueName);
    } catch (error) {
      if (this.#signal?.aborted || !(error instanceof AppError)) {
        throw error;
      }
      return { error: { code: error.code, details: error.details } };
    }
  }
}
