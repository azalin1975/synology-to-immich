import { extname } from 'node:path';

/**
 * Uploads all photos in the Personal Space of one Synology user to one Immich
 * account, whether they are in an album or not. Or, when a folder is given, all
 * photos in that folder, which Synology Photos does not have to know. Photos that are already there are
 * skipped, so running it again only adds what is missing. Nothing is uploaded
 * unless apply is true.
 *
 * Photos are recognized without downloading them. A photo that is in Immich under
 * another name is therefore only recognized by Immich itself, when it is uploaded.
 */
export class SpaceUploader {
  /** Counts so far, also when the run is interrupted. Null until the photos have been compared. */
  result = null;
  #synology;
  #account;
  #folder;
  #photoUploader;
  #apply;
  #limit;
  #signal;
  #onProgress;

  /**
   * @param account { name, immich } of the person the Synology user belongs to
   * @param folder path in the home folder of the Synology user, or null for the Personal Space
   * @param limit largest number of photos to upload, to try it with a few first
   */
  constructor({ synology, account, folder = null, photoUploader, apply, limit = Infinity, signal, onProgress = () => {} }) {
    this.#synology = synology;
    this.#account = account;
    this.#folder = folder;
    this.#photoUploader = photoUploader;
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

    const missing = this.#compare(items, ignored);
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
    const files = await this.#synology.folderItems(this.#folder, {
      signal: this.#signal,
      onFound: (found) => this.#onProgress({ type: 'progress', step: 'reading', found }),
    });
    const extensions = await this.#account.immich.supportedExtensions(this.#signal);
    const items = files.filter(({ filename }) => extensions.has(extname(filename).toLowerCase()));
    return { items, ignored: files.length - items.length };
  }

  /** Starts the result, and returns the photos that can be uploaded. */
  #compare(items, ignored) {
    const notFound = items.filter((item) => !this.#account.immich.findOnSameDay(item));
    const { own = [], other = [] } = Object.groupBy(notFound, (item) => (this.#isOwn(item) ? 'own' : 'other'));
    this.result = {
      applied: this.#apply,
      total: items.length,
      ignored,
      present: items.length - notFound.length,
      uploaded: 0,
      uploadedLive: 0,
      remaining: own.length,
      remainingBytes: own.reduce((sum, { filesize }) => sum + Number(filesize), 0),
      failed: other.map((item) => this.#describeFailure(item, { code: 'other-owner' })),
    };
    return own;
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
