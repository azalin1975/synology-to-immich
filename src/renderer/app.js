import { AboutView } from './about-view.js';
import { call } from './backend.js';
import { h } from './dom.js';
import { personDot } from './person-dot.js';
import { PersonView } from './person-view.js';
import { SettingsView } from './settings-view.js';
import { UpdateNotice } from './update-notice.js';

// Clearly different from each other, also for people who are color blind
const COLORS = ['#2a84a4', '#e08e0b', '#7a4fa3', '#4c9a5b', '#c2577e', '#5b7be0', '#8a6d3b', '#2fa39a'];

/** The window as a whole: the sidebar and the view that is chosen there. */
export class App {
  settings = null;
  #running = false;
  #current = 'settings'; // 'settings', 'about' or a person id
  #settingsView = new SettingsView(this);
  #aboutView;
  #updateNotice = new UpdateNotice();
  #personViews = new Map(); // person id => PersonView

  async start() {
    window.api.onProgress((event) => this.#personViews.get(this.#current)?.onProgress(event));
    this.#aboutView = new AboutView(await call('getAbout'), () => this.checkForUpdate());
    this.settings = await call('getSettings');
    this.#current = this.#albumMakers()[0]?.id ?? 'settings';
    this.renderSidebar();
    this.renderMain();
    // Without internet the app works as usual. The user can check again under Over dit programma
    this.checkForUpdate().catch(() => {});
  }

  /** Returns the newer version, or null when this is the latest one. */
  async checkForUpdate() {
    const version = await this.#updateNotice.check();
    this.renderSidebar();
    return version;
  }

  get people() {
    return this.settings.people.map((person, index) => ({ ...person, color: COLORS[index % COLORS.length] }));
  }

  person(id) {
    return this.people.find((person) => person.id === id);
  }

  /** Accounts may have changed, so albums have to be fetched again. */
  setSettings(settings) {
    this.settings = settings;
    this.#personViews.clear();
    this.renderSidebar();
    this.renderMain();
  }

  /** Results of a run stay on screen, so switching is blocked until it is finished. */
  setRunning(running) {
    this.#running = running;
    this.renderSidebar();
    this.#personViews.get(this.#current)?.setRunning(running);
  }

  renderSidebar() {
    const makers = this.#albumMakers();
    document.getElementById('sidebar').replaceChildren(
      h('p', { class: 'app-name' }, 'Synology to Immich'),
      h('div', { class: 'nav-people' }, makers.length > 0
        ? makers.map((person) => this.#navLink(person.id, personDot(person), person.name))
        : h('p', { class: 'nav-empty' }, 'Voeg bij Instellingen iemand met een Synology-account toe.')),
      ...this.#updateNotice.render(this.#running),
      h('div', { class: 'nav-app' }, this.#navLink('settings', 'Instellingen'), this.#navLink('about', 'Over dit programma')));
  }

  renderMain() {
    const main = document.getElementById('main');
    main.replaceChildren(...this.#view().render());
  }

  #navLink(id, ...content) {
    return h('button', {
      class: 'nav-link',
      'aria-current': id === this.#current ? 'page' : null,
      disabled: this.#running && id !== this.#current,
      onclick: () => {
        this.#current = id;
        this.renderSidebar();
        this.renderMain();
      },
    }, ...content);
  }

  #albumMakers() {
    return this.people.filter(({ synologyUsername }) => synologyUsername);
  }

  #view() {
    if (this.#current === 'settings') {
      return this.#settingsView;
    }
    if (this.#current === 'about') {
      return this.#aboutView;
    }
    if (!this.#personViews.has(this.#current)) {
      this.#personViews.set(this.#current, new PersonView(this, this.person(this.#current)));
    }
    return this.#personViews.get(this.#current);
  }
}
