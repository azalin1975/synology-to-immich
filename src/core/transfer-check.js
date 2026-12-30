import { dirname } from 'node:path';
import { AppError } from './app-error.js';
import { connectAccounts } from './connect-accounts.js';
import { findExistingAlbum } from './find-existing-album.js';
import { folderPhotos } from './folder-photos.js';
import { MissingExplainer } from './missing-explainer.js';
import { PhotoChecksums } from './photo-checksums.js';
import { PhotoFinder } from './photo-finder.js';

// These say something about one album or folder. The rest can still be checked
const PART_ERRORS = ['synology-api', 'folder-not-found', 'folder-no-access'];

/**
 * Checks whether the albums, the Personal Space and the Moments folder of one person
 * are completely in Immich. It only reads, and only downloads photos when compareContent
 * is true. See Migration for people, links, checksums and the progress events. This also sends
 * { type: 'check-part', part, name, done, total }, where part is 'album', 'space' or 'moments'.
 *
 * The report is { contentCompared, albums, space, moments }. Albums is a list, and moments
 * is null when no folder was given. Every part has a name and either an error, or:
 * - total: number of photos in Synology
 * - problems: photos that are not completely in place, as { filename, folder, personId, taken, reason }
 * - exists: for an album, whether it is in Immich
 * - ignored: for Moments, the number of files that are not a photo or video
 */
export class TransferCheck {
  #synology;
  #personId;
  #people;
  #account;
  #links;
  #momentsFolder;
  #compareContent;
  #signal;
  #onProgress;
  #photoFinder;
  #photoChecksums;
  #explainer = null; // after connecting

  constructor({ synology, personId, people, sharedSpacePerson, links, checksums = new Map(), momentsFolder = null, compareContent = false, signal, onProgress = () => {} }) {
    this.#synology = synology;
    this.#personId = personId;
    this.#people = people;
    this.#account = people.find(({ synologyUsers }) => synologyUsers.some(({ id }) => id === personId));
    this.#links = links;
    this.#momentsFolder = momentsFolder;
    this.#compareContent = compareContent;
    this.#signal = signal;
    this.#onProgress = onProgress;
    this.#photoFinder = new PhotoFinder({
      synology, albumOwner: this.#account, people, sharedSpacePerson, checksums, compareContent, signal, onProgress,
    });
    this.#photoChecksums = new PhotoChecksums({ synology, known: checksums, signal });
  }

  async run() {
    this.#onProgress({ type: 'progress', step: 'connecting' });
    await connectAccounts(this.#people, this.#signal);
    await this.#loadLibraries();
    this.#explainer = new MissingExplainer({
      people: this.#people,
      extensions: await this.#account.immich.supportedExtensions(this.#signal),
      contentCompared: this.#compareContent,
      signal: this.#signal,
    });

    const albums = await this.#synology.ownAlbums(this.#signal);
    const total = albums.length + (this.#momentsFolder ? 2 : 1);
    const report = { contentCompared: this.#compareContent, albums: await this.#checkAlbums(albums, total) };
    this.#startPart({ part: 'space', name: null, done: albums.length, total });
    report.space = await this.#attempt(null, () => this.#checkSpace());
    report.moments = null;
    if (this.#momentsFolder) {
      this.#startPart({ part: 'moments', name: this.#momentsFolder, done: albums.length + 1, total });
      report.moments = await this.#attempt(this.#momentsFolder, () => this.#checkMoments());
    }
    return report;
  }

  /** Everybody's photos, because albums contain photos of several people. */
  async #loadLibraries() {
    let done = 0;
    const report = () => this.#onProgress({ type: 'progress', step: 'loading', done, total: this.#people.length });
    report();
    await Promise.all(this.#people.map(async ({ immich }) => {
      await immich.loadAll(this.#signal);
      await immich.loadTrash(this.#signal);
      done++;
      report();
    }));
  }

  async #checkAlbums(albums, total) {
    const items = await this.#readAlbums(albums);
    await this.#photoFinder.prepare([...items.values()].flatMap((result) => result.items ?? []));
    const ownedAlbums = await this.#account.immich.ownedAlbums(this.#signal);

    const results = [];
    for (const [index, album] of albums.entries()) {
      this.#startPart({ part: 'album', name: album.name, done: index, total });
      const { items: photos, error } = items.get(album.id);
      if (error) {
        results.push({ name: album.name, error });
        continue;
      }
      const existing = findExistingAlbum({
        name: album.name,
        linkKey: `${this.#personId}:${album.id}`,
        uniqueName: albums.filter(({ name }) => name === album.name).length === 1,
        ownedAlbums,
        links: this.#links,
      });
      results.push(await this.#checkAlbum(album, photos, existing));
    }
    return results;
  }

  /** Returns { items } or { error } per album id. */
  async #readAlbums(albums) {
    const result = new Map();
    for (const [index, { id, name }] of albums.entries()) {
      this.#onProgress({ type: 'progress', step: 'reading', done: index, total: albums.length });
      result.set(id, await this.#attempt(name, async () => ({ items: await this.#synology.items(id, this.#signal) })));
    }
    return result;
  }

  async #checkAlbum(album, items, existing) {
    const inAlbum = existing ? await this.#account.immich.albumAssetIds(existing, this.#signal) : new Set();
    const { matches, missing } = await this.#photoFinder.findAll(album, items);
    const code = existing ? 'not-in-album' : 'album-missing';
    const problems = matches
      .filter(({ assetId }) => !inAlbum.has(assetId))
      .map(({ item, person }) => this.#describe(item, person, { code }));
    for (const photo of missing) {
      problems.push(this.#describe(photo.item, photo.person, await this.#explainer.explain(photo)));
    }
    return { name: album.name, total: items.length, exists: existing !== null, problems };
  }

  async #checkSpace() {
    const items = await this.#synology.spaceItems(this.#signal);
    const problems = await this.#findProblems(items);
    await this.#addFolderNames(problems);
    return { name: null, total: items.length, problems };
  }

  async #checkMoments() {
    const { items, ignored } = await folderPhotos({
      synology: this.#synology,
      immich: this.#account.immich,
      folder: this.#momentsFolder,
      signal: this.#signal,
      onProgress: this.#onProgress,
    });
    return { name: this.#momentsFolder, total: items.length, ignored, problems: await this.#findProblems(items) };
  }

  /** Compares photos that should all be in the library of this person. */
  async #findProblems(items) {
    const problems = [];
    for (const [index, item] of items.entries()) {
      this.#signal?.throwIfAborted();
      const report = (file) => this.#onProgress({ type: 'progress', step: 'comparing', done: index, total: items.length, file });
      report();
      const reason = await this.#problemWith(item, (bytes) => {
        report({ name: item.filename, done: bytes, size: Number(item.filesize) });
      });
      if (reason) {
        problems.push(this.#describe(item, this.#account, reason));
      }
    }
    return problems;
  }

  /** Returns the reason why a photo is not completely in the library, or null when it is. */
  async #problemWith(item, onRead) {
    const { immich } = this.#account;
    const isOwn = Number(item.owner_user_id) === this.#synology.userId;
    let assetId = immich.findOnSameDay(item);
    let checksum = null;
    if (!assetId && isOwn) {
      checksum = this.#compareContent
        ? await this.#photoChecksums.of(item, null, onRead)
        : this.#photoChecksums.known(item);
      assetId = checksum && await immich.findByChecksum(checksum, this.#signal);
    }
    if (assetId) {
      return item.type === 'live' && !immich.hasLiveVideo(assetId) ? { code: 'live-video' } : null;
    }
    return isOwn
      ? this.#explainer.explain({ item, person: this.#account, ownerIsCertain: true, checksum })
      : { code: 'other-owner' };
  }

  #describe(item, person, reason) {
    return {
      filename: item.filename,
      folder: item.path ? dirname(item.path) : null,
      folderId: item.folder_id ?? null,
      personId: person?.id ?? null,
      taken: Number(item.time) || null,
      reason,
    };
  }

  /** Synology Photos only gives the number of a folder with a photo. */
  async #addFolderNames(problems) {
    const names = new Map();
    const ids = new Set(problems.map(({ folderId }) => folderId).filter((id) => id !== null));
    for (const id of ids) {
      this.#onProgress({ type: 'progress', step: 'reading', done: names.size, total: ids.size });
      names.set(id, await this.#synology.folderName(id, this.#signal));
    }
    for (const problem of problems) {
      problem.folder = names.get(problem.folderId) ?? null;
    }
  }

  /** Runs a task for one part. A problem with only that part becomes its result. */
  async #attempt(name, task) {
    try {
      return await task();
    } catch (error) {
      if (!(error instanceof AppError) || !PART_ERRORS.includes(error.code)) {
        throw error;
      }
      return { name, error: { code: error.code, details: error.details } };
    }
  }

  #startPart(event) {
    this.#signal?.throwIfAborted();
    this.#onProgress({ type: 'check-part', ...event });
  }
}
