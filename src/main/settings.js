import { randomUUID } from 'node:crypto';
import { AppError } from '../core/app-error.js';
import { readJson, writeJson } from './json-file.js';

const SECRETS = ['synologyPassword', 'synologyDeviceId', 'immichApiKey'];
const EMPTY = {
  synology: { url: '', allowSelfSigned: true },
  immich: { url: '', allowSelfSigned: false },
  sharedSpacePersonId: null,
  people: [],
};

/**
 * Settings on disk. Secrets are encrypted with the keyring of the operating
 * system. Without a keyring they are only kept in memory until the app closes.
 */
export class Settings {
  #file;
  #vault;
  #data;
  #secrets = new Map(); // person id => { synologyPassword, ... }

  /** @param vault { available, encrypt(text): string, decrypt(text): string } */
  static async load(file, vault) {
    const instance = new Settings();
    instance.#file = file;
    instance.#vault = vault;
    instance.#data = { ...structuredClone(EMPTY), ...await readJson(file, {}) };
    for (const person of instance.#data.people) {
      instance.#secrets.set(person.id, instance.#decrypt(person.secrets ?? {}));
      delete person.secrets;
    }
    return instance;
  }

  get synology() {
    return this.#data.synology;
  }

  get immich() {
    return this.#data.immich;
  }

  get sharedSpacePersonId() {
    return this.#data.sharedSpacePersonId;
  }

  /** People including their secrets. Never send this to the interface. */
  get people() {
    return this.#data.people.map((person) => ({ ...person, ...this.#secrets.get(person.id) }));
  }

  /** The person whose Immich account is used: the person itself, or the one it is linked to. */
  immichPerson(id) {
    const person = this.person(id);
    return person.immichPersonId ? this.person(person.immichPersonId) : person;
  }

  person(id) {
    const person = this.people.find((candidate) => candidate.id === id);
    if (!person) {
      throw new AppError('person-not-found');
    }
    return person;
  }

  /** What the interface may see: only whether a secret is filled in. */
  publicView() {
    return {
      ...structuredClone(this.#data),
      people: this.people.map(({ synologyPassword, synologyDeviceId, immichApiKey, ...person }) => ({
        ...person,
        hasSynologyPassword: Boolean(synologyPassword),
        hasImmichApiKey: Boolean(immichApiKey),
      })),
      secretsAreStored: this.#vault.available,
    };
  }

  /**
   * Everything that another computer needs. The device id is never included,
   * because it lets somebody skip the verification code of Synology.
   */
  exportData({ includeSecrets }) {
    return {
      synology: { ...this.synology },
      immich: { ...this.immich },
      sharedSpacePersonId: this.sharedSpacePersonId,
      people: this.people.map(({ synologyPassword, synologyDeviceId, immichApiKey, ...person }) => ({
        ...person,
        ...includeSecrets && { synologyPassword, immichApiKey },
      })),
    };
  }

  /** Replaces everything by the result of exportData. Changes nothing when that is not valid. */
  async importData({ synology, immich, sharedSpacePersonId, people }) {
    const imported = new Settings();
    imported.#data = { ...cleanServers({ synology, immich }), sharedSpacePersonId: null, people };
    imported.#data.people = people.map(({ id, synologyUserId, ...input }) => (
      { id, synologyUserId: synologyUserId ?? null, ...imported.#validatePerson(id, input) }));
    imported.#data.sharedSpacePersonId = sharedSpacePersonId ? imported.person(sharedSpacePersonId).id : null;
    for (const person of people) {
      imported.#secrets.set(person.id, {});
      imported.#updateSecrets(person, person);
    }
    this.#data = imported.#data;
    this.#secrets = imported.#secrets;
    await this.#save();
  }

  async saveServers(servers) {
    Object.assign(this.#data, cleanServers(servers));
    await this.#save();
  }

  async saveSharedSpacePerson(id) {
    this.#data.sharedSpacePersonId = id === null ? null : this.person(id).id;
    await this.#save();
  }

  /** Adds a person when the id is unknown. Returns the id. */
  async savePerson({ id, synologyPassword, immichApiKey, ...input }) {
    const values = this.#validatePerson(id, input);
    const person = this.#data.people.find((candidate) => candidate.id === id) ?? this.#addPerson();
    if (person.synologyUsername !== values.synologyUsername) {
      this.#forgetSynologyLogin(person);
    }
    Object.assign(person, values);
    this.#updateSecrets(person, { synologyPassword, immichApiKey });
    await this.#save();
    return person.id;
  }

  async rememberLogin(id, { synologyUserId, synologyDeviceId }) {
    this.#data.people.find((person) => person.id === id).synologyUserId = synologyUserId;
    this.#secrets.get(id).synologyDeviceId = synologyDeviceId ?? undefined;
    await this.#save();
  }

  async removePerson(id) {
    this.#data.people = this.#data.people.filter((person) => person.id !== id);
    this.#data.people.filter((person) => person.immichPersonId === id).forEach((person) => {
      person.immichPersonId = null;
    });
    this.#secrets.delete(id);
    if (this.#data.sharedSpacePersonId === id) {
      this.#data.sharedSpacePersonId = null;
    }
    await this.#save();
  }

  /** Returns the cleaned values, or throws when they cannot be saved. */
  #validatePerson(id, { name, synologyUsername, immichPersonId }) {
    const cleanName = String(name ?? '').trim();
    const username = String(synologyUsername ?? '').trim();
    if (cleanName === '') {
      throw new AppError('name-required');
    }
    const others = this.#data.people.filter((person) => person.id !== id);
    if (username && others.some((person) => person.synologyUsername.toLowerCase() === username.toLowerCase())) {
      throw new AppError('username-in-use', { username });
    }
    // Links are one level deep: always to somebody with an own Immich account
    const linkedTo = immichPersonId ? this.person(immichPersonId) : null;
    const isLinkedTo = others.some((person) => person.immichPersonId === id);
    if (linkedTo && (linkedTo.id === id || linkedTo.immichPersonId || isLinkedTo)) {
      throw new AppError('invalid-link', { name: cleanName, target: linkedTo.name });
    }
    return { name: cleanName, synologyUsername: username, immichPersonId: linkedTo?.id ?? null };
  }

  #addPerson() {
    const person = { id: randomUUID(), synologyUsername: '', synologyUserId: null };
    this.#data.people.push(person);
    this.#secrets.set(person.id, {});
    return person;
  }

  #forgetSynologyLogin(person) {
    person.synologyUserId = null;
    const secrets = this.#secrets.get(person.id);
    delete secrets.synologyPassword;
    delete secrets.synologyDeviceId;
  }

  /** Empty secrets are left as they were, because the interface never receives them. */
  #updateSecrets({ id, immichPersonId }, { synologyPassword, immichApiKey }) {
    const secrets = this.#secrets.get(id);
    if (synologyPassword) {
      secrets.synologyPassword = synologyPassword;
    }
    if (immichPersonId) {
      delete secrets.immichApiKey; // the account of somebody else is used
    } else if (immichApiKey?.trim()) {
      secrets.immichApiKey = immichApiKey.trim();
    }
  }

  async #save() {
    await writeJson(this.#file, {
      ...this.#data,
      people: this.#data.people.map((person) => ({ ...person, secrets: this.#encrypt(this.#secrets.get(person.id)) })),
    });
  }

  #encrypt(secrets) {
    if (!this.#vault.available) {
      return {};
    }
    const filled = SECRETS.filter((key) => secrets[key]);
    return Object.fromEntries(filled.map((key) => [key, this.#vault.encrypt(secrets[key])]));
  }

  #decrypt(secrets) {
    const result = {};
    for (const [key, value] of Object.entries(this.#vault.available ? secrets : {})) {
      try {
        result[key] = this.#vault.decrypt(value);
      } catch {
        // Encrypted with another keyring: the user has to fill it in again
      }
    }
    return result;
  }
}

function cleanServers({ synology, immich }) {
  return {
    synology: { url: cleanUrl(synology.url), allowSelfSigned: Boolean(synology.allowSelfSigned) },
    immich: { url: cleanUrl(immich.url).replace(/\/api$/, ''), allowSelfSigned: Boolean(immich.allowSelfSigned) },
  };
}

function cleanUrl(value) {
  const text = String(value ?? '').trim();
  if (text === '') {
    return '';
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new AppError('invalid-url', { url: text });
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new AppError('invalid-url', { url: text });
  }
  return (url.origin + url.pathname).replace(/\/+$/, '');
}
