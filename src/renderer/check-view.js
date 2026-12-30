import { call } from './backend.js';
import { checkReport } from './check-report.js';
import { reportRows, summarizeCheck } from './check-texts.js';
import { checkbox, field } from './dialogs.js';
import { h } from './dom.js';
import { withOtp } from './otp.js';
import { ProgressPanel } from './progress-panel.js';
import { MOMENTS } from './space-sources.js';

const PART_TITLES = {
  album: ({ name }) => `Controle: album ${name}`,
  space: () => 'Controle: persoonlijke ruimte',
  moments: () => 'Controle: Moments',
};

/** Checks whether everything of one person is in Immich, and shows what is not. */
export class CheckView {
  #app;
  #person;
  #momentsFolder = MOMENTS.folder;
  #compareContent = false;
  #report = null;
  #cancelled = false;
  #error = null;
  #progressPanel = null; // during a check
  #elements = {};

  constructor(app, person) {
    this.#app = app;
    this.#person = person;
  }

  render() {
    this.#elements = {
      header: h('header', { class: 'page-header' }, h('h1', {}, `Controle van ${this.#person.name}`)),
      notice: h('div', { class: 'notices', 'aria-live': 'polite' }),
      content: h('div', { class: 'space' },
        h('p', { class: 'explanation' },
          `Controleert of alle albums die ${this.#person.name} heeft gemaakt en alle foto's uit de persoonlijke ruimte en Moments in Immich staan. Er wordt niets gewijzigd. De gedeelde ruimte hoort er alleen bij als de foto's in een album zitten.`),
        this.#options(),
        h('div', { class: 'space-result' })),
      footer: h('footer', { class: 'actions' }),
    };
    this.#refresh();
    return Object.values(this.#elements);
  }

  onProgress(event) {
    if (!this.#progressPanel) {
      return; // events may arrive just after the check has finished
    }
    if (event.type === 'check-part') {
      this.#progressPanel.showOverall(PART_TITLES[event.part](event), event.done, event.total);
    } else {
      this.#progressPanel.showStep(event);
    }
  }

  /** A fieldset, so all options can be disabled together during a check. */
  #options() {
    const folder = field('Map van Moments in File Station', {
      value: this.#momentsFolder,
      spellcheck: 'false',
      oninput: ({ target }) => {
        this.#momentsFolder = target.value;
      },
    }, 'Laat dit leeg om Moments over te slaan.');
    folder.classList.add('folder');
    const compare = checkbox('Ook de inhoud vergelijken van foto\'s die niet worden gevonden', 'compareContent', this.#compareContent);
    compare.addEventListener('change', ({ target }) => {
      this.#compareContent = target.checked;
    });
    return h('fieldset', {},
      folder,
      compare,
      h('small', {}, 'Dit herkent ook foto\'s met een andere naam in Immich, maar leest elke niet gevonden foto helemaal uit Synology. Dat kan lang duren.'));
  }

  #renderNotice() {
    const summary = this.#report && summarizeCheck(this.#report, this.#person.name);
    this.#elements.notice.replaceChildren(...[
      this.#error && h('p', { class: 'notice error' }, this.#error),
      this.#cancelled && h('p', { class: 'notice' }, 'De controle is gestopt, dus er is geen rapport.'),
      summary && h('div', { class: 'notice' },
        h('p', {}, h('strong', { class: summary.complete ? 'good' : 'warning' }, summary.title), ` ${summary.text}`),
        !summary.complete && h('button', { class: 'quiet', onclick: () => this.#save() }, 'Rapport opslaan')),
    ].filter(Boolean));
  }

  #renderFooter() {
    this.#elements.footer.replaceChildren(...(this.#progressPanel ? [this.#progressPanel.element] : [
      h('span', { class: 'selection' }),
      h('button', { class: 'primary', onclick: () => this.#start() }, this.#report ? 'Opnieuw controleren' : 'Controleren'),
    ]));
  }

  async #start() {
    this.#progressPanel = new ProgressPanel({
      title: `Controle van ${this.#person.name}`,
      text: 'Verbinding maken',
      onStop: () => call('cancel'),
    });
    this.#report = null;
    this.#cancelled = false;
    this.#error = null;
    this.#app.setRunning(true);
    this.#refresh();
    try {
      const outcome = await withOtp(this.#person.name, (otp) => call('checkTransfer', {
        personId: this.#person.id, momentsFolder: this.#momentsFolder, compareContent: this.#compareContent, otp,
      }));
      this.#report = outcome?.report ?? null;
      this.#cancelled = outcome?.cancelled ?? false;
    } catch (error) {
      this.#error = error.message;
    }
    this.#progressPanel = null;
    this.#app.setRunning(false);
    this.#refresh();
  }

  async #save() {
    try {
      await call('saveCsv', `controle-${this.#person.name}.csv`, reportRows(this.#report, (id) => this.#app.person(id)));
    } catch (error) {
      this.#error = error.message;
      this.#renderNotice();
    }
  }

  #refresh() {
    const { content } = this.#elements;
    content.querySelector('fieldset').disabled = this.#progressPanel !== null;
    content.querySelector('.space-result').replaceChildren(
      ...(this.#report ? checkReport(this.#report, (id) => this.#app.person(id)) : []));
    this.#renderNotice();
    this.#renderFooter();
  }
}
