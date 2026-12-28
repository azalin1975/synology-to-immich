const TIME_TOLERANCE = 2; // seconds

// macOS stores accents differently (NFD), so names are normalized before comparing
const normalizeName = (name) => name.normalize('NFC').toLowerCase();

/** Recognizes Synology photos among the Immich photos that were added to it. */
export class PhotoIndex {
  #ids = new Set();
  #bySize = new Map();
  #byName = new Map();

  /** Adds an Immich photo. Adding the same photo again does nothing. */
  add({ id, originalFileName, localDateTime, exifInfo }) {
    if (this.#ids.has(id)) {
      return;
    }
    this.#ids.add(id);

    const entry = { id, time: Date.parse(localDateTime) / 1000 };
    const name = normalizeName(originalFileName);
    const addTo = (map, key) => map.set(key, [...map.get(key) ?? [], entry]);
    addTo(this.#byName, name);
    if (exifInfo?.fileSizeInByte != null) {
      addTo(this.#bySize, `${name}|${exifInfo.fileSizeInByte}`);
    }
  }

  /** Finds the id of a Synology photo by name and size, or else by name and capture time. */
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
}
