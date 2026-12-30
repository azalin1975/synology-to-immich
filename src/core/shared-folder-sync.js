import { SharedFolderCheck } from './shared-folder-check.js';

const CAN_BE_UPLOADED = ['not-copied', 'same-name']; // Immich recognizes a file that it already has

/**
 * Checks whether a shared folder is completely in Immich and, when apply is true, uploads
 * what is missing and adds it to the album of its folder. Running it again only adds
 * what is missing. Photos are never changed or deleted.
 *
 * Also sends { type: 'folder-start', folder, done, total } before every folder that has to be completed.
 * See Migration for the other progress events.
 */
export class SharedFolderSync {
  #check;
  #account;
  #folder;
  #photoUploader;
  #compareContent;
  #apply;
  #completeAlbums;
  #signal;
  #onProgress;
  #state = null; // the result of the check, updated while photos are uploaded
  #uploaded = 0;
  #addedToAlbums = 0;

  /**
   * See SharedFolderCheck for the other parameters.
   * @param photoUploader has to fill the same checksums
   * @param completeAlbums whether to add photos that were already in Immich to the album of their folder as well
   */
  constructor({ synology, account, folder, photoUploader, checksums, compareContent = false, apply, completeAlbums = false, signal, onProgress = () => {} }) {
    this.#check = new SharedFolderCheck({ synology, account, folder, checksums, compareContent, signal, onProgress });
    this.#account = account;
    this.#folder = folder;
    this.#photoUploader = photoUploader;
    this.#compareContent = compareContent;
    this.#apply = apply;
    this.#completeAlbums = completeAlbums;
    this.#signal = signal;
    this.#onProgress = onProgress;
  }

  async run() {
    this.#state = await this.#check.run();
    if (this.#apply) {
      await this.#complete();
    }
    return this.report;
  }

  /**
   * The situation now, also when the run is interrupted. Null until the check has finished.
   * Folders is a list with for every folder its name and either an error, or:
   * - total: number of files in Synology
   * - album: name of its album, or null for files that need none
   * - albumExists
   * - problems: files that are not completely in place, as { filename, folder, personId, taken, reason }
   * ToUpload and toUploadBytes are about the files that can still be uploaded.
   */
  get report() {
    if (!this.#state) {
      return null;
    }
    const { folders, unreadable, skipped } = this.#state;
    const toUpload = folders.flatMap(({ files }) => files.filter(canBeUploaded));
    return {
      folder: this.#folder,
      contentCompared: this.#compareContent,
      applied: this.#apply,
      uploaded: this.#uploaded,
      addedToAlbums: this.#addedToAlbums,
      toUpload: toUpload.length,
      toUploadBytes: toUpload.reduce((sum, { item }) => sum + Number(item.filesize), 0),
      skipped,
      folders: [
        ...unreadable.map(({ path, code }) => ({ name: path, error: { code, details: { folder: path } } })),
        ...folders.map((folder) => this.#describe(folder)),
      ],
    };
  }

  #describe(folder) {
    return {
      name: folder.path,
      total: folder.files.length,
      album: folder.albumName,
      albumExists: folder.albumName !== null && this.#state.albums.exists(folder.albumName),
      problems: folder.files
        .map((file) => ({ file, reason: file.reason ?? this.#albumProblem(folder, file) }))
        .filter(({ reason }) => reason)
        .map(({ file: { item }, reason }) => ({
          filename: item.filename,
          folder: null, // the same for the whole part
          personId: this.#account.id,
          taken: Number(item.time) || null,
          reason,
        })),
    };
  }

  /** Why a file that is in Immich is not in the album of its folder, or null when that is in order. */
  #albumProblem({ albumName }, { assetId }) {
    const { albums } = this.#state;
    // Immich keeps the video of a Live Photo out of albums, because the photo is in there
    if (albumName === null || this.#account.immich.isHidden(assetId) || albums.has(albumName, assetId)) {
      return null;
    }
    return { code: albums.exists(albumName) ? 'not-in-album' : 'album-missing' };
  }

  async #complete() {
    const incomplete = this.#state.folders.filter((folder) =>
      folder.files.some(canBeUploaded) || (this.#completeAlbums && this.#notInAlbum(folder).length > 0));
    for (const [index, folder] of incomplete.entries()) {
      this.#signal?.throwIfAborted();
      this.#onProgress({ type: 'folder-start', folder: folder.path, done: index, total: incomplete.length });
      // Albums are completed per folder, so an interrupted run leaves few photos without their album
      const before = new Set(this.#notInAlbum(folder));
      await this.#upload(folder.files.filter(canBeUploaded));
      const toAdd = this.#notInAlbum(folder).filter((assetId) => this.#completeAlbums || !before.has(assetId));
      await this.#addToAlbum(folder, toAdd);
    }
  }

  /** Ids of the photos that are in Immich, but not in the album of their folder. */
  #notInAlbum(folder) {
    const files = folder.files.filter((file) => file.assetId && this.#albumProblem(folder, file));
    return [...new Set(files.map(({ assetId }) => assetId))];
  }

  async #upload(files) {
    let failed = 0;
    for (const [index, file] of files.entries()) {
      this.#signal?.throwIfAborted();
      const { item } = file;
      const { assetId = null, isNew, reason = null } = await this.#photoUploader.uploadUnlessTrashed(
        { item, person: this.#account },
        {
          onRead: (bytes) => this.#onProgress({
            type: 'progress',
            step: 'uploading',
            done: index,
            total: files.length,
            failed,
            file: { name: item.filename, done: bytes, size: Number(item.filesize) },
          }),
        },
      );
      Object.assign(file, { assetId, reason });
      this.#uploaded += isNew ? 1 : 0;
      failed += reason ? 1 : 0;
    }
  }

  async #addToAlbum({ albumName, files }, assetIds) {
    if (assetIds.length === 0) {
      return;
    }
    this.#onProgress({ type: 'progress', step: 'adding', done: 0, total: assetIds.length });
    const all = files.map(({ assetId }) => assetId).filter(Boolean);
    this.#addedToAlbums += await this.#state.albums.add(albumName, assetIds, all);
  }
}

const canBeUploaded = ({ reason }) => CAN_BE_UPLOADED.includes(reason?.code);
