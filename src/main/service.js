import { AppError } from '../core/app-error.js';
import { Immich } from '../core/immich.js';
import { Migration } from '../core/migration.js';
import { createHttpClient } from './create-http-client.js';
import { SynologySessions } from './synology-sessions.js';

/** Everything the interface can ask for, independent of Electron. */
export class Service {
  #settings;
  #links;
  #sessions;
  #albums = new Map(); // person id => albums from Synology
  #checksums = new Map(); // of photos that had to be downloaded to recognize them
  #run = null; // AbortController of the current run

  constructor({ settings, links }) {
    this.#settings = settings;
    this.#links = links;
    this.#sessions = new SynologySessions(settings);
  }

  get isRunning() {
    return this.#run !== null;
  }

  getSettings() {
    return this.#settings.publicView();
  }

  async saveServers(servers) {
    this.#requireIdle();
    this.#checksums.clear(); // photo numbers belong to one Synology
    await this.#settings.saveServers(servers);
    this.#albums.clear();
    await this.#sessions.closeAll();
    return this.getSettings();
  }

  async saveSharedSpacePerson(id) {
    await this.#settings.saveSharedSpacePerson(id);
    return this.getSettings();
  }

  async savePerson(person) {
    this.#requireIdle();
    const id = await this.#settings.savePerson(person);
    await this.#forgetPerson(id);
    return { id, settings: this.getSettings() };
  }

  async removePerson(id) {
    this.#requireIdle();
    await this.#forgetPerson(id);
    await this.#settings.removePerson(id);
    return this.getSettings();
  }

  /** Tries both accounts of a person. Returns null for an account that is not filled in. */
  async checkPerson(id, otp) {
    const person = this.#settings.person(id);
    const synology = person.synologyUsername && person.synologyPassword
      ? await this.#sessions.use(id, otp, (session) => ({ userId: session.userId }))
      : null;
    const immich = await this.#checkImmich(this.#settings.immichPerson(id));
    return { synology, immich, settings: this.getSettings() };
  }

  async fetchAlbums(id, otp) {
    const { albums, otherSources } = await this.#sessions.use(id, otp, async (session) => {
      const list = await session.ownAlbums();
      return { albums: list, otherSources: list.length === 0 ? await session.otherSources() : null };
    });
    this.#albums.set(id, albums);
    const { counts, error } = await this.#immichCounts(this.#settings.immichPerson(id));

    return {
      albums: albums.map((album) => this.#describeAlbum(id, album, counts)),
      immichError: error,
      otherSources,
    };
  }

  /** Dry run unless apply is true. Missing photos are only uploaded when uploadMissing is true as well. Progress is reported while it runs. */
  async copyAlbums(request, onProgress) {
    this.#requireIdle();
    const run = new AbortController();
    this.#run = run;
    const results = new Map(); // album id => result
    try {
      await this.#withImmichHttp((http) => this.#migrate(request, { http, signal: run.signal, results, onProgress }));
      return { cancelled: false, results: [...results.values()] };
    } catch (error) {
      if (run.signal.aborted) {
        return { cancelled: true, results: [...results.values()] };
      }
      throw error;
    } finally {
      this.#run = null;
    }
  }

  cancel() {
    this.#run?.abort();
  }

  async close() {
    this.cancel();
    this.#albums.clear();
    await this.#sessions.closeAll();
  }

  /** Fills results while it runs, so they are also available after cancelling. */
  async #migrate({ personId, albumIds, apply, uploadMissing, otp }, { http, signal, results, onProgress }) {
    const account = this.#settings.immichPerson(personId);
    if (!account.immichApiKey) {
      throw new AppError('no-api-key', { name: account.name });
    }
    const all = this.#albums.get(personId) ?? [];
    const selected = all.filter(({ id }) => albumIds.includes(id));

    await this.#sessions.use(personId, otp, async (synology) => {
      results.clear(); // this starts again when the Synology session has expired
      const people = this.#immichAccounts(http); // after the login, which remembers the Synology user id
      await new Migration({
        synology,
        albumMakerId: personId,
        people,
        sharedSpacePerson: people.find(({ id }) => id === this.#sharedSpaceAccountId()),
        links: this.#links,
        checksums: this.#checksums,
        apply: apply === true,
        uploadMissing: uploadMissing === true,
        signal,
        onProgress: (event) => {
          if (event.type === 'album-result') {
            results.set(event.albumId, event);
          }
          onProgress(event);
        },
      }).run(selected, all);
    });
  }

  #describeAlbum(personId, album, immichCounts) {
    const username = this.#settings.person(personId).synologyUsername.toLowerCase();
    const link = this.#links.get(`${personId}:${album.id}`);
    return {
      id: album.id,
      name: album.name,
      count: album.item_count ?? 0,
      sharedWith: (album.additional?.sharing_info?.permission ?? []).map(({ name }) => name)
        .filter((name) => name && name.toLowerCase() !== username),
      syncedAt: link?.syncedAt ?? null,
      // null when unknown, for example because the album was deleted in Immich
      immichCount: immichCounts?.get(link?.albumId) ?? null,
    };
  }

  async #checkImmich(account) {
    if (!account.immichApiKey) {
      return null;
    }
    return this.#withImmichHttp(async (http) => {
      const immich = this.#immich(account, http);
      await immich.connect();
      return { name: immich.profile.name, email: immich.profile.email };
    });
  }

  /** Number of photos per Immich album. The Synology albums are still useful when this fails. */
  async #immichCounts(account) {
    if (!account.immichApiKey || !this.#settings.immich.url) {
      return { counts: null, error: null };
    }
    try {
      const albums = await this.#withImmichHttp((http) => this.#immich(account, http).ownedAlbums());
      return { counts: new Map(albums.map((album) => [album.id, album.assetCount])), error: null };
    } catch (error) {
      return { counts: null, error: { code: error.code ?? 'unexpected', details: error.details ?? { message: error.message } } };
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

  async #withImmichHttp(task) {
    const http = createHttpClient(this.#settings, 'immich');
    try {
      return await task(http);
    } finally {
      http.close();
    }
  }

  #requireIdle() {
    if (this.isRunning) {
      throw new AppError('busy');
    }
  }

  async #forgetPerson(id) {
    this.#albums.delete(id);
    await this.#sessions.close(id);
  }
}
