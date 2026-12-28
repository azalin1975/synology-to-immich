import { AppError } from '../core/app-error.js';
import { Synology } from '../core/synology.js';
import { createHttpClient } from './create-http-client.js';

/** Keeps people logged in to Synology between tasks. */
export class SynologySessions {
  #settings;
  #sessions = new Map(); // person id => { synology, http }

  constructor(settings) {
    this.#settings = settings;
  }

  /** Runs a task with a logged in session, and logs in again when the old one expired. */
  async use(personId, otp, task) {
    const existing = this.#sessions.get(personId);
    if (existing?.synology.loggedIn) {
      try {
        return await task(existing.synology);
      } catch (error) {
        if (error.code !== 'synology-session') {
          throw error;
        }
      }
    }
    await this.close(personId);
    return task(await this.#logIn(personId, otp));
  }

  async close(personId) {
    const session = this.#sessions.get(personId);
    this.#sessions.delete(personId);
    await session?.synology.logout();
    session?.http.close();
  }

  async closeAll() {
    await Promise.all([...this.#sessions.keys()].map((id) => this.close(id)));
  }

  async #logIn(personId, otp) {
    const person = this.#settings.person(personId);
    if (!person.synologyUsername || !person.synologyPassword) {
      throw new AppError('no-synology-login', { name: person.name });
    }
    const http = createHttpClient(this.#settings, 'synology');
    const synology = new Synology({
      http,
      url: this.#settings.synology.url,
      username: person.synologyUsername,
      deviceId: person.synologyDeviceId,
    });
    this.#sessions.set(personId, { synology, http });
    await synology.login(person.synologyPassword, otp);
    await this.#settings.rememberLogin(personId, {
      synologyUserId: synology.userId,
      synologyDeviceId: synology.deviceId,
    });
    return synology;
  }
}
