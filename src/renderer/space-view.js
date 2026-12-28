import { call } from './backend.js';
import { photos, size } from './counts.js';
import { checkbox, openDialog } from './dialogs.js';
import { h } from './dom.js';
import { missingReasonText } from './missing-reasons.js';
import { withOtp } from './otp.js';
import { spaceProgressText, summarizeSpace } from './space-texts.js';

const TRIAL_SIZE = 10; // photos
const MAX_VISIBLE_FAILURES = 200; // the saved list contains all of them

/** Uploads all photos in the Personal Space of one person. */
export class SpaceView {
  #app;
  #person;
  #result = null;
  #summary = null;
  #error = null;
  #run = null; // { text, done, total, stopping }
  #elements = {};
  #progress = null; // elements that change during a run

  constructor(app, person) {
    this.#app = app;
    this.#person = person;
  }

  render() {
    this.#elements = {
      header: h('header', { class: 'page-header' }, h('h1', {}, `Persoonlijke ruimte van ${this.#person.name}`)),
      notice: h('div', { class: 'notices', 'aria-live': 'polite' }),
      content: h('div', { class: 'space' }),
      footer: h('footer', { class: 'actions' }),
    };
    this.#refresh();
    return Object.values(this.#elements);
  }

  onProgress(event) {
    if (!this.#run) {
      return; // events may arrive just after the run has finished
    }
    Object.assign(this.#run, { text: spaceProgressText(event), done: event.done, total: event.total });
    this.#updateProgress();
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

  #renderContent() {
    this.#elements.content.replaceChildren(
      h('p', { class: 'explanation' },
        `Zet alle foto's en video's uit de persoonlijke ruimte van ${this.#person.name} in het Immich-account van ${this.#account.name}, ook als ze niet in een album zitten. Wat al in Immich staat, wordt overgeslagen. De gedeelde ruimte hoort hier niet bij.`),
      ...(this.#result ? this.#resultDetails(this.#result) : []));
  }

  #resultDetails(result) {
    const { failed } = result;
    const rows = [
      ['In Synology', result.total],
      ['Al in Immich', result.present],
      result.applied && ['Nu geüpload', result.uploaded],
      ['Nog te uploaden', result.remaining, result.remaining > 0 && size(result.remainingBytes)],
      failed.length > 0 && ['Niet te uploaden', failed.length],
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
    this.#elements.footer.replaceChildren(...(this.#run ? this.#runActions() : this.#startActions()));
    if (this.#run) {
      this.#updateProgress();
    }
  }

  #runActions() {
    this.#progress = {
      text: h('span', { role: 'status' }),
      bar: h('progress', { 'aria-label': 'Voortgang' }),
      stopButton: h('button', { onclick: () => this.#stop() }, 'Stoppen'),
    };
    const { text, bar, stopButton } = this.#progress;
    return [h('div', { class: 'progress' }, text, bar), stopButton];
  }

  /** Keeps the same elements, because a click is lost when its button is replaced for every photo. */
  #updateProgress() {
    const { text, bar, stopButton } = this.#progress;
    const { stopping, done, total } = this.#run;
    text.textContent = stopping ? 'Wordt gestopt' : this.#run.text;
    stopButton.disabled = stopping;
    // Without a value the bar shows that the duration is unknown
    if (total > 0) {
      bar.max = total;
      bar.value = done;
    }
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
      title: 'Persoonlijke ruimte uploaden naar Immich?',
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
    this.#run = { text: 'Verbinding maken', stopping: false };
    this.#result = null;
    this.#summary = null;
    this.#error = null;
    this.#app.setRunning(true);
    this.#refresh();
    try {
      const outcome = await withOtp(this.#person.name, (otp) =>
        call('uploadSpace', { personId: this.#person.id, apply, limit, otp }));
      if (outcome) {
        this.#result = outcome.result;
        this.#summary = summarizeSpace(outcome.result, { apply, cancelled: outcome.cancelled });
      }
    } catch (error) {
      this.#error = this.#interruptedText(error);
    }
    this.#run = null;
    this.#app.setRunning(false);
    this.#refresh();
  }

  #interruptedText({ message }) {
    const { done } = this.#run;
    return done > 0
      ? `${message} De upload is gestopt na ${photos(done)}. Start hem opnieuw om verder te gaan met wat nog ontbreekt.`
      : message;
  }

  async #stop() {
    this.#run.stopping = true;
    this.#updateProgress();
    await call('cancel');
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
    this.#renderContent();
    this.#renderFooter();
  }
}
