import { asset } from './test-data.js';

const publicAlbum = ({ id, albumName, assets, users }) => ({
  id, albumName, assetCount: assets.size,
  albumUsers: [...users].map(([userId, role]) => ({ role, user: { id: userId } })),
});

/** Behaves like the parts of Immich that the app uses. */
export class FakeImmich {
  loadedPhotos = 0;
  albums = new Map();
  hasTrash = true;
  forbidden = null; // method that the API keys may not use
  writes = []; // requests that changed something
  #users;
  #assets;

  /** @param users API key => user id */
  constructor({ users, assets }) {
    this.#users = users;
    this.#assets = assets;
  }

  /** Returns [status, JSON answer], or a promise of it for an upload. */
  handle(method, path, apiKey, body) {
    const user = this.#users[apiKey];
    if (!user) {
      return [401, { message: 'Invalid API key' }];
    }
    if (method === this.forbidden) {
      return [403, { message: 'Missing required permission' }];
    }
    if (method !== 'GET' && !/search|check/.test(path)) {
      this.writes.push(`${method} ${path}`);
    }
    const [, resource, id, part, memberId] = path.split('/');
    switch (resource) {
      case 'users':
        return [200, { id: user, name: user, email: `${user}@example.com` }];
      case 'server':
        if (id === 'features') {
          return [200, { trash: this.hasTrash }];
        }
        return [200, { image: ['.jpg', '.heic'], video: ['.mp4'], sidecar: ['.xmp'] }];
      case 'search':
        return this.#search(body);
      case 'assets':
        if (method === 'GET') {
          return [200, this.#assets.find((asset) => asset.id === id && asset.ownerId === user)];
        }
        if (method === 'DELETE') {
          return this.#trash(user, body);
        }
        return id === 'bulk-upload-check' ? this.#checkChecksums(user, body) : this.#upload(user, body);
      default:
        if (id) {
          return this.#useAlbum(method, user, id, part, memberId, body);
        }
        return method === 'GET' ? this.#ownedAlbums(user) : this.#createAlbum(user, body);
    }
  }

  /** Like the real server this also returns photos of partners, and the archive and the trash only when asked. */
  #search({ albumIds, takenAfter, takenBefore, originalFileName: searched, visibility = 'timeline', withDeleted = false, trashedAfter, page, size }) {
    const start = (page - 1) * size;
    const inAlbum = albumIds && this.albums.get(albumIds[0]).assets;
    const matches = this.#assets.filter(({ id, localDateTime, originalFileName, isTrashed, visibility: assetVisibility = 'timeline' }) =>
      (!inAlbum || inAlbum.has(id))
      && assetVisibility === visibility
      && (trashedAfter ? isTrashed : withDeleted || !isTrashed)
      && (!takenAfter || (localDateTime >= takenAfter && localDateTime <= takenBefore))
      && (!searched || originalFileName.toLowerCase().includes(searched.toLowerCase())));
    this.loadedPhotos += Math.min(matches.length - start, size);
    return [200, { assets: {
      items: matches.slice(start, start + size),
      nextPage: matches.length > start + size ? String(page + 1) : null,
    } }];
  }

  /** Like the real server this refuses everything when one photo belongs to somebody else. */
  #trash(user, { ids, force }) {
    const found = this.#assets.filter(({ id }) => ids.includes(id));
    if (force || found.length < ids.length || found.some(({ ownerId }) => ownerId !== user)) {
      return [400, { message: 'Not found or no asset.delete access' }];
    }
    found.forEach((asset) => {
      asset.isTrashed = true;
    });
    return [204];
  }

  #checkChecksums(user, body) {
    return [200, { results: body.assets.map(({ id, checksum }) => {
      const match = this.#assets.find((asset) => asset.ownerId === user && asset.checksum === checksum);
      return match ? { id, action: 'reject', assetId: match.id, isTrashed: match.isTrashed } : { id, action: 'accept' };
    }) }];
  }

  async #upload(user, form) {
    const filename = form.get('filename');
    if (!/\.(jpe?g|heic|mp4)$/i.test(filename)) {
      return [400, { message: `Unsupported file type ${filename}` }];
    }
    const content = Buffer.from(await form.get('assetData').arrayBuffer());
    const added = asset(`new-${this.#assets.length}`, user, filename, content, { localDateTime: form.get('fileCreatedAt') });
    const duplicate = this.#assets.find(({ ownerId, checksum }) => ownerId === user && checksum === added.checksum);
    if (duplicate) {
      return [200, { id: duplicate.id, status: 'duplicate' }];
    }
    this.#assets.push(added);
    return [201, { id: added.id, status: 'created' }];
  }

  #ownedAlbums(user) {
    return [200, [...this.albums.values()].filter(({ users }) => users.get(user) === 'owner').map(publicAlbum)];
  }

  #createAlbum(user, { albumName, albumUsers }) {
    const album = {
      id: `album-${this.albums.size + 1}`,
      albumName,
      users: new Map([[user, 'owner'], ...albumUsers.map(({ userId, role }) => [userId, role])]),
      assets: new Set(),
    };
    this.albums.set(album.id, album);
    return [201, publicAlbum(album)];
  }

  #useAlbum(method, user, id, part, memberId, body) {
    const album = this.albums.get(id);
    const role = album?.users.get(user);
    if (!role || (role === 'viewer' && method !== 'GET')) {
      return [400, { message: 'No access' }];
    }
    switch (part) {
      case 'users':
        body.albumUsers.forEach((member) => album.users.set(member.userId, member.role));
        return [200, publicAlbum(album)];
      case 'user':
        album.users.set(memberId, body.role);
        return [204];
      case 'assets':
        return [200, body.ids.map((assetId) => this.#addAsset(album, assetId, user))];
      default:
        return [200, publicAlbum(album)];
    }
  }

  #addAsset(album, id, user) {
    if (album.assets.has(id)) {
      return { id, success: false, error: 'duplicate' };
    }
    if (this.#assets.find((asset) => asset.id === id)?.ownerId !== user) {
      return { id, success: false, error: 'no_permission' };
    }
    album.assets.add(id);
    return { id, success: true };
  }
}
