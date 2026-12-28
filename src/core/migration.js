import { AppError } from './errors.js';
import { SHARED_SPACE_OWNER } from './synology.js';

/**
 * Copies albums of one person to Immich. Only links photos that are already
 * in Immich: photos are never uploaded, changed or deleted.
 *
 * People are Immich accounts: { id, name, synologyUsers, immich }. Usually one
 * Synology user belongs to an account, but others may be linked to it as well.
 * Synology users are { id, synologyUsername, synologyUserId }.
 * Links remember which Immich album belongs to which Synology album.
 */
export class Migration {
  #synology;
  #albumMakerId;
  #owner;
  #people;
  #links;
  #apply;
  #signal;
  #onProgress;
  #personByOwner = new Map(); // Synology user id => person

  constructor({ synology, albumMakerId, people, sharedSpacePerson, links, apply, signal, onProgress = () => {} }) {
    this.#synology = synology;
    this.#albumMakerId = albumMakerId;
    this.#owner = people.find(({ synologyUsers }) => synologyUsers.some(({ id }) => id === albumMakerId));
    this.#people = people;
    this.#links = links;
    this.#apply = apply;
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

  /** @param selected albums to copy, @param all every album of the owner (to recognize double names) */
  async run(selected, all = selected) {
    await this.#indexPeople();

    this.#onProgress({ type: 'reading' });
    const items = new Map();
    for (const album of selected) {
      items.set(album.id, await this.#synology.items(album.id, this.#signal));
    }
    this.#recognizeOwners([...items.values()].flat());

    for (const album of selected) {
      this.#signal?.throwIfAborted();
      this.#onProgress({ type: 'album-start', albumId: album.id });
      let result;
      try {
        const uniqueName = all.filter(({ name }) => name === album.name).length === 1;
        result = await this.#copy(album, items.get(album.id), uniqueName);
      } catch (error) {
        if (this.#signal?.aborted || !(error instanceof AppError)) {
          throw error;
        }
        result = { error: { code: error.code, details: error.details } };
      }
      this.#onProgress({ type: 'album-result', albumId: album.id, applied: this.#apply, ...result });
    }
  }

  async #indexPeople() {
    const seen = new Map();
    for (const person of this.#people) {
      this.#onProgress({ type: 'indexing', person: person.name });
      await person.immich.connect(this.#signal);
      if (seen.has(person.immich.id)) {
        throw new AppError('same-immich-account', { first: seen.get(person.immich.id), second: person.name });
      }
      seen.set(person.immich.id, person.name);
      await person.immich.buildIndex(this.#signal);
    }
  }

  /**
   * People who never logged in to Synology are only known by a number.
   * Their account is the one that holds most of their photos.
   */
  #recognizeOwners(items) {
    const unknown = Map.groupBy(items, (item) => Number(item.owner_user_id));
    for (const [ownerId, photos] of unknown) {
      if (this.#personByOwner.has(ownerId)) {
        continue;
      }
      const [first, second] = this.#people
        .map((person) => ({ person, count: photos.filter((item) => person.immich.find(item)).length }))
        .sort((a, b) => b.count - a.count);
      if (first.count > (second?.count ?? 0)) {
        this.#personByOwner.set(ownerId, first.person);
      }
    }
  }

  async #copy(album, items, uniqueName) {
    const { found, missing } = await this.#locateAll(album, items);
    const { members, unknown } = this.#members(album, [...found.keys()]);
    const existing = await this.#existingAlbum(album, uniqueName);
    const linked = new Set([...found.values()].flatMap((ids) => [...ids]));
    const before = existing ? await this.#owner.immich.albumAssetIds(existing, this.#signal) : new Set();

    const result = {
      total: items.length,
      found: [...found].map(([person, ids]) => ({ personId: person.id, count: ids.size })),
      missing,
      identical: items.length - missing.length - linked.size, // the same photo twice in one album
      members: members.map(({ person, role }) => ({ personId: person.id, role })),
      unknownMembers: unknown,
      exists: existing !== null,
      immichCount: before.size,
      toAdd: linked.difference(before).size,
      onlyInImmich: before.difference(linked).size, // added in Immich, or removed from the Synology album
      added: 0,
      present: 0,
      failed: 0,
      synced: false,
    };
    if (!this.#apply || linked.size === 0) {
      return result;
    }

    const owner = this.#owner.immich;
    const albumUsers = members.map(({ person, role }) => ({ userId: person.immich.id, role }));
    const albumId = existing ?? (await owner.createAlbum(album.name, albumUsers)).id;
    await this.#links.set(this.#linkKey(album), albumId);
    if (existing) {
      await this.#completeMembers(albumId, albumUsers);
    }

    // Everybody adds their own photos
    for (const [person, ids] of found) {
      const count = await person.immich.addToAlbum(albumId, [...ids], this.#signal);
      result.added += count.added;
      result.present += count.present;
      result.failed += count.failed;
    }
    const after = await owner.albumAssetIds(albumId, this.#signal);
    return { ...result, synced: true, immichCount: after.size, toAdd: linked.difference(after).size };
  }

  async #locateAll(album, items) {
    const found = new Map(); // person => Set of photo ids
    const missing = [];
    for (const [index, item] of items.entries()) {
      const { person, assetId } = await this.#locate(album, item, () => {
        this.#onProgress({ type: 'checksum', albumId: album.id, done: index, total: items.length });
      });
      if (assetId) {
        found.set(person, (found.get(person) ?? new Set()).add(assetId));
      } else {
        missing.push({
          filename: item.filename,
          personId: this.#personByOwner.get(Number(item.owner_user_id))?.id ?? null,
          taken: Number(item.time) || null,
        });
      }
    }
    return { found, missing };
  }

  async #locate(album, item, onDownload) {
    // The photo's own account first, then the album owner, then everybody else
    const expected = this.#personByOwner.get(Number(item.owner_user_id));
    const order = [...new Set([expected, this.#owner, ...this.#people].filter(Boolean))];

    for (const person of order) {
      const assetId = person.immich.find(item);
      if (assetId) {
        return { person, assetId };
      }
    }
    onDownload();
    const sha1 = await this.#synology.checksum(item, album.id, this.#signal);
    for (const person of sha1 ? order : []) {
      const assetId = await person.immich.findByChecksum(sha1, this.#signal);
      if (assetId) {
        return { person, assetId };
      }
    }
    return {};
  }

  /** Everybody who contributed becomes editor, others keep their Synology rights. */
  #members(album, contributors) {
    const roles = new Map();
    const unknown = [];
    for (const { name = '', role } of album.additional?.sharing_info?.permission ?? []) {
      const person = this.#people.find(({ synologyUsers }) =>
        synologyUsers.some(({ synologyUsername }) => synologyUsername.toLowerCase() === name.toLowerCase()));
      if (person) {
        roles.set(person, ['upload', 'manage', 'management'].includes(role) ? 'editor' : 'viewer');
      } else {
        unknown.push(name);
      }
    }
    contributors.forEach((person) => roles.set(person, 'editor'));
    roles.delete(this.#owner);

    return { members: [...roles].map(([person, role]) => ({ person, role })), unknown };
  }

  async #completeMembers(albumId, wanted) {
    const { albumUsers } = await this.#owner.immich.album(albumId);
    const current = new Map(albumUsers.map(({ user, role }) => [user.id, role]));

    const added = wanted.filter(({ userId }) => !current.has(userId));
    if (added.length > 0) {
      await this.#owner.immich.addMembers(albumId, added);
    }
    for (const { userId, role } of wanted) {
      if (role === 'editor' && current.get(userId) === 'viewer') {
        await this.#owner.immich.changeRole(albumId, userId, role);
      }
    }
  }

  /** Known from an earlier run, or else the only album with the same name. */
  async #existingAlbum(album, uniqueName) {
    const albums = await this.#owner.immich.ownedAlbums(this.#signal);
    const known = this.#links.get(this.#linkKey(album))?.albumId;
    if (albums.some(({ id }) => id === known)) {
      return known;
    }
    // Never take over an album that belongs to another Synology album
    const candidates = albums.filter(({ id, albumName }) => albumName === album.name && !this.#links.isUsed(id));
    return uniqueName && candidates.length === 1 ? candidates[0].id : null;
  }

  #linkKey(album) {
    return `${this.#albumMakerId}:${album.id}`;
  }
}
