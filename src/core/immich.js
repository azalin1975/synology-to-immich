const ADD_CHUNK_SIZE = 500;
const TIME_TOLERANCE = 2; // seconds

// macOS stores accents differently (NFD), so names are normalized before comparing
const normalizeName = (name) => name.normalize('NFC').toLowerCase();

/** Immich account of one person, with an index of the photos that were loaded from it. */
export class Immich {
  id = null;
  profile = null;
  #http;
  #url;
  #apiKey;
  #loading = null;
  #searchedNames = new Set();
  #indexed = new Set(); // photo ids
  #bySize = new Map();
  #byName = new Map();

  constructor({ http, url, apiKey }) {
    this.#http = http;
    this.#url = url;
    this.#apiKey = apiKey;
  }

  async connect(signal) {
    this.profile = await this.#request('GET', '/users/me', { signal });
    this.id = this.profile.id;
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
    for await (const asset of this.#search({ albumIds: [albumId] }, signal)) {
      ids.add(asset.id);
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

  async addToAlbum(albumId, assetIds, signal) {
    const count = { added: 0, present: 0, failed: 0 };
    for (let i = 0; i < assetIds.length; i += ADD_CHUNK_SIZE) {
      const ids = assetIds.slice(i, i + ADD_CHUNK_SIZE);
      for (const result of await this.#request('PUT', `/albums/${albumId}/assets`, { body: { ids }, signal })) {
        const outcome = result.success ? 'added' : result.error === 'duplicate' ? 'present' : 'failed';
        count[outcome]++;
      }
    }
    return count;
  }

  /** Loads the photos of these periods. Only does something the first time. */
  load(periods, signal) {
    this.#loading ??= Promise.all(periods.map(({ start, end }) => this.#index({
      takenAfter: new Date(start * 1000).toISOString(),
      takenBefore: new Date(end * 1000).toISOString(),
    }, signal)));
    return this.#loading;
  }

  /** For photos that have another date in Immich than in Synology. */
  async findByName(item, signal) {
    const originalFileName = item.filename.normalize('NFC');
    if (!this.#searchedNames.has(originalFileName)) {
      await this.#index({ originalFileName }, signal);
      this.#searchedNames.add(originalFileName);
    }
    return this.find(item);
  }

  /** Finds a loaded photo by name and size, or else by name and capture time. */
  find(item) {
    const name = normalizeName(item.filename);
    const sameSize = this.#bySize.get(`${name}|${item.filesize}`);
    if (sameSize?.length === 1) {
      return sameSize[0].id;
    }
    // Synology stores local wall-clock time as if it were UTC, like localDateTime
    const sameTime = (sameSize ?? this.#byName.get(name) ?? [])
      .filter(({ time }) => Math.abs(time - Number(item.time)) <= TIME_TOLERANCE);
    return sameTime.length === 1 ? sameTime[0].id : null;
  }

  async findByChecksum(checksum, signal) {
    const { results: [result] } = await this.#request('POST', '/assets/bulk-upload-check', {
      body: { assets: [{ id: 'check', checksum }] },
      signal,
    });
    return result.isTrashed ? null : result.assetId ?? null;
  }

  async *#search(filter, signal) {
    let page = 1;
    while (page) {
      const { assets } = await this.#request('POST', '/search/metadata', {
        body: { ...filter, page, size: 1000 },
        signal,
      });
      yield* assets.items.filter(({ isTrashed }) => !isTrashed);
      page = Number(assets.nextPage ?? 0);
    }
  }

  async #index(filter, signal) {
    for await (const asset of this.#search({ ...filter, withExif: true }, signal)) {
      // Search results also contain photos of partners
      if (asset.ownerId === this.id && !this.#indexed.has(asset.id)) {
        this.#indexed.add(asset.id);
        this.#addToIndex(asset);
      }
    }
  }

  #addToIndex({ id, originalFileName, localDateTime, exifInfo }) {
    const entry = { id, time: Date.parse(localDateTime) / 1000 };
    const name = normalizeName(originalFileName);
    const add = (map, key) => map.set(key, [...map.get(key) ?? [], entry]);
    add(this.#byName, name);
    if (exifInfo?.fileSizeInByte != null) {
      add(this.#bySize, `${name}|${exifInfo.fileSizeInByte}`);
    }
  }

  #request(method, path, { body, signal, retry } = {}) {
    return this.#http.json(method, `${this.#url}/api${path}`, {
      headers: {
        Accept: 'application/json',
        'x-api-key': this.#apiKey,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body && JSON.stringify(body),
      signal,
      retry,
    });
  }
}
