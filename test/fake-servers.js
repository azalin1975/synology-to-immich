import http from 'node:http';
import { createHash } from 'node:crypto';

export const TAKEN = 1719835200; // 2024-07-01 12:00:00
const LOCAL_TIME = '2024-07-01T12:00:00.000Z';
const sha1 = (content) => createHash('sha1').update(content).digest('hex');

export const photo = (id, filename, content, owner, time = TAKEN) => ({
  id, filename, filesize: content.length, time, owner_user_id: owner, indexed_time: 0, content,
});
export const album = (id, name, owner, items, permission = []) => ({
  id, name, owner_user_id: owner, item_count: items.length, additional: { sharing_info: { permission } }, items,
});
export const asset = (id, owner, filename, content, extra = {}) => ({
  id, ownerId: owner, originalFileName: filename, localDateTime: LOCAL_TIME, isTrashed: false,
  exifInfo: { fileSizeInByte: content.length }, checksum: sha1(content), ...extra,
});

/** Starts one server that behaves like both Synology Photos and Immich. */
export async function startServers({ logins, albums, assets, immichUsers }) {
  const state = { loadedPhotos: 0, downloads: 0, immichAlbums: new Map(), writes: [], sessions: new Map(), trusted: new Set(), albums };
  const publicItem = ({ content, ...item }) => item;
  const publicAlbum = ({ items, creator, ...rest }) => rest;

  function synology(path, query, form) {
    if (path.endsWith('auth.cgi')) {
      if (form.method === 'logout') {
        state.sessions.delete(form._sid);
        return { success: true };
      }
      const login = logins[form.account];
      if (login?.password !== form.passwd) {
        return { success: false, error: { code: 400 } };
      }
      if (login.otp && !state.trusted.has(form.device_id) && form.otp_code !== login.otp) {
        return { success: false, error: { code: form.otp_code ? 404 : 403 } };
      }
      const sid = `sid-${form.account}-${state.sessions.size}`;
      state.sessions.set(sid, login.id);
      state.trusted.add('trusted-device');
      return { success: true, data: { sid, ...(form.otp_code ? { did: 'trusted-device' } : {}) } };
    }
    if (path.endsWith('query.cgi')) {
      return { success: true, data: { [query.query]: { maxVersion: 4 } } };
    }
    const user = state.sessions.get(query._sid);
    if (!user) {
      return { success: false, error: { code: 119 } };
    }
    const page = (list) => ({
      success: true, data: { list: list.slice(Number(query.offset), Number(query.offset) + Number(query.limit)) },
    });
    switch (query.api) {
      case 'SYNO.Foto.UserInfo': return { success: true, data: { id: user } };
      case 'SYNO.Foto.Browse.Album':
        return page(state.albums.filter((a) => (a.creator ?? a.owner_user_id) === user).map(publicAlbum));
      case 'SYNO.Foto.Sharing.Misc':
        return page([{ name: 'Vakantie' }]);
      case 'SYNO.FotoTeam.Browse.Folder':
        return page([{ name: '/Kerst 2012' }]);
      case 'SYNO.Foto.Browse.Item':
        return page(state.albums.find(({ id }) => id === Number(query.album_id)).items.map(publicItem));
      default: {
        state.downloads++;
        const id = JSON.parse(query.unit_id ?? query.item_id)[0];
        return Buffer.from(state.albums.flatMap(({ items }) => items).find((item) => item.id === id).content);
      }
    }
  }

  function immich(method, path, user, body) {
    if (!user) {
      return [401, { message: 'Invalid API key' }];
    }
    const view = (a) => ({
      id: a.id, albumName: a.albumName, assetCount: a.assets.size,
      albumUsers: [...a.users].map(([id, role]) => ({ role, user: { id } })),
    });
    if (method !== 'GET' && !/search|check/.test(path)) {
      state.writes.push(`${method} ${path}`);
    }
    const [, resource, id, part, memberId] = path.split('/');
    if (resource === 'users') {
      return [200, { id: user, name: user, email: `${user}@example.com` }];
    }
    if (resource === 'search') {
      const start = (body.page - 1) * body.size;
      // Like the real server this also returns photos of partners
      const inAlbum = body.albumIds && state.immichAlbums.get(body.albumIds[0]).assets;
      const matches = assets.filter(({ id: assetId, localDateTime, originalFileName }) =>
        (!inAlbum || inAlbum.has(assetId))
        && (!body.takenAfter || (localDateTime >= body.takenAfter && localDateTime <= body.takenBefore))
        && (!body.originalFileName || originalFileName.toLowerCase().includes(body.originalFileName.toLowerCase())));
      state.loadedPhotos += Math.min(matches.length - start, body.size);
      return [200, { assets: {
        items: matches.slice(start, start + body.size),
        nextPage: matches.length > start + body.size ? String(body.page + 1) : null,
      } }];
    }
    if (resource === 'assets') {
      return [200, { results: body.assets.map(({ id: key, checksum }) => {
        const match = assets.find((a) => a.ownerId === user && a.checksum === checksum);
        return match ? { id: key, action: 'reject', assetId: match.id, isTrashed: match.isTrashed } : { id: key, action: 'accept' };
      }) }];
    }
    if (!id && method === 'GET') {
      return [200, [...state.immichAlbums.values()].filter(({ users }) => users.get(user) === 'owner').map(view)];
    }
    if (!id) {
      const created = {
        id: `album-${state.immichAlbums.size + 1}`,
        albumName: body.albumName,
        users: new Map([[user, 'owner'], ...body.albumUsers.map(({ userId, role }) => [userId, role])]),
        assets: new Set(),
      };
      state.immichAlbums.set(created.id, created);
      return [201, view(created)];
    }
    const target = state.immichAlbums.get(id);
    const role = target?.users.get(user);
    if (!role || (role === 'viewer' && method !== 'GET')) {
      return [400, { message: 'No access' }];
    }
    if (part === 'users') {
      body.albumUsers.forEach((member) => target.users.set(member.userId, member.role));
    } else if (part === 'user') {
      target.users.set(memberId, body.role);
      return [204];
    } else if (part === 'assets') {
      return [200, body.ids.map((assetId) => {
        if (target.assets.has(assetId)) {
          return { id: assetId, success: false, error: 'duplicate' };
        }
        if (assets.find((a) => a.id === assetId)?.ownerId !== user) {
          return { id: assetId, success: false, error: 'no_permission' };
        }
        target.assets.add(assetId);
        return { id: assetId, success: true };
      })];
    }
    return [200, view(target)];
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const text = Buffer.concat(await request.toArray()).toString();
    let status = 200;
    let answer;
    if (url.pathname.startsWith('/api')) {
      const user = immichUsers[request.headers['x-api-key']];
      [status, answer] = immich(request.method, url.pathname.slice(4), user, text && JSON.parse(text));
    } else {
      answer = synology(url.pathname, Object.fromEntries(url.searchParams), Object.fromEntries(new URLSearchParams(text)));
    }
    const binary = Buffer.isBuffer(answer);
    response.writeHead(status, { 'Content-Type': binary ? 'image/jpeg' : 'application/json' });
    response.end(binary ? answer : answer && JSON.stringify(answer));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return { ...state, state, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
