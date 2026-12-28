import { AppError } from './app-error.js';

const NO_ACCESS = [401, 403];

/**
 * Copies photos that are missing in Immich from Synology to the account of the
 * person they belong to. Missing photos are described by PhotoFinder.
 */
export class PhotoUploader {
  #synology;
  #signal;
  #onProgress;

  constructor({ synology, signal, onProgress }) {
    this.#synology = synology;
    this.#signal = signal;
    this.#onProgress = onProgress;
  }

  /** Adds the reason why a photo cannot be uploaded, as { code }, or null when it can. */
  async addReasons(missing) {
    const result = [];
    for (const photo of missing) {
      result.push({ ...photo, reason: await this.#obstacle(photo) });
    }
    return result;
  }

  /**
   * Uploads the photos without a reason not to.
   * Returns { uploaded, missing }: photos with their new assetId, and photos with a reason.
   */
  async upload(album, photos) {
    const uploaded = [];
    const missing = photos.filter(({ reason }) => reason);
    const possible = photos.filter(({ reason }) => !reason);
    for (const [index, photo] of possible.entries()) {
      this.#signal?.throwIfAborted();
      this.#onProgress({ type: 'upload', albumId: album.id, done: index, total: possible.length });
      const outcome = await this.uploadOne(photo, album.id);
      (outcome.reason ? missing : uploaded).push({ ...photo, ...outcome });
    }
    return { uploaded, missing };
  }

  /**
   * Uploads one photo, described by { item, person }.
   * Returns { assetId, isNew }, or { reason } when this photo cannot be uploaded.
   * @param albumId needed for photos that are only visible through an album
   */
  async uploadOne({ item, person }, albumId = null) {
    try {
      return await person.immich.upload({
        filename: item.filename,
        taken: this.#takenAt(item),
        size: Number(item.filesize),
        open: () => this.#open(item, albumId),
      }, this.#signal);
    } catch (error) {
      return { reason: this.#reasonFrom(error) };
    }
  }

  async #obstacle({ person, ownerIsCertain, checksum }) {
    // Never guess, because the photo would end up in the library of the wrong person
    if (!person || !ownerIsCertain) {
      return { code: 'owner-unknown' };
    }
    if (!checksum) {
      return { code: 'not-downloadable' };
    }
    // Somebody removed it in Immich on purpose
    return await person.immich.isTrashed(checksum, this.#signal) ? { code: 'trashed' } : null;
  }

  /** Immich prefers the time in the photo itself. This is for photos that do not have one. */
  #takenAt({ time, indexed_time: indexedTime }) {
    return new Date(Number(time) * 1000 || Number(indexedTime) || Date.now());
  }

  /** The original file. Fails when it is not complete, so Immich never keeps half a photo. */
  async *#open(item, albumId) {
    const file = await this.#synology.download(item, albumId, this.#signal);
    if (!file) {
      throw new AppError('not-downloadable');
    }
    const expected = Number(item.filesize);
    let size = 0;
    for await (const chunk of file) {
      size += chunk.length;
      if (size > expected) {
        break;
      }
      yield chunk;
    }
    if (size !== expected) {
      throw new AppError('size-differs');
    }
  }

  /** Problems with one photo do not stop the others. Any other error is thrown again. */
  #reasonFrom(error) {
    if (['not-downloadable', 'size-differs'].includes(error.code)) {
      return { code: error.code };
    }
    if (error.code === 'http' && !NO_ACCESS.includes(error.details.status)) {
      return { code: 'refused', message: error.details.message };
    }
    throw error;
  }
}
