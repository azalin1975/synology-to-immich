import { periodsOf } from './periods.js';
import { SHARED_SPACE_OWNER } from './synology.js';

const ownerIdOf = (item) => Number(item.owner_user_id);

/**
 * Finds out in whose Immich account the photos of Synology albums are.
 * Call prepare with all photos first, then findAll for every album.
 * See Migration for the meaning of people and checksums.
 */
export class PhotoFinder {
  #synology;
  #albumOwner;
  #people;
  #checksums;
  #signal;
  #onProgress;
  #periods = [];
  #personByOwner = new Map(); // Synology user id => person
  #guessedOwners = new Set(); // Synology user ids

  constructor({ synology, albumOwner, people, sharedSpacePerson, checksums, signal, onProgress }) {
    this.#synology = synology;
    this.#albumOwner = albumOwner;
    this.#people = people;
    this.#checksums = checksums;
    this.#signal = signal;
    this.#onProgress = onProgress;
    for (const person of people) {
      for (const { synologyUserId } of person.synologyUsers.filter((user) => user.synologyUserId)) {
        this.#personByOwner.set(synologyUserId, person);
      }
    }
    if (sharedSpacePerson) {
      this.#personByOwner.set(SHARED_SPACE_OWNER, sharedSpacePerson);
    }
  }

  /** Loads only the periods of these photos, and only from people who are known to have some. */
  async prepare(items) {
    this.#periods = periodsOf(items.map(({ time }) => Number(time)));
    const owners = [...new Set(items.map(ownerIdOf))];
    const everybodyKnown = owners.every((ownerId) => this.#personByOwner.has(ownerId));

    await this.#load(everybodyKnown
      ? [...new Set(owners.map((ownerId) => this.#personByOwner.get(ownerId)))]
      : this.#people);
    if (!everybodyKnown) {
      this.#recognizeOwners(items);
    }
  }

  /**
   * Returns the photo ids that were found per person, and the missing photos as
   * { item, person, ownerIsCertain, checksum }. Person and checksum are null when unknown.
   */
  async findAll(album, items) {
    const found = new Map(); // person => Set of photo ids
    const missing = [];
    for (const [index, item] of items.entries()) {
      const report = (file) => this.#onProgress({
        type: 'progress', step: 'comparing', albumId: album.id, done: index, total: items.length, file,
      });
      report();
      const { person, assetId, checksum } = await this.#locate(album, item, (bytes) => {
        report({ name: item.filename, done: bytes, size: Number(item.filesize) });
      });
      if (assetId) {
        found.set(person, (found.get(person) ?? new Set()).add(assetId));
      } else {
        const ownerId = ownerIdOf(item);
        missing.push({
          item,
          person: this.#personByOwner.get(ownerId) ?? null,
          ownerIsCertain: this.#personByOwner.has(ownerId) && !this.#guessedOwners.has(ownerId),
          checksum,
        });
      }
    }
    return { found, missing };
  }

  async #load(people) {
    const total = people.length * this.#periods.length;
    let done = 0;
    const report = () => this.#onProgress({ type: 'progress', step: 'loading', done, total });
    report();
    const onPeriod = () => {
      done++;
      report();
    };
    await Promise.all(people.map(({ immich }) => immich.load(this.#periods, { signal: this.#signal, onPeriod })));
  }

  /**
   * People who never logged in to Synology are only known by a number.
   * Their account is the one that holds most of their photos.
   */
  #recognizeOwners(items) {
    for (const [ownerId, photos] of Map.groupBy(items, ownerIdOf)) {
      if (this.#personByOwner.has(ownerId)) {
        continue;
      }
      const [first, second] = this.#people
        .map((person) => ({ person, count: photos.filter((item) => person.immich.find(item)).length }))
        .sort((a, b) => b.count - a.count);
      if (first.count > (second?.count ?? 0)) {
        this.#personByOwner.set(ownerId, first.person);
        this.#guessedOwners.add(ownerId);
      }
    }
  }

  /**
   * Tries the ways to recognize a photo from fast to slow. Returns { person, assetId } or { checksum }.
   * @param onRead receives the number of bytes read, when the photo has to be downloaded
   */
  async #locate(album, item, onRead) {
    const byIndex = await this.#searchPeople(item, async (immich) => {
      await immich.load(this.#periods, { signal: this.#signal });
      return immich.find(item);
    });
    if (byIndex) {
      return byIndex;
    }
    const byName = await this.#searchPeople(item, (immich) => immich.findByName(item, this.#signal));
    if (byName) {
      return byName;
    }
    const checksum = await this.#checksum(album, item, onRead);
    const byChecksum = checksum
      && await this.#searchPeople(item, (immich) => immich.findByChecksum(checksum, this.#signal));
    return byChecksum || { checksum };
  }

  /** Asks the photo's own account first, then the album owner, then everybody else. */
  async #searchPeople(item, find) {
    const expected = this.#personByOwner.get(ownerIdOf(item));
    const order = new Set([expected, this.#albumOwner, ...this.#people].filter(Boolean));
    for (const person of order) {
      const assetId = await find(person.immich);
      if (assetId) {
        return { person, assetId };
      }
    }
    return null;
  }

  async #checksum(album, item, onRead) {
    const key = `${item.id}|${item.filesize}|${item.indexed_time}`;
    if (!this.#checksums.has(key)) {
      onRead(0);
      const sha1 = await this.#synology.checksum(item, album.id, { signal: this.#signal, onRead });
      if (!sha1) {
        return null;
      }
      this.#checksums.set(key, sha1);
    }
    return this.#checksums.get(key);
  }
}
