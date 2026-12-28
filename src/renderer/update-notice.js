import { call } from './backend.js';
import { h } from './dom.js';
import { openUpdateDialog } from './update-dialog.js';

/** Tells in the sidebar that there is a new version. */
export class UpdateNotice {
  #version = null;

  /** Returns the newer version, or null when this is the latest one. */
  async check() {
    const update = await call('checkForUpdate');
    this.#version = update?.version ?? null;
    return this.#version;
  }

  /**
   * Returns the elements to show, which are none without a newer version.
   * @param blocked true while photos are being copied, because the app restarts after an update
   */
  render(blocked) {
    if (!this.#version) {
      return [];
    }
    return [h('div', { class: 'update', role: 'status' },
      h('p', {}, `Versie ${this.#version} is beschikbaar`),
      h('button', { class: 'primary', disabled: blocked, onclick: () => openUpdateDialog(this.#version) }, 'Downloaden'),
      blocked && h('small', {}, 'Kan zodra het overzetten klaar is.'))];
  }
}
