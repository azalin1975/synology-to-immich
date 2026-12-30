import { AlbumsView } from './albums-view.js';
import { CheckView } from './check-view.js';
import { CleanupView } from './cleanup-view.js';
import { h } from './dom.js';
import { SharedFolderView } from './shared-folder-view.js';
import { MOMENTS, PERSONAL_SPACE } from './space-sources.js';
import { SpaceView } from './space-view.js';

const TABS = {
  albums: 'Albums', space: 'Persoonlijke ruimte', moments: 'Moments', shared: 'Gedeelde map', check: 'Controle', cleanup: 'Opruimen',
};

/** Everything that can be copied for one person, with a tab for each kind, one to check it all and one to clean up. */
export class PersonView {
  #views;
  #current = 'albums';
  #running = false;
  #tabs = null;

  constructor(app, person) {
    this.#views = {
      albums: new AlbumsView(app, person),
      space: new SpaceView(app, person, PERSONAL_SPACE),
      moments: new SpaceView(app, person, MOMENTS),
      shared: new SharedFolderView(app, person),
      check: new CheckView(app, person),
      cleanup: new CleanupView(app, person),
    };
  }

  render() {
    this.#tabs = h('nav', { class: 'tabs', 'aria-label': 'Wat wil je overzetten, controleren of opruimen' });
    this.#renderTabs();
    return [this.#tabs, ...this.#views[this.#current].render()];
  }

  onProgress(event) {
    this.#views[this.#current].onProgress(event);
  }

  /** Another tab cannot be opened during a run, because it would not show the progress. */
  setRunning(running) {
    this.#running = running;
    this.#renderTabs();
  }

  #renderTabs() {
    this.#tabs.replaceChildren(...Object.entries(TABS).map(([name, text]) => h('button', {
      'aria-current': name === this.#current ? 'page' : null,
      disabled: this.#running && name !== this.#current,
      onclick: () => this.#open(name),
    }, text)));
  }

  #open(name) {
    this.#current = name;
    this.#renderTabs();
    this.#tabs.parentElement.replaceChildren(this.#tabs, ...this.#views[name].render());
  }
}
