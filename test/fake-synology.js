const publicItem = ({ content, ...item }) => item;
const publicAlbum = ({ items, creator, ...rest }) => rest;
const failure = (code) => ({ success: false, error: { code } });

/** Behaves like the parts of Synology Photos that the app uses. */
export class FakeSynology {
  downloads = 0;
  albums;
  space;
  folders = {}; // folder id => path in the Personal Space
  files = {}; // user id => files that this user sees in File Station, as { path, content, mtime }
  unreadable = []; // paths of folders that nobody may read
  sessions = new Map(); // session id => user id
  #logins;
  #trusted = new Set(); // device ids

  /** @param space user id => photos in the Personal Space that are in no album */
  constructor({ logins, albums, space = {} }) {
    this.space = space;
    this.#logins = logins;
    this.albums = albums;
  }

  /** Returns the JSON answer, or a Buffer for a download. */
  handle(path, query, form) {
    if (path.endsWith('auth.cgi')) {
      return form.method === 'logout' ? this.#logOut(form) : this.#logIn(form);
    }
    if (path.endsWith('query.cgi')) {
      return { success: true, data: { [query.query]: { maxVersion: 4 } } };
    }
    const user = this.sessions.get(query._sid);
    return user ? this.#entry(user, query) : failure(119);
  }

  #logOut(form) {
    this.sessions.delete(form._sid);
    return { success: true };
  }

  #logIn(form) {
    const login = this.#logins[form.account];
    if (login?.password !== form.passwd) {
      return failure(400);
    }
    if (login.otp && !this.#trusted.has(form.device_id) && form.otp_code !== login.otp) {
      return failure(form.otp_code ? 404 : 403);
    }
    const sid = `sid-${form.account}-${this.sessions.size}`;
    this.sessions.set(sid, login.id);
    this.#trusted.add('trusted-device');
    return { success: true, data: { sid, ...(form.otp_code ? { did: 'trusted-device' } : {}) } };
  }

  #entry(user, query) {
    const page = (list) => ({
      success: true, data: { list: list.slice(Number(query.offset), Number(query.offset) + Number(query.limit)) },
    });
    switch (query.api) {
      case 'SYNO.Foto.UserInfo':
        return { success: true, data: { id: user } };
      case 'SYNO.Foto.Browse.Album':
        return page(this.albums.filter((album) => (album.creator ?? album.owner_user_id) === user).map(publicAlbum));
      case 'SYNO.Foto.Sharing.Misc':
        return page([{ name: 'Vakantie' }]);
      case 'SYNO.FotoTeam.Browse.Folder':
        return page([{ name: '/Kerst 2012' }]);
      case 'SYNO.Foto.Browse.Item':
        return page(this.#items(user, query).map(publicItem));
      case 'SYNO.Foto.Browse.Folder':
        return query.id in this.folders ? { success: true, data: { folder: { name: this.folders[query.id] } } } : failure(620);
      case 'SYNO.FileStation.List':
        return this.#listFolder(this.files[user] ?? [], query);
      case 'SYNO.FileStation.Download':
        return this.#downloadFile(this.files[user] ?? [], query);
      default:
        return this.#download(query);
    }
  }

  /** Without an album these are all photos in the Personal Space of the user. */
  #items(user, { album_id: albumId }) {
    return albumId ? this.albums.find(({ id }) => id === Number(albumId)).items : this.space[user] ?? [];
  }

  /** Folders exist when there is a file in them. */
  #listFolder(files, { folder_path: quotedPath, offset, limit }) {
    const folder = `${JSON.parse(quotedPath)}/`;
    if (this.unreadable.includes(JSON.parse(quotedPath))) {
      return failure(407);
    }
    const inside = files.filter(({ path }) => path.startsWith(folder));
    if (inside.length === 0) {
      return failure(408);
    }
    const names = new Set(inside.map(({ path }) => path.slice(folder.length).split('/')[0]));
    const entries = [...names].map((name) => {
      const file = inside.find(({ path }) => path === folder + name);
      return {
        path: folder + name,
        name,
        isdir: !file,
        additional: file ? { size: file.content.length, time: { mtime: file.mtime } } : { size: 0, time: { mtime: 0 } },
      };
    });
    const start = Number(offset);
    return { success: true, data: { total: entries.length, offset: start, files: entries.slice(start, start + Number(limit)) } };
  }

  #downloadFile(files, { path: quotedPaths }) {
    this.downloads++;
    const [path] = JSON.parse(quotedPaths);
    const file = files.find((candidate) => candidate.path === path);
    return file ? Buffer.from(file.content) : failure(408);
  }

  #download(query) {
    this.downloads++;
    const id = JSON.parse(query.unit_id ?? query.item_id)[0];
    const items = query.album_id ? this.albums.flatMap((album) => album.items) : Object.values(this.space).flat();
    const item = items.find((candidate) => candidate.id === id);
    return item.content === null ? failure(120) : Buffer.from(item.content);
  }
}
