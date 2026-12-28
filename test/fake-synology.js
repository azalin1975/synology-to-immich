const publicItem = ({ content, ...item }) => item;
const publicAlbum = ({ items, creator, ...rest }) => rest;
const failure = (code) => ({ success: false, error: { code } });

/** Behaves like the parts of Synology Photos that the app uses. */
export class FakeSynology {
  downloads = 0;
  albums;
  sessions = new Map(); // session id => user id
  #logins;
  #trusted = new Set(); // device ids

  constructor({ logins, albums }) {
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
        return page(this.albums.find(({ id }) => id === Number(query.album_id)).items.map(publicItem));
      default:
        return this.#download(query);
    }
  }

  #download(query) {
    this.downloads++;
    const id = JSON.parse(query.unit_id ?? query.item_id)[0];
    return Buffer.from(this.albums.flatMap(({ items }) => items).find((item) => item.id === id).content);
  }
}
