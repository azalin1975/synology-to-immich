import { call } from './backend.js';
import { partDetails } from './check-report.js';
import { isComplete, partRows } from './check-texts.js';
import { albums, files, size } from './counts.js';
import { checkbox, field, openDialog } from './dialogs.js';
import { h } from './dom.js';
import { withOtp } from './otp.js';
import { ProgressPanel } from './progress-panel.js';
import { countSharedFolder, summarizeSharedFolder } from './shared-folder-texts.js';

/** Checks whether the folder of the Shared Space is completely in Immich, and uploads what is missing. */
export class SharedFolderView {
  #app;
  #person;
  #folder = '/photo';
  #compareContent = false;
  #report = null;
  #summary = null;
  #message = null;
  #error = null;
  #progressPanel = null; // during a run
  #elements = {};

  /** @param person whose Synology login reads the folder. The photos can belong to somebody else */
  constructor(app, person) {
    this.#app = app;
    this.#person = person;
  }

  render() {
    this.#elements = {
      header: h('header', { class: 'page-header' }, h('h1', {}, 'Gedeelde map')),
      notice: h('div', { class: 'notices', 'aria-live': 'polite' }),
      content: h('div', { class: 'space' },
        h('p', { class: 'explanation' }, this.#explanation()),
        this.#options(),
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
    if (event.type === 'folder-start') {
      this.#progressPanel.showOverall(`Synchroniseren: ${event.folder}`, event.done, event.total);
    } else {
      this.#progressPanel.showStep(event);
    }
  }

  /** The person whose Immich account receives the photos, or null when nobody was chosen. */
  get #account() {
    const chosen = this.#app.person(this.#app.settings.sharedSpacePersonId);
    return chosen?.immichPersonId ? this.#app.person(chosen.immichPersonId) : chosen ?? null;
  }

  #explanation() {
    const intro = `Controleert met de Synology-aanmelding van ${this.#person.name} of alle bestanden in de gedeelde map en alle submappen in Immich staan`;
    return this.#account
      ? `${intro}, in het account van ${this.#account.name}. Elke map hoort bij het album met dezelfde naam. Controleren wijzigt niets. Daarna kun je synchroniseren wat ontbreekt.`
      : `${intro}. Kies eerst bij Instellingen, onder Gedeelde ruimte, bij wie deze foto's in Immich staan.`;
  }

  /** A fieldset, so all options can be disabled together during a run. */
  #options() {
    const folder = field('Map in File Station', {
      value: this.#folder,
      spellcheck: 'false',
      oninput: ({ target }) => {
        this.#folder = target.value;
        this.#forgetReport();
      },
    }, 'Vul een submap in, zoals /photo/Kerst 2012, om met één map te beginnen.');
    folder.classList.add('folder');
    const compare = checkbox('De inhoud van alle bestanden vergelijken', 'compareContent', this.#compareContent);
    compare.addEventListener('change', ({ target }) => {
      this.#compareContent = target.checked;
      this.#forgetReport();
    });
    return h('fieldset', {},
      folder,
      compare,
      h('small', {}, 'Doe dit voordat je de map leegmaakt. Zonder deze optie kijkt de app naar naam, grootte en datum. Met deze optie leest de app elk bestand helemaal, wat uren kan duren. Na een onderbreking hoeft wat al gelezen is niet opnieuw.'));
  }

  /** A report about another folder or a less certain check says nothing about the new choice. */
  #forgetReport() {
    this.#report = null;
    this.#summary = null;
    this.#message = null;
    this.#error = null;
    this.#refresh();
  }

  #renderNotice() {
    const summary = this.#summary;
    this.#elements.notice.replaceChildren(...[
      this.#error && h('p', { class: 'notice error' }, this.#error),
      this.#message && h('p', { class: 'notice' }, this.#message),
      summary && h('div', { class: 'notice' },
        h('p', {}, h('strong', { class: summary.complete ? 'good' : 'warning' }, summary.title), ` ${summary.text}`),
        !summary.complete && h('button', { class: 'quiet', onclick: () => this.#save() }, 'Rapport opslaan')),
    ].filter(Boolean));
  }

  #reportDetails(report) {
    const parts = this.#parts(report);
    const incomplete = parts.filter((part) => !isComplete(part));
    const complete = parts.filter(isComplete);
    return [
      this.#totals(report),
      !report.contentCompared && h('p', { class: 'explanation' },
        'De bestanden zijn herkend aan naam, grootte en datum. Vergelijk ook de inhoud om zeker te weten dat precies deze bestanden in Immich staan.'),
      incomplete.length > 0 && h('div', {},
        h('h2', {}, 'Niet in orde'),
        h('div', { class: 'report-parts' }, incomplete.map((part) => partDetails(part, (id) => this.#app.person(id))))),
      complete.length > 0 && h('details', {},
        h('summary', {}, `Mappen die in orde zijn (${complete.length.toLocaleString('nl-NL')})`),
        h('ul', { class: 'missing' }, complete.map(({ name, total }) =>
          h('li', {}, h('div', {}, name), h('span', {}, files(total)))))),
    ].filter(Boolean);
  }

  #totals(report) {
    const counts = countSharedFolder(report);
    const rows = [
      ['In Synology', counts.total],
      ['In Immich', counts.inImmich],
      ['Te uploaden', counts.toUpload, counts.toUpload > 0 && size(report.toUploadBytes)],
      counts.otherProblems > 0 && ['Niet te uploaden', counts.otherProblems],
      counts.unsupported > 0 && ['Niet ondersteund door Immich', counts.unsupported],
      counts.notInAlbum > 0 && ['Nog niet in het album', counts.notInAlbum],
      counts.unreadable > 0 && ['Mappen niet gelezen', counts.unreadable],
      report.skipped > 0 && ['Voorbeelden van Synology, overgeslagen', report.skipped],
    ].filter(Boolean);
    return h('dl', { class: 'counts' }, rows.flatMap(([label, count, extra]) => [
      h('dt', {}, label),
      h('dd', {}, count.toLocaleString('nl-NL'), extra && ` (${extra})`),
    ]));
  }

  #parts(report) {
    return report.folders.map((folder) => ({ kind: 'folder', ...folder }));
  }

  #actions() {
    const counts = this.#report && countSharedFolder(this.#report);
    const canSync = counts !== null && counts.toUpload + counts.notInAlbum > 0;
    return [
      h('span', { class: 'selection' }),
      h('button', { class: canSync ? null : 'primary', onclick: () => this.#start({ apply: false }) },
        this.#report ? 'Opnieuw controleren' : 'Controleren'),
      canSync && h('button', { class: 'primary', onclick: () => this.#confirm(counts) }, 'Synchroniseren'),
    ].filter(Boolean);
  }

  async #confirm({ toUpload, notInAlbum, newAlbums }) {
    const answer = await openDialog({
      title: `${this.#report.folder} synchroniseren met Immich?`,
      content: [
        h('p', {}, toUpload > 0
          ? `Te uploaden naar het account van ${this.#account.name}: ${files(toUpload)}, samen ${size(this.#report.toUploadBytes)}. Ze komen in het album van hun map. In Synology verandert niets.`
          : 'Alles wat Immich kan bewaren is al geüpload. Alleen albums worden aangevuld.'),
        notInAlbum > 0 && checkbox(`Ook ${files(notInAlbum)} die al in Immich ${notInAlbum === 1 ? 'staat' : 'staan'} aan het album toevoegen`, 'completeAlbums', true),
        newAlbums > 0 && h('p', { class: 'explanation' },
          `Hiervoor ${newAlbums === 1 ? 'wordt' : 'worden'} ${albums(newAlbums)} gemaakt. De app zoekt op de naam van de map, dus een album dat je in Immich een andere naam hebt gegeven, wordt niet herkend.`),
        toUpload > 0 && h('p', { class: 'explanation' },
          'Controleer of de schijf van Immich genoeg ruimte heeft en houd de computer aan. Na een onderbreking gaat een nieuwe synchronisatie verder met wat nog ontbreekt.'),
      ].filter(Boolean),
      submit: 'Synchroniseren',
      onSubmit: ({ completeAlbums }) => ({ completeAlbums: completeAlbums === 'on' }),
    });
    if (answer) {
      await this.#start({ apply: true, ...answer });
    }
  }

  async #start({ apply, completeAlbums = false }) {
    this.#progressPanel = new ProgressPanel({
      title: apply ? 'Gedeelde map synchroniseren' : 'Gedeelde map controleren',
      text: 'Verbinding maken',
      onStop: () => call('cancel'),
    });
    this.#app.setRunning(true);
    this.#forgetReport();
    try {
      const outcome = await withOtp(this.#person.name, (otp) => call('syncSharedFolder', {
        personId: this.#person.id, folder: this.#folder, compareContent: this.#compareContent, apply, completeAlbums, otp,
      }));
      this.#report = outcome?.report ?? null;
      this.#summary = this.#report && summarizeSharedFolder(this.#report, outcome);
      this.#message = outcome?.cancelled && !this.#report ? 'Gestopt voordat de controle klaar was. Er is niets gewijzigd.' : null;
    } catch (error) {
      this.#error = apply
        ? `${error.message} Wat al is geüpload, blijft staan. Controleer opnieuw om verder te gaan met wat nog ontbreekt.`
        : error.message;
    }
    this.#progressPanel = null;
    this.#app.setRunning(false);
    this.#refresh();
  }

  async #save() {
    try {
      await call('saveCsv', 'controle-gedeelde-map.csv', partRows(this.#parts(this.#report), (id) => this.#app.person(id)));
    } catch (error) {
      this.#error = error.message;
      this.#renderNotice();
    }
  }

  #refresh() {
    const { content, footer } = this.#elements;
    content.querySelector('fieldset').disabled = this.#progressPanel !== null;
    content.querySelector('.space-result').replaceChildren(...(this.#report ? this.#reportDetails(this.#report) : []));
    this.#renderNotice();
    footer.replaceChildren(...(this.#progressPanel ? [this.#progressPanel.element] : this.#actions()));
  }
}
