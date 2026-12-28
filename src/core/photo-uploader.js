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
  async addReasons(album, missing) {
    const result = [];
    for (const [index, photo] of missing.entries()) {
      this.#onProgress({ type: 'progress', step: 'checking', albumId: album.id, done: index, total: missing.length });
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
      const onRead = (bytes) => this.#onProgress({
        type: 'progress',
        step: 'uploading',
        albumId: album.id,
        done: index,
        total: possible.length,
        file: { name: photo.item.filename, done: bytes, size: Number(photo.item.filesize) },
      });
      onRead(0);
      try {
        uploaded.push({ ...photo, ...await this.#uploadOne(album, photo, onRead) });
      } catch (error) {
        missing.push({ ...photo, reason: this.#reasonFrom(error) });
      }
    }
    return { uploaded, missing };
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

  #uploadOne(album, { item, person }, onRead) {
    return person.immich.upload({
      filename: item.filename,
      taken: this.#takenAt(item),
      size: Number(item.filesize),
      open: () => this.#open(item, album, onRead),
    }, this.#signal);
  }

  /** Immich prefers the time in the photo itself. This is for photos that do not have one. */
  #takenAt({ time, indexed_time: indexedTime }) {
    return new Date(Number(time) * 1000 || Number(indexedTime) || Date.now());
  }

  /**
   * The original file. Fails when it is not complete, so Immich never keeps half a photo.
   * @param onRead receives the number of bytes read so far, from 0 again when the upload is repeated
   */
  async *#open(item, album, onRead) {
    const file = await this.#synology.download(item, album.id, this.#signal);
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
      onRead(size);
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
