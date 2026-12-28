import { AppError } from '../core/errors.js';
import { HttpClient } from '../core/http.js';
import { Immich } from '../core/immich.js';
import { Migration } from '../core/migration.js';
import { Synology } from '../core/synology.js';

/** Everything the interface can ask for, independent of Electron. */
export class Service {
  #settings;
  #links;
  #sessions = new Map(); // person id => Synology
  #albums = new Map(); // person id => albums from Synology
  #checksums = new Map(); // of photos that had to be downloaded to recognize them
  #run = null; // AbortController of the current run

  constructor({ settings, links }) {
    this.#settings = settings;
    this.#links = links;
  }

  getSettings() {
    return this.#settings.publicView();
  }

  async saveServers(servers) {
    this.#requireIdle();
    this.#checksums.clear(); // photo numbers belong to one Synology
    await this.#settings.saveServers(servers);
    await this.#forgetSessions();
    return this.getSettings();
  }

  async saveSharedSpacePerson(id) {
    await this.#settings.saveSharedSpacePerson(id);
    return this.getSettings();
  }

  async savePerson(person) {
    this.#requireIdle();
    const id = await this.#settings.savePerson(person);
    await this.#forgetSession(id);
    return { id, settings: this.getSettings() };
  }

  async removePerson(id) {
    this.#requireIdle();
    await this.#forgetSession(id);
    await this.#settings.removePerson(id);
    return this.getSettings();
  }

  /** Tries both accounts of a person. Returns null for an account that is not filled in. */
  async checkPerson(id, otp) {
    const person = this.#settings.person(id);
    const synology = person.synologyUsername && person.synologyPassword
      ? await this.#withSynology(id, otp, (session) => ({ userId: session.userId }))
      : null;

    let immich = null;
    const { immichApiKey } = this.#settings.immichPerson(id);
    if (immichApiKey) {
      const http = this.#http(this.#settings.immich, 'immich');
      try {
        const account = this.#immich({ immichApiKey }, http);
        await account.connect();
        immich = { name: account.profile.name, email: account.profile.email };
      } finally {
        http.close();
      }
    }
    return { synology, immich, settings: this.getSettings() };
  }

  async fetchAlbums(id, otp) {
    const { albums, otherSources } = await this.#withSynology(id, otp, async (session) => {
      const list = await session.ownAlbums();
      return { albums: list, otherSources: list.length === 0 ? await session.otherSources() : null };
    });
    this.#albums.set(id, albums);
    const username = this.#settings.person(id).synologyUsername.toLowerCase();
    const { counts, error } = await this.#immichCounts(id);

    return {
      albums: albums.map((album) => {
        const link = this.#links.get(`${id}:${album.id}`);
        return {
          id: album.id,
          name: album.name,
          count: album.item_count ?? 0,
          sharedWith: (album.additional?.sharing_info?.permission ?? []).map(({ name }) => name)
            .filter((name) => name && name.toLowerCase() !== username),
          syncedAt: link?.syncedAt ?? null,
          // null when unknown, for example because the album was deleted in Immich
          immichCount: counts?.get(link?.albumId) ?? null,
        };
      }),
      immichError: error,
      otherSources,
    };
  }

  /** Dry run unless apply is true. Progress is reported while it runs. */
  async copyAlbums({ personId, albumIds, apply, otp }, onProgress) {
    this.#requireIdle();
    const run = new AbortController();
    this.#run = run;
    const results = new Map(); // album id => result
    const http = this.#http(this.#settings.immich, 'immich');
    try {
      const account = this.#settings.immichPerson(personId);
      if (!account.immichApiKey) {
        throw new AppError('no-api-key', { name: account.name });
      }
      const all = this.#albums.get(personId) ?? [];
      const selected = all.filter(({ id }) => albumIds.includes(id));

      await this.#withSynology(personId, otp, async (synology) => {
        const people = this.#immichAccounts(http); // after the login, which remembers the Synology user id
        results.clear();
        await new Migration({
          synology,
          albumMakerId: personId,
          people,
          sharedSpacePerson: people.find(({ id }) => id === this.#sharedSpaceAccountId()),
          links: this.#links,
          checksums: this.#checksums,
          apply: apply === true,
          signal: run.signal,
          onProgress: (event) => {
            if (event.type === 'album-result') {
              results.set(event.albumId, event);
            }
            onProgress(event);
          },
        }).run(selected, all);
      });
      return { cancelled: false, results: [...results.values()] };
    } catch (error) {
      if (run.signal.aborted) {
        return { cancelled: true, results: [...results.values()] };
      }
      throw error;
    } finally {
      http.close();
      this.#run = null;
    }
  }

  cancel() {
    this.#run?.abort();
  }

  async close() {
    this.cancel();
    await this.#forgetSessions();
  }

  /** Runs a task with a logged in session, and logs in again when the old one expired. */
  async #withSynology(id, otp, task) {
    const existing = this.#sessions.get(id);
    if (existing?.synology.loggedIn) {
      try {
        return await task(existing.synology);
      } catch (error) {
        if (error.code !== 'synology-session') {
          throw error;
        }
      }
    }
    await this.#forgetSession(id, { keepAlbums: true });

    const person = this.#settings.person(id);
    if (!person.synologyUsername || !person.synologyPassword) {
      throw new AppError('no-synology-login', { name: person.name });
    }
    const http = this.#http(this.#settings.synology, 'synology');
    const synology = new Synology({
      http,
      url: this.#settings.synology.url,
      username: person.synologyUsername,
      deviceId: person.synologyDeviceId,
    });
    this.#sessions.set(id, { synology, http });
    await synology.login(person.synologyPassword, otp);
    await this.#settings.rememberLogin(id, { synologyUserId: synology.userId, synologyDeviceId: synology.deviceId });

    return task(synology);
  }

  #http({ url, allowSelfSigned }, server) {
    if (!url) {
      throw new AppError('no-server', { server });
    }
    return new HttpClient({ allowSelfSigned });
  }

  /** Number of photos per Immich album. The Synology albums are still useful when this fails. */
  async #immichCounts(id) {
    const account = this.#settings.immichPerson(id);
    if (!account.immichApiKey || !this.#settings.immich.url) {
      return { counts: null, error: null };
    }
    const http = this.#http(this.#settings.immich, 'immich');
    try {
      const albums = await this.#immich(account, http).ownedAlbums();
      return { counts: new Map(albums.map((album) => [album.id, album.assetCount])), error: null };
    } catch (error) {
      return { counts: null, error: { code: error.code ?? 'unexpected', details: error.details ?? { message: error.message } } };
    } finally {
      http.close();
    }
  }

  /** Everybody with an API key, together with the Synology users that are linked to that account. */
  #immichAccounts(http) {
    const people = this.#settings.people;
    return people.filter(({ immichApiKey }) => immichApiKey).map((account) => ({
      id: account.id,
      name: account.name,
      synologyUsers: people.filter((person) => (person.immichPersonId ?? person.id) === account.id),
      immich: this.#immich(account, http),
    }));
  }

  #sharedSpaceAccountId() {
    const id = this.#settings.sharedSpacePersonId;
    return id && this.#settings.immichPerson(id).id;
  }

  #immich({ immichApiKey }, http) {
    return new Immich({ http, url: this.#settings.immich.url, apiKey: immichApiKey });
  }

  #requireIdle() {
    if (this.#run) {
      throw new AppError('busy');
    }
  }

  async #forgetSessions() {
    await Promise.all([...this.#sessions.keys()].map((id) => this.#forgetSession(id)));
  }

  async #forgetSession(id, { keepAlbums = false } = {}) {
    const session = this.#sessions.get(id);
    this.#sessions.delete(id);
    if (!keepAlbums) {
      this.#albums.delete(id);
    }
    await session?.synology.logout();
    session?.http.close();
  }
}
