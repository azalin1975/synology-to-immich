import { AppError } from './app-error.js';
import { isThumbnail } from './is-thumbnail.js';

export const SHARED_SPACE_OWNER = 0; // Synology's owner id for the Shared Space

const DEVICE_NAME = 'synology-to-immich';
const SESSION_ERRORS = [106, 107, 119];
const FOLDER_ERRORS = { 105: 'folder-no-access', 407: 'folder-no-access', 408: 'folder-not-found' };
const SYSTEM_FOLDERS = ['@eaDir', '#recycle']; // thumbnails and the recycle bin
const HOME = '/home/'; // everything in it belongs to the user who logged in
const OTP_ERRORS = [403, 406];
const LOGIN_ERRORS = {
  400: 'synology-password',
  401: 'synology-disabled',
  402: 'synology-permission',
  404: 'otp-invalid',
  407: 'synology-blocked',
};

/** Read-only client for one Synology user, for Synology Photos and the files in the home folder. */
export class Synology {
  userId = null;
  deviceId;
  #http;
  #url;
  #username;
  #sid = null;
  #versions = new Map();

  constructor({ http, url, username, deviceId = null }) {
    this.#http = http;
    this.#url = url;
    this.#username = username;
    this.deviceId = deviceId;
  }

  get loggedIn() {
    return this.#sid !== null;
  }

  async login(password, otp = null) {
    const { sid, device_id: deviceId, did } = await this.#authenticate(password, otp);
    this.#sid = sid;
    this.deviceId = deviceId ?? did ?? this.deviceId;
    this.userId = await this.#fetchUserId();
  }

  async logout() {
    if (!this.#sid) {
      return;
    }
    const sid = this.#sid;
    this.#sid = null;
    // Not important when this fails: the session expires by itself
    await this.#auth({ api: 'SYNO.API.Auth', version: 6, method: 'logout', _sid: sid }).catch(() => {});
  }

  /** Albums created by this user. Synology leaves out albums that others shared. */
  ownAlbums(signal) {
    return this.#list('SYNO.Foto.Browse.Album', 'list', 5, 500, {
      additional: JSON.stringify(['sharing_info']),
    }, signal);
  }

  /** Explains an empty list: names of what this user can see but did not create as an album. */
  async otherSources() {
    const names = (promise) => promise.then((list) => list.map(({ name }) => name), () => []);
    const [sharedAlbums, sharedSpaceFolders] = await Promise.all([
      names(this.#list('SYNO.Foto.Sharing.Misc', 'list_shared_with_me_album', 2, 500)),
      names(this.#list('SYNO.FotoTeam.Browse.Folder', 'list', 2, 500)),
    ]);
    return { sharedAlbums, sharedSpaceFolders: sharedSpaceFolders.map((name) => name.replace(/^\//, '')) };
  }

  /** The photos in an album, without thumbnails that Synology made. */
  items(albumId, signal) {
    return this.#photos({ album_id: albumId }, signal);
  }

  /**
   * All photos in the Personal Space of this user, whether they are in an album or not.
   * @param onSkipped receives the number of thumbnails that were left out
   */
  spaceItems(signal, { onSkipped } = {}) {
    return this.#photos({}, signal, onSkipped);
  }

  /** Path of a folder in the Personal Space, or null when Synology does not give it. */
  async folderName(id, signal) {
    try {
      const version = await this.#version('SYNO.Foto.Browse.Folder', 2);
      const { folder } = await this.#call('SYNO.Foto.Browse.Folder', 'get', version, { id }, signal);
      return folder?.name ?? null;
    } catch (error) {
      if (error.code === 'synology-api') {
        return null; // only used to describe where a photo is
      }
      throw error;
    }
  }

  /**
   * All files in a folder and its subfolders, described like photos from Synology Photos.
   * That program does not know these files, so their time is when the file was last changed.
   * @param folder path such as /home/Moments or /photo. Of a shared folder, the owner is SHARED_SPACE_OWNER
   * @param onFound receives the number of files found so far
   * @param onSkipped called for every thumbnail that was left out
   * @param onUnreadable receives the path and an error code of a subfolder that cannot be read.
   *   Without it, such a folder is an error
   */
  async folderItems(folder, { signal, onFound = () => {}, onSkipped = () => {}, onUnreadable = null } = {}) {
    const items = [];
    const folders = [folder];
    while (folders.length > 0) {
      const current = folders.pop();
      const isOptional = onUnreadable && current !== folder;
      for (const entry of await this.#folderEntries(current, signal, isOptional ? onUnreadable : null)) {
        if (!entry.isdir) {
          const item = this.#fileItem(entry);
          if (isThumbnail(item)) {
            onSkipped();
          } else {
            items.push(item);
          }
        } else if (!SYSTEM_FOLDERS.includes(entry.name)) {
          folders.push(entry.path);
        }
      }
      onFound(items.length);
    }
    return items;
  }

  /**
   * SHA-1 of the original file, or null when it cannot be downloaded. See download for the parameters.
   * @param onRead receives the number of bytes read so far
   */
  async checksum(item, albumId, { signal, onRead } = {}) {
    let sha1 = null;
    for (const url of this.#originalUrls(item, albumId)) {
      sha1 ??= await this.#http.sha1(url, { signal, onRead });
    }
    if (!sha1) {
      await this.#requireSession(signal);
    }
    return sha1;
  }

  /**
   * Chunks of the original file, or null when it cannot be downloaded.
   * @param item from an album, the Personal Space or a folder
   * @param albumId null for a photo that is not from an album
   */
  async download(item, albumId, signal) {
    let file = null;
    for (const url of this.#originalUrls(item, albumId)) {
      file ??= await this.#http.download(url, { signal });
    }
    if (!file) {
      await this.#requireSession(signal);
    }
    return file;
  }

  /** Throws when the session has expired, because a download then looks the same as a missing file. */
  async #requireSession(signal) {
    await this.#call('SYNO.Foto.UserInfo', 'me', 1, {}, signal);
  }

  async #folderEntries(folder, signal, onUnreadable) {
    try {
      return await this.#list('SYNO.FileStation.List', 'list', 2, 1000, {
        folder_path: JSON.stringify(folder),
        additional: JSON.stringify(['size', 'time']),
      }, signal);
    } catch (error) {
      const code = FOLDER_ERRORS[error.details?.code];
      if (code && onUnreadable) {
        onUnreadable(folder, code);
        return [];
      }
      throw code ? new AppError(code, { folder }) : error;
    }
  }

  #fileItem({ path, name, additional }) {
    return {
      path,
      filename: name,
      filesize: additional.size,
      time: additional.time.mtime,
      owner_user_id: path.startsWith(HOME) ? this.userId : SHARED_SPACE_OWNER,
    };
  }

  /** The ways to download a photo from an album, the Personal Space or a folder. */
  #originalUrls(item, albumId) {
    return item.path ? [this.#fileUrl(item.path)] : this.#downloadUrls(item, albumId);
  }

  #fileUrl(path) {
    return this.#entry({
      api: 'SYNO.FileStation.Download',
      method: 'download',
      version: 2,
      path: JSON.stringify([path]),
      mode: JSON.stringify('download'),
      _sid: this.#sid,
    });
  }

  /** Two ways to download the same file, because not every photo supports both. */
  #downloadUrls(item, albumId) {
    const thumbnail = item.additional?.thumbnail ?? {};
    const query = {
      api: Number(item.owner_user_id) === SHARED_SPACE_OWNER ? 'SYNO.FotoTeam.Download' : 'SYNO.Foto.Download',
      method: 'download',
      version: 2,
      ...(albumId === null ? {} : { album_id: albumId }),
      _sid: this.#sid,
    };
    // Linked duplicates are stored under another unit id
    const byUnit = {
      ...query,
      unit_id: JSON.stringify([thumbnail.unit_id ?? item.id]),
      cache_key: thumbnail.cache_key ?? `${item.id}_${Math.floor((item.indexed_time ?? 0) / 1000)}`,
    };
    const byItem = { ...query, item_id: JSON.stringify([item.id]) };
    return [this.#entry(byUnit), this.#entry(byItem)];
  }

  /** Tries without a verification code first, because this device may already be trusted. */
  async #authenticate(password, otp) {
    const form = {
      api: 'SYNO.API.Auth', version: 6, method: 'login', format: 'sid', account: this.#username, passwd: password,
    };
    const trusted = this.deviceId ? { device_id: this.deviceId, device_name: DEVICE_NAME } : {};
    let result = await this.#auth({ ...form, ...trusted });

    if (OTP_ERRORS.includes(result.error?.code)) {
      if (!otp) {
        throw new AppError('otp-required');
      }
      const token = result.error.errors?.token;
      result = await this.#auth({
        ...form,
        ...(token ? { version: 7, token } : {}),
        otp_code: otp,
        enable_device_token: 'yes', // no code needed next time
        device_name: DEVICE_NAME,
      });
    }
    if (!result.success) {
      const code = result.error?.code;
      throw new AppError(LOGIN_ERRORS[code] ?? 'synology-api', { api: 'login', code });
    }
    return result.data;
  }

  async #fetchUserId() {
    const me = await this.#call('SYNO.Foto.UserInfo', 'me', 1);
    const userId = Number(me.id ?? me.user?.id);
    if (!(userId > 0)) {
      throw new AppError('synology-api', { api: 'UserInfo', code: 'id' });
    }
    return userId;
  }

  async #photos(filter, signal, onSkipped = () => {}) {
    const items = await this.#list('SYNO.Foto.Browse.Item', 'list', 6, 1000, {
      ...filter,
      additional: JSON.stringify(['thumbnail']),
    }, signal);
    const photos = items.filter((item) => !isThumbnail(item));
    onSkipped(items.length - photos.length);
    return photos;
  }

  async #list(api, method, maxVersion, limit, params = {}, signal = undefined) {
    const version = await this.#version(api, maxVersion);
    const result = [];
    for (;;) {
      const page = await this.#call(api, method, version, { ...params, offset: result.length, limit }, signal);
      const entries = page.list ?? page.files ?? []; // File Station uses another name than Synology Photos
      result.push(...entries);
      if (entries.length < limit) {
        return result;
      }
    }
  }

  /** Highest version supported by both the NAS and this app. */
  async #version(api, max) {
    if (!this.#versions.has(api)) {
      const query = new URLSearchParams({ api: 'SYNO.API.Info', version: 1, method: 'query', query: api });
      const info = await this.#http.json('GET', `${this.#url}/webapi/query.cgi?${query}`);
      this.#versions.set(api, Math.min(max, info?.data?.[api]?.maxVersion ?? max));
    }
    return this.#versions.get(api);
  }

  async #call(api, method, version, params = {}, signal) {
    const url = this.#entry({ api, method, version, _sid: this.#sid, ...params });
    const result = await this.#http.json('GET', url, { signal });
    if (!result?.success) {
      const code = result?.error?.code;
      if (SESSION_ERRORS.includes(code)) {
        this.#sid = null;
        throw new AppError('synology-session');
      }
      throw new AppError('synology-api', { api: `${api}.${method}`, code });
    }
    return result.data ?? {};
  }

  #entry(query) {
    return `${this.#url}/webapi/entry.cgi?${new URLSearchParams(query)}`;
  }

  async #auth(form) {
    return await this.#http.json('POST', `${this.#url}/webapi/auth.cgi`, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      retry: false,
    }) ?? {};
  }
}
