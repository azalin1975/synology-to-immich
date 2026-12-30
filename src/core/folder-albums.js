/** The Immich albums of one account that belong to folders. A folder belongs to the album with its name. */
export class FolderAlbums {
  #immich;
  #signal;
  #albums = new Map(); // name => [{ id, assetIds }], because Immich allows the same name twice

  constructor({ immich, signal }) {
    this.#immich = immich;
    this.#signal = signal;
  }

  /** @param onLoaded receives how many of the names were handled so far */
  async load(names, onLoaded = () => {}) {
    const owned = Map.groupBy(await this.#immich.ownedAlbums(this.#signal), ({ albumName }) => albumName.normalize('NFC'));
    for (const [index, name] of [...names].entries()) {
      onLoaded(index);
      const albums = [];
      for (const { id } of owned.get(name) ?? []) {
        albums.push({ id, assetIds: await this.#immich.albumAssetIds(id, this.#signal) });
      }
      this.#albums.set(name, albums);
    }
  }

  exists(name) {
    return this.#albums.get(name).length > 0;
  }

  has(name, assetId) {
    return this.#albums.get(name).some(({ assetIds }) => assetIds.has(assetId));
  }

  /**
   * Adds photos to the album, and creates it when it does not exist.
   * @param folderAssetIds all photos of the folder, to choose between albums with the same name
   * @returns the number of photos that were added
   */
  async add(name, assetIds, folderAssetIds) {
    const album = this.#bestMatch(name, folderAssetIds) ?? await this.#create(name);
    const { added } = await this.#immich.addToAlbum(album.id, assetIds, { signal: this.#signal });
    album.assetIds = await this.#immich.albumAssetIds(album.id, this.#signal);
    return added;
  }

  #bestMatch(name, folderAssetIds) {
    const overlap = ({ assetIds }) => folderAssetIds.filter((id) => assetIds.has(id)).length;
    return this.#albums.get(name).toSorted((a, b) => overlap(b) - overlap(a))[0];
  }

  async #create(name) {
    const { id } = await this.#immich.createAlbum(name, []);
    const album = { id, assetIds: new Set() };
    this.#albums.get(name).push(album);
    return album;
  }
}
