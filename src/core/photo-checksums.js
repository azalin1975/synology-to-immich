/** SHA-1 checksums of original files in Synology. Remembers them, because every file has to be downloaded. */
export class PhotoChecksums {
  #synology;
  #known;
  #signal;

  /** @param known Map that is filled, so a next run can use it as well */
  constructor({ synology, known, signal }) {
    this.#synology = synology;
    this.#known = known;
    this.#signal = signal;
  }

  /**
   * Returns null when the file cannot be downloaded.
   * @param albumId null for a photo that is not from an album
   * @param onRead receives the number of bytes read so far, when the file is downloaded
   */
  async of(item, albumId, onRead) {
    const key = `${item.path ?? item.id}|${item.filesize}|${item.indexed_time ?? item.time}`;
    if (!this.#known.has(key)) {
      onRead(0);
      const sha1 = await this.#synology.checksum(item, albumId, { signal: this.#signal, onRead });
      if (!sha1) {
        return null;
      }
      this.#known.set(key, sha1);
    }
    return this.#known.get(key);
  }
}
