import { call } from './backend.js';
import { countPerName, files, summarizeCleanup } from './cleanup-texts.js';
import { size } from './counts.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { ProgressPanel } from './progress-panel.js';

const MAX_VISIBLE_NAMES = 200; // the saved list contains all files

/** Removes thumbnails that Synology made from the Immich account of one person. */
export class CleanupView {
  #app;
  #person;
  #found = null; // { files, external } of the last search
  #summary = null;
  #error = null;
  #progressPanel = null; // during a run
  #elements = {};

  constructor(app, person) {
    this.#app = app;
    this.#person = person;
  }

  render() {
    this.#elements = {
      header: h('header', { class: 'page-header' }, h('h1', {}, `Opruimen bij ${this.#person.name}`)),
      notice: h('div', { class: 'notices', 'aria-live': 'polite' }),
      content: h('div', { class: 'space' },
        h('p', { class: 'explanation' },
          `Zoekt in het Immich-account van ${this.#account.name} naar verkleinde versies die Synology zelf maakt, zoals SYNOFILE_THUMB_M.jpg. Je ziet eerst wat er is gevonden. Daarna kun je het naar de prullenbak van Immich verplaatsen. In Synology verandert niets.`),
        h('div', { class: 'space-result' })),
      footer: h('footer', { class: 'actions' }),
    };
    this.#refresh();
    return Object.values(this.#elements);
  }

  onProgress(event) {
    this.#progressPanel?.showStep(event); // events may arrive just after the run has finished
  }

  /** The person whose Immich account is searched. */
  get #account() {
    return this.#person.immichPersonId ? this.#app.person(this.#person.immichPersonId) : this.#person;
  }

  #refresh() {
    this.#renderNotice();
    this.#elements.content.querySelector('.space-result').replaceChildren(...(this.#found ? this.#foundDetails(this.#found) : []));
    this.#elements.footer.replaceChildren(...(this.#progressPanel ? [this.#progressPanel.element] : this.#actions()));
  }

  #renderNotice() {
    this.#elements.notice.replaceChildren(...[
      this.#error && h('p', { class: 'notice error' }, this.#error),
      this.#summary && h('div', { class: 'notice' },
        h('p', {}, h('strong', {}, this.#summary.title), ` ${this.#summary.text}`)),
    ].filter(Boolean));
  }

  #foundDetails({ files: found, external }) {
    return [
      found.length === 0 && h('p', {}, 'Er zijn geen bestanden gevonden om op te ruimen.'),
      external > 0 && h('p', { class: 'warning' },
        `${files(external)} in een externe bibliotheek van Immich ${external === 1 ? 'blijft' : 'blijven'} staan, omdat Immich ze anders ook buiten Immich kan verwijderen.`),
      found.length > 0 && this.#names(found),
    ].filter(Boolean);
  }

  #names(found) {
    const names = countPerName(found);
    const bytes = found.reduce((sum, file) => sum + file.size, 0);
    return h('div', {},
      h('div', { class: 'section-header' },
        h('h2', {}, `${files(found.length)} gevonden, samen ${size(bytes)}`),
        h('button', { class: 'quiet', onclick: () => this.#saveList(found) }, 'Lijst opslaan')),
      h('p', { class: 'explanation' },
        'De app herkent ze alleen aan de naam. Zoek bij twijfel in Immich op een van deze namen en kijk of de echte foto er ook staat.'),
      h('ul', { class: 'missing' }, names.slice(0, MAX_VISIBLE_NAMES).map(({ filename, count }) =>
        h('li', {}, h('div', {}, filename), h('span', {}, `${count.toLocaleString('nl-NL')}×`)))),
      names.length > MAX_VISIBLE_NAMES && h('p', { class: 'explanation' },
        `Dit zijn de eerste ${MAX_VISIBLE_NAMES} namen. Sla de lijst op om alles te zien.`));
  }

  #actions() {
    const count = this.#found?.files.length ?? 0;
    return [
      h('span', { class: 'selection' }),
      h('button', { class: count > 0 ? null : 'primary', onclick: () => this.#search() }, count > 0 ? 'Opnieuw zoeken' : 'Zoeken'),
      count > 0 && h('button', { class: 'primary', onclick: () => this.#confirm() }, 'Naar prullenbak'),
    ].filter(Boolean);
  }

  #search() {
    return this.#run('Zoeken in Immich', async () => {
      const { result } = await call('findThumbnails', this.#person.id);
      this.#found = result;
    });
  }

  async #confirm() {
    const found = this.#found.files;
    const confirmed = await openDialog({
      title: `${files(found.length)} naar de prullenbak?`,
      content: [
        h('p', {}, `De gevonden bestanden gaan naar de prullenbak van het Immich-account van ${this.#account.name} en verdwijnen uit albums. In Synology verandert niets.`),
        h('p', { class: 'explanation' }, 'Immich verwijdert ze definitief als de prullenbak wordt geleegd, standaard na 30 dagen. Tot dan kun je ze terugzetten.'),
      ],
      submit: 'Naar prullenbak',
    });
    if (confirmed) {
      await this.#run('Opruimen in Immich', async () => {
        this.#summary = summarizeCleanup(await call('trashThumbnails', this.#person.id, found.map(({ id }) => id)));
      });
    }
  }

  /** The list is cleared first, because it is no longer right when a cleanup stops halfway. */
  async #run(title, task) {
    this.#progressPanel = new ProgressPanel({ title, text: 'Verbinding maken', onStop: () => call('cancel') });
    this.#found = null;
    this.#summary = null;
    this.#error = null;
    this.#app.setRunning(true);
    this.#refresh();
    try {
      await task();
    } catch (error) {
      this.#error = error.message;
    }
    this.#progressPanel = null;
    this.#app.setRunning(false);
    this.#refresh();
  }

  async #saveList(found) {
    const rows = found.map(({ filename, taken, size: bytes }) => [filename, taken.slice(0, 19).replace('T', ' '), bytes]);
    try {
      await call('saveCsv', `opruimen-${this.#person.name}.csv`, [['Bestand', 'Gemaakt', 'Grootte in bytes'], ...rows]);
    } catch (error) {
      this.#error = error.message;
      this.#renderNotice();
    }
  }
}
