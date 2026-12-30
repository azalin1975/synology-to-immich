import { call } from './backend.js';
import { photos, size } from './counts.js';
import { checkbox, field, openDialog } from './dialogs.js';
import { h } from './dom.js';
import { missingReasonText } from './missing-reasons.js';
import { withOtp } from './otp.js';
import { ProgressPanel } from './progress-panel.js';
import { summarizeSpace } from './space-texts.js';

const TRIAL_SIZE = 10; // photos
const MAX_VISIBLE_FAILURES = 200; // the saved list contains all of them

/** Uploads all photos of one person from one source, as described in space-sources.js. */
export class SpaceView {
  #app;
  #person;
  #source;
  #folder; // undefined when the source is not a folder
  #result = null;
  #summary = null;
  #error = null;
  #progressPanel = null; // during a run
  #processed = 0; // photos in this run
  #elements = {};

  constructor(app, person, source) {
    this.#app = app;
    this.#person = person;
    this.#source = source;
    this.#folder = source.folder;
  }

  render() {
    this.#elements = {
      header: h('header', { class: 'page-header' }, h('h1', {}, `${this.#source.name} van ${this.#person.name}`)),
      notice: h('div', { class: 'notices', 'aria-live': 'polite' }),
      content: h('div', { class: 'space' },
        h('p', { class: 'explanation' }, this.#source.explanation(this.#person.name, this.#account.name)),
        this.#folder !== undefined && this.#folderField(),
        h('div', { class: 'space-result' })),
      footer: h('footer', { class: 'actions' }),
    };
    this.#refresh();
    return Object.values(this.#elements);
  }

  onProgress(event) {
    if (!this.#progressPanel) {
      return; // events may arrive just after the run has finished
    }
    this.#processed = event.step === 'uploading' ? event.done : 0;
    this.#progressPanel.showStep(event);
  }

  /** The person whose Immich account receives the photos. */
  get #account() {
    return this.#person.immichPersonId ? this.#app.person(this.#person.immichPersonId) : this.#person;
  }

  #renderNotice() {
    this.#elements.notice.replaceChildren(...[
      this.#error && h('p', { class: 'notice error' }, this.#error),
      this.#summary && h('div', { class: 'notice' },
        h('p', {}, h('strong', {}, this.#summary.title), ` ${this.#summary.text}`)),
    ].filter(Boolean));
  }

  #folderField() {
    const element = field('Map in File Station', {
      value: this.#folder,
      spellcheck: 'false',
      disabled: this.#progressPanel !== null,
      oninput: ({ target }) => this.#changeFolder(target.value),
    });
    element.classList.add('folder');
    return element;
  }

  /** The result of another folder says nothing about this one. */
  #changeFolder(folder) {
    this.#folder = folder;
    this.#result = null;
    this.#summary = null;
    this.#error = null;
    this.#refresh();
  }

  #renderResult() {
    const { content } = this.#elements;
    content.querySelector('.space-result').replaceChildren(...(this.#result ? this.#resultDetails(this.#result) : []));
    // Only the result is replaced, so the field keeps the focus while somebody types
    const input = content.querySelector('.folder input');
    if (input) {
      input.disabled = this.#progressPanel !== null;
    }
  }

  #resultDetails(result) {
    const { failed } = result;
    const rows = [
      ['In Synology', result.total],
      ['Al in Immich', result.present],
      result.applied && ['Nu geüpload', result.uploaded],
      ['Nog te uploaden', result.remaining, result.remaining > 0 && size(result.remainingBytes)],
      failed.length > 0 && ['Niet te uploaden', failed.length],
      result.ignored > 0 && [this.#folder ? 'Andere bestanden, overgeslagen' : 'Voorbeelden van Synology, overgeslagen', result.ignored],
    ].filter(Boolean);
    return [
      h('dl', { class: 'counts' }, rows.flatMap(([label, count, extra]) => [
        h('dt', {}, label),
        h('dd', {}, count.toLocaleString('nl-NL'), extra && ` (${extra})`),
      ])),
      result.uploadedLive > 0 && h('p', { class: 'warning' },
        `Bij ${photos(result.uploadedLive)} met bewegend beeld (Live Photo) is alleen de foto geüpload, niet het filmpje.`),
      failed.length > 0 && this.#failures(failed),
    ].filter(Boolean);
  }

  #failures(failed) {
    return h('div', {},
      h('div', { class: 'section-header' },
        h('h2', {}, 'Niet te uploaden'),
        h('button', { class: 'quiet', onclick: () => this.#saveFailures(failed) }, 'Lijst opslaan')),
      h('ul', { class: 'missing' }, failed.slice(0, MAX_VISIBLE_FAILURES).map(({ filename, reason }) =>
        h('li', {}, h('div', {}, filename, h('small', {}, missingReasonText(reason)))))),
      failed.length > MAX_VISIBLE_FAILURES && h('p', { class: 'explanation' },
        `Dit zijn de eerste ${MAX_VISIBLE_FAILURES}. Sla de lijst op om alles te zien.`));
  }

  #renderFooter() {
    this.#elements.footer.replaceChildren(...(this.#progressPanel ? [this.#progressPanel.element] : this.#startActions()));
  }

  #startActions() {
    const nothingLeft = this.#result?.remaining === 0;
    return [
      h('span', { class: 'selection' }),
      h('button', { onclick: () => this.#start({ apply: false }) }, 'Proefronde'),
      h('button', { class: 'primary', disabled: nothingLeft, onclick: () => this.#confirm() }, 'Uploaden naar Immich'),
    ];
  }

  async #confirm() {
    const { remaining, remainingBytes } = this.#result ?? {};
    const answer = await openDialog({
      title: `${this.#source.name} uploaden naar Immich?`,
      content: [
        h('p', {}, `De foto's komen in het Immich-account van ${this.#account.name}. In Synology verandert niets.`),
        this.#result
          ? h('p', {}, `Nog te uploaden: ${photos(remaining)}, samen ${size(remainingBytes)}. Controleer of de schijf van Immich genoeg ruimte heeft.`)
          : h('p', { class: 'warning' }, 'Er is nog geen proefronde gedaan, dus het is niet bekend om hoeveel foto\'s het gaat.'),
        h('p', { class: 'explanation' }, 'Dit kan uren duren. Houd de computer aan. Na een onderbreking gaat een nieuwe upload verder met wat nog ontbreekt.'),
        checkbox(`Eerst proberen met ${TRIAL_SIZE} foto's`, 'trial', false),
      ],
      submit: 'Uploaden',
      onSubmit: ({ trial }) => ({ limit: trial === 'on' ? TRIAL_SIZE : undefined }),
    });
    if (answer) {
      await this.#start({ apply: true, ...answer });
    }
  }

  async #start({ apply, limit }) {
    this.#progressPanel = new ProgressPanel({
      title: apply ? `${this.#source.name} uploaden naar Immich` : 'Proefronde',
      text: 'Verbinding maken',
      onStop: () => call('cancel'),
    });
    this.#processed = 0;
    this.#result = null;
    this.#summary = null;
    this.#error = null;
    this.#app.setRunning(true);
    this.#refresh();
    try {
      const outcome = await withOtp(this.#person.name, (otp) =>
        call('uploadSpace', { personId: this.#person.id, folder: this.#folder, apply, limit, otp }));
      if (outcome) {
        this.#result = outcome.result;
        this.#summary = summarizeSpace(outcome.result, { apply, cancelled: outcome.cancelled });
      }
    } catch (error) {
      this.#error = this.#interruptedText(error);
    }
    this.#progressPanel = null;
    this.#app.setRunning(false);
    this.#refresh();
  }

  #interruptedText({ message }) {
    return this.#processed > 0
      ? `${message} De upload is gestopt na ${photos(this.#processed)}. Start hem opnieuw om verder te gaan met wat nog ontbreekt.`
      : message;
  }

  async #saveFailures(failed) {
    const rows = failed.map(({ filename, taken, reason }) => [
      filename,
      taken ? new Date(taken * 1000).toISOString().slice(0, 19).replace('T', ' ') : '',
      missingReasonText(reason),
    ]);
    try {
      await call('saveCsv', `niet-geupload-${this.#person.name}.csv`, [['Bestand', 'Gemaakt', 'Reden'], ...rows]);
    } catch (error) {
      this.#error = error.message;
      this.#renderNotice();
    }
  }

  #refresh() {
    this.#renderNotice();
    this.#renderResult();
    this.#renderFooter();
  }
}
