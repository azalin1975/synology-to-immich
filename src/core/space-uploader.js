import { folderPhotos } from './folder-photos.js';
import { PhotoChecksums } from './photo-checksums.js';

/**
 * Uploads all photos in the Personal Space of one Synology user to one Immich
 * account, whether they are in an album or not. Or, when a folder is given, all
 * photos in that folder, which Synology Photos does not have to know. Photos that are already there are
 * skipped, so running it again only adds what is missing. Nothing is uploaded
 * unless apply is true.
 *
 * Photos are recognized without downloading them. A photo that is in Immich under
 * another name or date is therefore only recognized by Immich itself, when it is
 * uploaded. Its checksum is remembered, so the next run does not upload it again.
 */
export class SpaceUploader {
  /** Counts so far, also when the run is interrupted. Null until the photos have been compared. */
  result = null;
  #synology;
  #account;
  #folder;
  #photoUploader;
  #photoChecksums;
  #apply;
  #limit;
  #signal;
  #onProgress;

  /**
   * @param account { name, immich } of the person the Synology user belongs to
   * @param folder path in the home folder of the Synology user, or null for the Personal Space
   * @param checksums see Migration. Has to be the Map that photoUploader fills
   * @param limit largest number of photos to upload, to try it with a few first
   */
  constructor({ synology, account, folder = null, photoUploader, checksums = new Map(), apply, limit = Infinity, signal, onProgress = () => {} }) {
    this.#synology = synology;
    this.#account = account;
    this.#folder = folder;
    this.#photoUploader = photoUploader;
    this.#photoChecksums = new PhotoChecksums({ synology, known: checksums, signal });
    this.#apply = apply;
    this.#limit = limit;
    this.#signal = signal;
    this.#onProgress = onProgress;
  }

  async run() {
    this.#onProgress({ type: 'progress', step: 'connecting' });
    await this.#account.immich.connect(this.#signal);
    this.#onProgress({ type: 'progress', step: 'reading' });
    const { items, ignored } = await this.#readItems();
    this.#onProgress({ type: 'progress', step: 'loading' });
    await this.#account.immich.loadAll(this.#signal);

    const missing = await this.#compare(items, ignored);
    if (this.#apply) {
      await this.#upload(missing.slice(0, this.#limit));
    }
    return this.result;
  }

  /** Returns the photos in { items }, and in { ignored } the number of files that are something else. */
  async #readItems() {
    if (!this.#folder) {
      let ignored = 0;
      const items = await this.#synology.spaceItems(this.#signal, {
        onSkipped: (count) => {
          ignored = count;
        },
      });
      return { items, ignored };
    }
    return folderPhotos({
      synology: this.#synology,
      immich: this.#account.immich,
      folder: this.#folder,
      signal: this.#signal,
      onProgress: this.#onProgress,
    });
  }

  /** Starts the result, and returns the photos that can be uploaded. */
  async #compare(items, ignored) {
    const groups = { present: [], missing: [], trashed: [], otherOwner: [] };
    for (const item of items) {
      groups[await this.#stateOf(item)].push(item);
    }
    const { present, missing, trashed, otherOwner } = groups;
    this.result = {
      applied: this.#apply,
      total: items.length,
      ignored,
      present: present.length,
      uploaded: 0,
      uploadedLive: 0,
      remaining: missing.length,
      remainingBytes: missing.reduce((sum, { filesize }) => sum + Number(filesize), 0),
      failed: [
        ...otherOwner.map((item) => this.#describeFailure(item, { code: 'other-owner' })),
        ...trashed.map((item) => this.#describeFailure(item, { code: 'trashed' })),
      ],
    };
    return missing;
  }

  /** Returns 'present', 'missing', 'trashed' or 'otherOwner'. */
  async #stateOf(item) {
    const { immich } = this.#account;
    if (immich.findOnSameDay(item)) {
      return 'present';
    }
    if (!this.#isOwn(item)) {
      return 'otherOwner';
    }
    const checksum = this.#photoChecksums.known(item);
    if (!checksum) {
      return 'missing';
    }
    if (await immich.findByChecksum(checksum, this.#signal)) {
      return 'present';
    }
    return await immich.isTrashed(checksum, this.#signal) ? 'trashed' : 'missing';
  }

  /** Never upload when Synology says that a photo belongs to somebody else. */
  #isOwn(item) {
    return Number(item.owner_user_id) === this.#synology.userId;
  }

  async #upload(items) {
    for (const [index, item] of items.entries()) {
      this.#signal?.throwIfAborted();
      const onRead = (bytes) => this.#reportUpload(index, items.length, {
        name: item.filename, done: bytes, size: Number(item.filesize),
      });
      this.#count(item, await this.#uploadOne(item, onRead));
    }
    this.#reportUpload(items.length, items.length);
  }

  /** Returns { isNew }, or { reason } when the photo is not in the library afterwards. */
  async #uploadOne(item, onRead) {
    const outcome = await this.#photoUploader.uploadOne({ item, person: this.#account }, { onRead });
    // Immich does not put a photo back that somebody removed, but calls it a duplicate
    if (!outcome.reason && !outcome.isNew && await this.#account.immich.isAssetTrashed(outcome.assetId, this.#signal)) {
      return { reason: { code: 'trashed' } };
    }
    return outcome;
  }

  #count(item, { reason, isNew }) {
    const { result } = this;
    result.remaining--;
    result.remainingBytes -= Number(item.filesize);
    if (reason) {
      result.failed.push(this.#describeFailure(item, reason));
    } else if (isNew) {
      result.uploaded++;
      result.uploadedLive += item.type === 'live' ? 1 : 0;
    } else {
      result.present++;
    }
  }

  #describeFailure(item, reason) {
    return { filename: item.filename, taken: Number(item.time) || null, reason };
  }

  /** @param file { name, done, size } of the photo that is being uploaded */
  #reportUpload(done, total, file = undefined) {
    this.#onProgress({ type: 'progress', step: 'uploading', done, total, file, failed: this.result.failed.length });
  }
}
