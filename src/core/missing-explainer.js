import { extname } from 'node:path';

/** Finds out why photos are not in Immich, without changing anything. */
export class MissingExplainer {
  #people;
  #extensions;
  #contentCompared;
  #signal;

  /**
   * @param people as described in Migration, with all their photos and trash loaded
   * @param extensions of the files that Immich accepts
   * @param contentCompared whether the photos were also searched by checksum
   */
  constructor({ people, extensions, contentCompared, signal }) {
    this.#people = people;
    this.#extensions = extensions;
    this.#contentCompared = contentCompared;
    this.#signal = signal;
  }

  /**
   * Returns the reason as { code }, sometimes with details. Missing photos are described by PhotoFinder.
   * The most specific reason comes first, because only one is shown.
   */
  async explain({ item, person, ownerIsCertain, checksum }) {
    const extension = extname(item.filename).toLowerCase();
    if (!this.#extensions.has(extension)) {
      return { code: 'unsupported', extension };
    }
    if (person && await this.#isTrashed(person, item, checksum)) {
      return { code: 'trashed' };
    }
    if (!person || !ownerIsCertain) {
      return { code: 'owner-unknown' };
    }
    if (this.#contentCompared && !checksum) {
      return { code: 'not-downloadable' };
    }
    const other = this.#people.find(({ immich }) => immich !== person.immich && immich.findOnSameDay(item));
    if (other) {
      return { code: 'other-account', personId: other.id };
    }
    // When the content was compared, it is certain that this is another photo
    return { code: !this.#contentCompared && person.immich.hasName(item) ? 'same-name' : 'not-copied' };
  }

  async #isTrashed({ immich }, item, checksum) {
    return immich.isInTrash(item) || Boolean(checksum && await immich.isTrashed(checksum, this.#signal));
  }
}
