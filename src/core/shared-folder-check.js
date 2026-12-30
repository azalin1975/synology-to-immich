import { dirname, extname } from 'node:path';
import { FolderAlbums } from './folder-albums.js';
import { MissingExplainer } from './missing-explainer.js';
import { PhotoChecksums } from './photo-checksums.js';
import { albumNameOf } from './shared-folder.js';

const nameAndSize = ({ filename, filesize }) => `${filename.normalize('NFC').toLowerCase()}|${filesize}`;

/**
 * Finds out for every file in a shared folder whether it is in one Immich account.
 * It changes nothing. The owner may empty the folder afterwards, so nothing is left
 * out silently: files and folders that cannot be checked are part of the result.
 *
 * Returns { folders, albums, unreadable, skipped }:
 * - folders: [{ path, albumName, files }], with files as { item, assetId, reason }. AssetId is null
 *   when the file is not in Immich, and then reason tells why, as described in MissingExplainer.
 * - albums: FolderAlbums with the albums of these folders
 * - unreadable: [{ path, code }] of folders that Synology does not show
 * - skipped: number of thumbnails that Synology made
 */
export class SharedFolderCheck {
  #synology;
  #immich;
  #account;
  #folder;
  #photoChecksums;
  #compareContent;
  #signal;
  #onProgress;
  #explainer = null; // after connecting
  #extensions = null; // after connecting
  #copies = new Map(); // name and size => number of files in the folder

  /**
   * @param account { id, name, immich } of the person who owns the photos in the folder
   * @param checksums see Migration
   * @param compareContent whether to download every file, to be certain that exactly this file is in Immich
   */
  constructor({ synology, account, folder, checksums = new Map(), compareContent = false, signal, onProgress = () => {} }) {
    this.#synology = synology;
    this.#account = account;
    this.#immich = account.immich;
    this.#folder = folder;
    this.#photoChecksums = new PhotoChecksums({ synology, known: checksums, signal });
    this.#compareContent = compareContent;
    this.#signal = signal;
    this.#onProgress = onProgress;
  }

  async run() {
    await this.#connect();
    const { items, unreadable, skipped } = await this.#readFolder();
    this.#onProgress({ type: 'progress', step: 'loading' });
    await this.#immich.loadAll(this.#signal);
    await this.#immich.loadTrash(this.#signal);

    const folders = await this.#compare(items);
    return { folders, albums: await this.#loadAlbums(folders), unreadable, skipped };
  }

  async #connect() {
    this.#onProgress({ type: 'progress', step: 'connecting' });
    await this.#immich.connect(this.#signal);
    this.#extensions = await this.#immich.supportedExtensions(this.#signal);
    this.#explainer = new MissingExplainer({
      people: [this.#account],
      extensions: this.#extensions,
      contentCompared: this.#compareContent,
      signal: this.#signal,
    });
  }

  async #readFolder() {
    const unreadable = [];
    let skipped = 0;
    this.#onProgress({ type: 'progress', step: 'reading' });
    const items = await this.#synology.folderItems(this.#folder, {
      signal: this.#signal,
      onFound: (found) => this.#onProgress({ type: 'progress', step: 'reading', found }),
      onSkipped: () => {
        skipped++;
      },
      onUnreadable: (path, code) => unreadable.push({ path, code }),
    });
    return { items, unreadable, skipped };
  }

  /** Returns the folders, sorted by path. */
  async #compare(items) {
    for (const item of items) {
      const key = nameAndSize(item);
      this.#copies.set(key, (this.#copies.get(key) ?? 0) + 1);
    }
    const folders = new Map();
    for (const [index, item] of items.entries()) {
      this.#signal?.throwIfAborted();
      const report = (file) => this.#onProgress({ type: 'progress', step: 'comparing', done: index, total: items.length, file });
      report();
      const path = dirname(item.path);
      if (!folders.has(path)) {
        folders.set(path, { path, albumName: albumNameOf(path), files: [] });
      }
      folders.get(path).files.push(await this.#locate(item, (bytes) => {
        report({ name: item.filename, done: bytes, size: Number(item.filesize) });
      }));
    }
    return [...folders.values()].sort((a, b) => a.path.localeCompare(b.path, 'nl', { numeric: true }));
  }

  async #locate(item, onRead) {
    const isSupported = this.#extensions.has(extname(item.filename).toLowerCase());
    const checksum = this.#compareContent && isSupported
      ? await this.#photoChecksums.of(item, null, onRead)
      : this.#photoChecksums.known(item);
    const assetId = await this.#find(item, checksum);
    const reason = assetId
      ? null
      : await this.#explainer.explain({ item, person: this.#account, ownerIsCertain: true, checksum });
    return { item, assetId, reason };
  }

  /** The checksum decides when it is known. Names are only used when nothing was compared. */
  async #find(item, checksum) {
    if (checksum) {
      return this.#immich.findByChecksum(checksum, this.#signal);
    }
    if (this.#compareContent) {
      return null;
    }
    // Copying a file often changes its date. Without the date, two files that only
    // look the same could both be taken for the one that is in Immich
    const isOnlyOne = this.#copies.get(nameAndSize(item)) === 1;
    return this.#immich.findOnSameDay(item) ?? (isOnlyOne ? this.#immich.find(item) : null);
  }

  async #loadAlbums(folders) {
    const albums = new FolderAlbums({ immich: this.#immich, signal: this.#signal });
    const names = new Set(folders.map(({ albumName }) => albumName).filter(Boolean));
    await albums.load(names, (done) => this.#onProgress({ type: 'progress', step: 'albums', done, total: names.size }));
    return albums;
  }
}
