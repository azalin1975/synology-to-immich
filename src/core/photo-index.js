const TIME_TOLERANCE = 2; // seconds
const DAY = 86_400; // covers time zones, for photos that do not say in which one they were taken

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

  /** Whether there is any photo with this name, regardless of size and time. */
  hasName({ filename }) {
    return this.#byName.has(normalizeName(filename));
  }

  /** Finds the id of a Synology photo by name and size, or else by name and capture time. */
  find(item) {
    const name = normalizeName(item.filename);
    const sameSize = this.#bySize.get(`${name}|${item.filesize}`);
    if (sameSize?.length === 1) {
      return sameSize[0].id;
    }
    return this.#onlyOneNear(item, sameSize ?? this.#byName.get(name), TIME_TOLERANCE);
  }

  /** Like find, but a photo with the same name and size must also be from about the same day. */
  findOnSameDay(item) {
    const name = normalizeName(item.filename);
    return this.#onlyOneNear(item, this.#bySize.get(`${name}|${item.filesize}`), DAY)
      ?? this.#onlyOneNear(item, this.#byName.get(name), TIME_TOLERANCE);
  }

  /** The id of the only photo that was taken at most this many seconds earlier or later, or else null. */
  #onlyOneNear(item, photos = [], seconds) {
    // Synology stores local wall-clock time as if it were UTC, like localDateTime
    const near = photos.filter(({ time }) => Math.abs(time - Number(item.time)) <= seconds);
    return near.length === 1 ? near[0].id : null;
  }
}
