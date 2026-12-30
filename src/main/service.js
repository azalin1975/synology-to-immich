import { AppError } from '../core/app-error.js';
import { homeFolder } from '../core/home-folder.js';
import { Immich } from '../core/immich.js';
import { Migration } from '../core/migration.js';
import { PhotoUploader } from '../core/photo-uploader.js';
import { sharedFolder } from '../core/shared-folder.js';
import { SharedFolderSync } from '../core/shared-folder-sync.js';
import { SpaceUploader } from '../core/space-uploader.js';
import { ThumbnailCleaner } from '../core/thumbnail-cleaner.js';
import { TransferCheck } from '../core/transfer-check.js';
import { createHttpClient } from './create-http-client.js';
import { createSettingsFile, openSettingsFile } from './settings-file.js';
import { SynologySessions } from './synology-sessions.js';

/** Everything the interface can ask for, independent of Electron. */
export class Service {
  #settings;
  #links;
  #sessions;
  #albums = new Map(); // person id => albums from Synology
  #checksumStore;
  #run = null; // AbortController of the current run

  constructor({ settings, links, checksumStore }) {
    this.#settings = settings;
    this.#links = links;
    this.#checksumStore = checksumStore;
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
    await this.#settings.saveServers(servers);
    await this.#forgetEverybody();
    return this.getSettings();
  }

  /** The contents of an export file. Passwords and API keys are only included when a password encrypts them. */
  exportSettings(password) {
    return createSettingsFile({
      settings: this.#settings.exportData({ includeSecrets: Boolean(password) }),
      albumLinks: this.#links.all,
    }, password);
  }

  /** Replaces the servers and the people, and adds the albums that were copied before. */
  async importSettings(file, password) {
    this.#requireIdle();
    const { settings, albumLinks } = await openSettingsFile(file, password);
    await this.#settings.importData(settings);
    await this.#links.merge(albumLinks);
    await this.#forgetEverybody();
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
    const results = new Map(); // album id => result
    const cancelled = await this.#runCancellable((http, signal) =>
      this.#migrate(request, { http, signal, results, onProgress }));
    return { cancelled, results: [...results.values()] };
  }

  /**
   * Uploads the Personal Space of a person, or only a folder in their home folder. Dry run unless apply is true.
   * The result is null when it was cancelled before the photos were compared.
   */
  async uploadSpace({ personId, folder, apply, limit, otp }, onProgress) {
    const path = folder === undefined ? null : homeFolder(folder);
    const account = this.#immichAccountOf(personId);
    let uploader = null;
    const cancelled = await this.#runCancellable((http, signal) =>
      this.#sessions.use(personId, otp, (synology) => {
        uploader = new SpaceUploader({
          synology,
          account: { name: account.name, immich: this.#immich(account, http) },
          folder: path,
          photoUploader: new PhotoUploader({ synology, checksums: this.#checksumStore.checksums, signal, onProgress }),
          checksums: this.#checksumStore.checksums,
          apply: apply === true,
          limit,
          signal,
          onProgress,
        });
        return uploader.run();
      }));
    return { cancelled, result: uploader?.result ?? null };
  }

  /**
   * Checks whether everything of a person is in Immich. Changes nothing.
   * The report, as described in TransferCheck, is null when it was cancelled.
   * @param momentsFolder an empty text skips Moments
   * @param compareContent also downloads photos that are not found, to compare what is in them
   */
  async checkTransfer({ personId, momentsFolder = '', compareContent, otp }, onProgress) {
    const folder = momentsFolder.trim() === '' ? null : homeFolder(momentsFolder);
    this.#immichAccountOf(personId); // fails before the login when there is no account
    let report = null;
    const cancelled = await this.#runCancellable((http, signal) =>
      this.#sessions.use(personId, otp, async (synology) => {
        report = await new TransferCheck({
          synology,
          personId,
          ...this.#peopleForRun(http),
          momentsFolder: folder,
          compareContent: compareContent === true,
          signal,
          onProgress,
        }).run();
      }));
    return { cancelled, report };
  }

  /**
   * Checks whether the folder of the Shared Space, or a folder in it, is completely in the Immich account
   * of the person chosen for the Shared Space. Uploads what is missing only when apply is true.
   * The report, as described in SharedFolderSync, is null when it was cancelled before the check had finished.
   * @param personId whose Synology login reads the folder
   */
  async syncSharedFolder({ personId, folder, compareContent, apply, completeAlbums, otp }, onProgress) {
    const path = sharedFolder(folder);
    if (!this.#settings.sharedSpacePersonId) {
      throw new AppError('no-shared-space-person');
    }
    const account = this.#immichAccountOf(this.#settings.sharedSpacePersonId);
    const { checksums } = this.#checksumStore;
    let sync = null;
    const cancelled = await this.#runCancellable((http, signal) =>
      this.#sessions.use(personId, otp, (synology) => {
        sync = new SharedFolderSync({
          synology,
          account: { id: account.id, name: account.name, immich: this.#immich(account, http) },
          folder: path,
          photoUploader: new PhotoUploader({ synology, checksums, signal, onProgress }),
          checksums,
          compareContent: compareContent === true,
          apply: apply === true,
          completeAlbums: completeAlbums === true,
          signal,
          onProgress,
        });
        return sync.run();
      }));
    return { cancelled, report: sync?.report ?? null };
  }

  /** Changes nothing. The result, as described in ThumbnailCleaner, is null when it was cancelled. */
  async findThumbnails(personId, onProgress) {
    const account = this.#immichAccountOf(personId);
    let result = null;
    const cancelled = await this.#runCancellable(async (http, signal) => {
      result = await new ThumbnailCleaner({ immich: this.#immich(account, http), signal, onProgress }).find();
    });
    return { cancelled, result };
  }

  /** Moves thumbnails to the trash of Immich. Only pass the ids of files that the user has seen and wants to remove. */
  async trashThumbnails(personId, assetIds, onProgress) {
    const account = this.#immichAccountOf(personId);
    let trashed = 0;
    const cancelled = await this.#runCancellable((http, signal) =>
      new ThumbnailCleaner({ immich: this.#immich(account, http), signal, onProgress }).trash(assetIds, (count) => {
        trashed = count;
      }));
    return { cancelled, trashed };
  }

  cancel() {
    this.#run?.abort();
  }

  async close() {
    this.cancel();
    this.#albums.clear();
    await this.#sessions.closeAll();
  }

  /** Only one run at a time. Returns whether it was cancelled. */
  async #runCancellable(task) {
    this.#requireIdle();
    const run = new AbortController();
    this.#run = run;
    try {
      await this.#withImmichHttp((http) => task(http, run.signal));
      return false;
    } catch (error) {
      if (run.signal.aborted) {
        return true;
      }
      throw error;
    } finally {
      this.#run = null;
      await this.#checksumStore.save(); // also after a failure, because a run can take hours
    }
  }

  /** The settings of the Immich account that the photos of this person go to. */
  #immichAccountOf(personId) {
    const account = this.#settings.immichPerson(personId);
    if (!account.immichApiKey) {
      throw new AppError('no-api-key', { name: account.name });
    }
    return account;
  }

  /** Fills results while it runs, so they are also available after cancelling. */
  async #migrate({ personId, albumIds, apply, uploadMissing, otp }, { http, signal, results, onProgress }) {
    this.#immichAccountOf(personId); // fails before the login when there is no account
    const all = this.#albums.get(personId) ?? [];
    const selected = all.filter(({ id }) => albumIds.includes(id));

    await this.#sessions.use(personId, otp, async (synology) => {
      results.clear(); // this starts again when the Synology session has expired
      await new Migration({
        synology,
        albumMakerId: personId,
        ...this.#peopleForRun(http),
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

  /**
   * What Migration and TransferCheck need to know about everybody.
   * Ask for it after the login, which remembers the Synology user id.
   */
  #peopleForRun(http) {
    const people = this.#immichAccounts(http);
    return {
      people,
      sharedSpacePerson: people.find(({ id }) => id === this.#sharedSpaceAccountId()),
      links: this.#links,
      checksums: this.#checksumStore.checksums,
    };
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

  /** Forgets what was read from the servers. */
  async #forgetEverybody() {
    await this.#checksumStore.clear(); // photo numbers belong to one Synology
    this.#albums.clear();
    await this.#sessions.closeAll();
  }

  async #forgetPerson(id) {
    this.#albums.delete(id);
    await this.#sessions.close(id);
  }
}
