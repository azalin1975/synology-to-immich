import { createHash } from 'node:crypto';
import { AppError } from './app-error.js';
import { PhotoChecksums } from './photo-checksums.js';

const NO_ACCESS = [401, 403];

/**
 * Copies photos that are missing in Immich from Synology to the account of the
 * person they belong to. Missing photos are described by PhotoFinder.
 */
export class PhotoUploader {
  #synology;
  #photoChecksums;
  #signal;
  #onProgress;

  /** @param checksums see Migration. Is filled with the photos that are uploaded */
  constructor({ synology, checksums = new Map(), signal, onProgress }) {
    this.#synology = synology;
    this.#photoChecksums = new PhotoChecksums({ synology, known: checksums, signal });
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
      const outcome = await this.uploadOne(photo, { albumId: album.id, onRead });
      (outcome.reason ? missing : uploaded).push({ ...photo, ...outcome });
    }
    return { uploaded, missing };
  }

  /**
   * Uploads one photo, described by { item, person }.
   * Returns { assetId, isNew }, or { reason } when this photo cannot be uploaded.
   * @param albumId needed for photos that are only visible through an album
   * @param onRead receives the number of bytes of the file that were read so far
   */
  async uploadOne({ item, person }, { albumId = null, onRead = () => {} } = {}) {
    onRead(0);
    try {
      return await person.immich.upload({
        filename: item.filename,
        taken: this.#takenAt(item),
        size: Number(item.filesize),
        open: () => this.#open(item, albumId, onRead),
      }, this.#signal);
    } catch (error) {
      return { reason: this.#reasonFrom(error) };
    }
  }

  /**
   * Like uploadOne, but returns a reason when the photo turns out to be in the trash.
   * Immich does not put a photo back that somebody removed, but calls it a duplicate.
   */
  async uploadUnlessTrashed(photo, options) {
    const outcome = await this.uploadOne(photo, options);
    if (!outcome.reason && !outcome.isNew && await photo.person.immich.isAssetTrashed(outcome.assetId, this.#signal)) {
      return { reason: { code: 'trashed' } };
    }
    return outcome;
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

  /**
   * The original file. Fails when it is not complete, so Immich never keeps half a photo.
   * @param onRead receives the number of bytes read so far, from 0 again when the upload is repeated
   */
  async *#open(item, albumId, onRead) {
    const file = await this.#synology.download(item, albumId, this.#signal);
    if (!file) {
      throw new AppError('not-downloadable');
    }
    const expected = Number(item.filesize);
    const hash = createHash('sha1');
    let size = 0;
    for await (const chunk of file) {
      size += chunk.length;
      if (size > expected) {
        break;
      }
      hash.update(chunk);
      onRead(size);
      yield chunk;
    }
    if (size !== expected) {
      throw new AppError('size-differs');
    }
    this.#photoChecksums.remember(item, hash.digest('hex'));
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
