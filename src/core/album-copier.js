const EDITOR_ROLES = ['upload', 'manage', 'management']; // in Synology

/** What the interface needs to know about a missing photo. */
const describeMissing = ({ item, person, reason }) => ({
  filename: item.filename,
  personId: person?.id ?? null,
  taken: Number(item.time) || null,
  reason,
});

/**
 * Compares one Synology album with its Immich album and, when apply is true,
 * creates or completes the Immich album. Photos that are missing in Immich are
 * only uploaded when uploadMissing is true. See Migration for the other options.
 */
export class AlbumCopier {
  #albumMakerId;
  #owner;
  #people;
  #photoFinder;
  #photoUploader;
  #links;
  #apply;
  #uploadMissing;
  #signal;
  #onProgress;

  constructor({ albumMakerId, owner, people, photoFinder, photoUploader, links, apply, uploadMissing, signal, onProgress }) {
    this.#albumMakerId = albumMakerId;
    this.#owner = owner;
    this.#people = people;
    this.#photoFinder = photoFinder;
    this.#photoUploader = photoUploader;
    this.#links = links;
    this.#apply = apply;
    this.#uploadMissing = uploadMissing;
    this.#signal = signal;
    this.#onProgress = onProgress;
  }

  /** @param uniqueName whether this is the only Synology album of the owner with this name */
  async copy(album, items, uniqueName) {
    const { found, missing, uploaded } = await this.#collectPhotos(album, items);
    const { members, unknown } = this.#members(album, [...found.keys()]);
    const existing = await this.#existingAlbum(album, uniqueName);
    const linked = new Set([...found.values()].flatMap((ids) => [...ids]));
    const before = existing ? await this.#owner.immich.albumAssetIds(existing, this.#signal) : new Set();

    const result = {
      total: items.length,
      found: [...found].map(([person, ids]) => ({ personId: person.id, count: ids.size })),
      missing: missing.map(describeMissing),
      uploaded: uploaded.filter(({ isNew }) => isNew).length,
      uploadedLive: uploaded.filter(({ isNew, item }) => isNew && item.type === 'live').length,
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

    const albumId = await this.#createOrShare(album, existing, members);
    const counts = await this.#addPhotos(album, albumId, found);
    const after = await this.#owner.immich.albumAssetIds(albumId, this.#signal);
    return { ...result, ...counts, synced: true, immichCount: after.size, toAdd: linked.difference(after).size };
  }

  /** Finds the photos in Immich and, when that is wanted, uploads the ones that are missing. */
  async #collectPhotos(album, items) {
    const { found, missing: notFound } = await this.#photoFinder.findAll(album, items);
    const missing = await this.#photoUploader.addReasons(album, notFound);
    if (!this.#apply || !this.#uploadMissing) {
      return { found, missing, uploaded: [] };
    }
    const result = await this.#photoUploader.upload(album, missing);
    for (const { person, assetId } of result.uploaded) {
      found.set(person, (found.get(person) ?? new Set()).add(assetId));
    }
    return { found, ...result };
  }

  /** Everybody who contributed becomes editor, others keep their Synology rights. */
  #members(album, contributors) {
    const roles = new Map();
    const unknown = [];
    for (const { name = '', role } of album.additional?.sharing_info?.permission ?? []) {
      const person = this.#personWithUsername(name);
      if (person) {
        roles.set(person, EDITOR_ROLES.includes(role) ? 'editor' : 'viewer');
      } else {
        unknown.push(name);
      }
    }
    contributors.forEach((person) => roles.set(person, 'editor'));
    roles.delete(this.#owner);

    return { members: [...roles].map(([person, role]) => ({ person, role })), unknown };
  }

  #personWithUsername(name) {
    return this.#people.find(({ synologyUsers }) =>
      synologyUsers.some(({ synologyUsername }) => synologyUsername.toLowerCase() === name.toLowerCase()));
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

  /** Makes sure that the Immich album exists and is shared with the members. Returns its id. */
  async #createOrShare(album, existing, members) {
    const albumUsers = members.map(({ person, role }) => ({ userId: person.immich.id, role }));
    const albumId = existing ?? (await this.#owner.immich.createAlbum(album.name, albumUsers)).id;
    await this.#links.set(this.#linkKey(album), albumId);
    if (existing) {
      await this.#completeMembers(albumId, albumUsers);
    }
    return albumId;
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

  /** Everybody adds their own photos. */
  async #addPhotos(album, albumId, found) {
    const total = { added: 0, present: 0, failed: 0 };
    const photoCount = [...found.values()].reduce((sum, ids) => sum + ids.size, 0);
    let done = 0; // photos of the people who are finished
    const report = (processed) => this.#onProgress({
      type: 'progress', step: 'adding', albumId: album.id, done: done + processed, total: photoCount,
    });
    report(0);
    for (const [person, ids] of found) {
      const count = await person.immich.addToAlbum(albumId, [...ids], { signal: this.#signal, onProcessed: report });
      done += ids.size;
      total.added += count.added;
      total.present += count.present;
      total.failed += count.failed;
    }
    return total;
  }

  #linkKey(album) {
    return `${this.#albumMakerId}:${album.id}`;
  }
}
