import { AppError } from './app-error.js';
import { multipartForm } from './multipart.js';
import { PhotoIndex } from './photo-index.js';

const ADD_CHUNK_SIZE = 500;
const ARCHIVED = { visibility: 'archive' }; // a search may leave these out unless they are asked for
const HIDDEN = { visibility: 'hidden' }; // videos of Live Photos that were uploaded as a separate file
const TRASH_CHUNK_SIZE = 500;

/** Immich account of one person, with an index of the photos that were loaded from it. */
export class Immich {
  id = null;
  profile = null;
  #http;
  #url;
  #apiKey;
  #loading = null;
  #searchedNames = new Set();
  #photos = new PhotoIndex();
  #trash = new PhotoIndex();
  #withLiveVideo = new Set(); // ids of the loaded Live Photos that have their video
  #hidden = new Set(); // ids of the loaded files that Immich only shows as part of a Live Photo
  #hasEverything = false; // whether all photos were loaded

  constructor({ http, url, apiKey }) {
    this.#http = http;
    this.#url = url;
    this.#apiKey = apiKey;
  }

  async connect(signal) {
    this.profile = await this.#request('GET', '/users/me', { signal });
    this.id = this.profile.id;
  }

  /** Extensions of the photos and videos that this server accepts, such as '.jpg'. */
  async supportedExtensions(signal) {
    const { image, video } = await this.#request('GET', '/server/media-types', { signal });
    return new Set([...image, ...video]);
  }

  ownedAlbums(signal) {
    return this.#request('GET', '/albums?isOwned=true', { signal });
  }

  album(id, signal) {
    return this.#request('GET', `/albums/${id}`, { signal });
  }

  /** Ids of all photos in an album, including those of other people. */
  async albumAssetIds(albumId, signal) {
    const ids = new Set();
    for (const visibility of [{}, ARCHIVED]) {
      for await (const asset of this.#search({ albumIds: [albumId], ...visibility }, signal)) {
        ids.add(asset.id);
      }
    }
    return ids;
  }

  createAlbum(albumName, albumUsers) {
    // Not repeated after a failure, because that could create the album twice
    return this.#request('POST', '/albums', { body: { albumName, albumUsers }, retry: false });
  }

  addMembers(albumId, albumUsers) {
    return this.#request('PUT', `/albums/${albumId}/users`, { body: { albumUsers } });
  }

  changeRole(albumId, userId, role) {
    return this.#request('PUT', `/albums/${albumId}/user/${userId}`, { body: { role } });
  }

  /** @param onProcessed receives how many of the photos have been handled so far */
  async addToAlbum(albumId, assetIds, { signal, onProcessed = () => {} } = {}) {
    const count = { added: 0, present: 0, failed: 0 };
    for (let i = 0; i < assetIds.length; i += ADD_CHUNK_SIZE) {
      const ids = assetIds.slice(i, i + ADD_CHUNK_SIZE);
      for (const result of await this.#request('PUT', `/albums/${albumId}/assets`, { body: { ids }, signal })) {
        const outcome = result.success ? 'added' : result.error === 'duplicate' ? 'present' : 'failed';
        count[outcome]++;
      }
      onProcessed(i + ids.length);
    }
    return count;
  }

  /**
   * Loads the photos of these periods. Only does something the first time.
   * @param onPeriod called after every period
   */
  load(periods, { signal, onPeriod = () => {} } = {}) {
    if (this.#hasEverything) {
      return Promise.resolve();
    }
    this.#loading ??= Promise.all(periods.map(async ({ start, end }) => {
      await this.#index({
        takenAfter: new Date(start * 1000).toISOString(),
        takenBefore: new Date(end * 1000).toISOString(),
      }, signal);
      onPeriod();
    }));
    return this.#loading;
  }

  /** Loads every photo in the account. Nothing has to be searched after that. */
  async loadAll(signal) {
    await this.#index({}, signal);
    await this.#index(ARCHIVED, signal);
    await this.#index(HIDDEN, signal);
    this.#hasEverything = true;
  }

  /** Loads the photos in the trash, for isInTrash. */
  async loadTrash(signal) {
    const filter = { withDeleted: true, trashedAfter: new Date(0).toISOString(), withExif: true };
    for await (const asset of this.#searchAll(filter, signal)) {
      if (asset.isTrashed && asset.ownerId === this.id) {
        this.#trash.add(asset);
      }
    }
  }

  /** For photos that have another date in Immich than in Synology. */
  async findByName(item, signal) {
    const originalFileName = item.filename.normalize('NFC');
    if (!this.#hasEverything && !this.#searchedNames.has(originalFileName)) {
      await this.#index({ originalFileName }, signal);
      this.#searchedNames.add(originalFileName);
    }
    return this.find(item);
  }

  /** Finds a photo among those that were loaded. */
  find(item) {
    return this.#photos.find(item);
  }

  /** Like find, but stricter. For a whole library, in which cameras use the same names again. */
  findOnSameDay(item) {
    return this.#photos.findOnSameDay(item);
  }

  /** Whether a photo with this name was loaded, perhaps with another size or date. */
  hasName(item) {
    return this.#photos.hasName(item);
  }

  /** Whether the photo is in the trash, as far as that was loaded. */
  isInTrash(item) {
    return this.#trash.findOnSameDay(item) !== null;
  }

  /** Whether a photo that was loaded is a Live Photo with its video. */
  hasLiveVideo(assetId) {
    return this.#withLiveVideo.has(assetId);
  }

  /** Whether a file that was loaded is only visible as the video of a Live Photo. */
  isHidden(assetId) {
    return this.#hidden.has(assetId);
  }

  async findByChecksum(checksum, signal) {
    const { assetId, isTrashed } = await this.#checkChecksum(checksum, signal);
    return isTrashed ? null : assetId ?? null;
  }

  async isTrashed(checksum, signal) {
    return Boolean((await this.#checkChecksum(checksum, signal)).isTrashed);
  }

  async isAssetTrashed(assetId, signal) {
    return Boolean((await this.#request('GET', `/assets/${assetId}`, { signal })).isTrashed);
  }

  /**
   * Adds a photo to the library of this person.
   * Can be repeated safely, because Immich recognizes a file that it already has.
   * @param photo { filename, taken, size, open }, where open returns the chunks of the file
   * @returns { assetId, isNew }
   */
  async upload({ filename, taken, size, open }, signal) {
    const { headers, body } = multipartForm({
      filename,
      fileCreatedAt: taken.toISOString(),
      fileModifiedAt: taken.toISOString(),
    }, { field: 'assetData', name: filename, size, open });
    const { id, status } = await this.#send('POST', '/assets', { headers, body, signal });
    return { assetId: id, isNew: status === 'created' };
  }

  /** Photos of this person with this text in their name, without those in the trash. */
  async ownAssetsByName(originalFileName, signal) {
    const assets = await Array.fromAsync(this.#search({ originalFileName, withExif: true }, signal));
    return assets.filter(({ ownerId }) => ownerId === this.id);
  }

  /** Whether the server keeps removed photos in the trash for a while. */
  async hasTrash(signal) {
    return (await this.#request('GET', '/server/features', { signal })).trash === true;
  }

  /**
   * Check hasTrash first: without the trash, Immich deletes these photos permanently.
   * @param onProcessed receives how many of the photos have been moved so far
   */
  async moveToTrash(ids, { signal, onProcessed = () => {} } = {}) {
    for (let i = 0; i < ids.length; i += TRASH_CHUNK_SIZE) {
      const chunk = ids.slice(i, i + TRASH_CHUNK_SIZE);
      try {
        await this.#request('DELETE', '/assets', { body: { ids: chunk, force: false }, signal });
      } catch (error) {
        throw error.details?.status === 403 ? new AppError('no-delete-permission') : error;
      }
      onProcessed(i + chunk.length);
    }
  }

  async #checkChecksum(checksum, signal) {
    const { results: [result] } = await this.#request('POST', '/assets/bulk-upload-check', {
      body: { assets: [{ id: 'check', checksum }] },
      signal,
    });
    return result;
  }

  /** Photos that are not in the trash. */
  async *#search(filter, signal) {
    for await (const asset of this.#searchAll(filter, signal)) {
      if (!asset.isTrashed) {
        yield asset;
      }
    }
  }

  async *#searchAll(filter, signal) {
    let page = 1;
    while (page) {
      const { assets } = await this.#request('POST', '/search/metadata', {
        body: { ...filter, page, size: 1000 },
        signal,
      });
      yield* assets.items;
      page = Number(assets.nextPage ?? 0);
    }
  }

  async #index(filter, signal) {
    for await (const asset of this.#search({ ...filter, withExif: true }, signal)) {
      // Search results also contain photos of partners
      if (asset.ownerId === this.id) {
        this.#photos.add(asset);
        if (asset.livePhotoVideoId) {
          this.#withLiveVideo.add(asset.id);
        }
        if (filter.visibility === HIDDEN.visibility) {
          this.#hidden.add(asset.id);
        }
      }
    }
  }

  #request(method, path, { body, signal, retry } = {}) {
    return this.#send(method, path, {
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
      signal,
      retry,
    });
  }

  #send(method, path, { headers, ...options }) {
    return this.#http.json(method, `${this.#url}/api${path}`, {
      headers: { Accept: 'application/json', 'x-api-key': this.#apiKey, ...headers },
      ...options,
    });
  }
}
