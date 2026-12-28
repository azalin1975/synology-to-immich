import { albumRow } from './album-row.js';
import { call } from './backend.js';
import { albums as countAlbums, photos } from './counts.js';
import { checkbox, openDialog } from './dialogs.js';
import { h } from './dom.js';
import { errorText } from './messages.js';
import { missingReasonText } from './missing-reasons.js';
import { withOtp } from './otp.js';
import { ProgressPanel } from './progress-panel.js';
import { summarizeRun } from './run-texts.js';

/** Albums of one person, with the results of a dry run or real run in the same list. */
export class AlbumsView {
  #app;
  #person;
  #albums = null;
  #otherSources = null; // only when there are no albums
  #selected = new Set();
  #results = new Map(); // album id => result
  #open = new Set(); // album ids with visible details
  #rows = new Map();
  #query = '';
  #busy = false;
  #error = null;
  #summary = null;
  #run = null; // { name, waiting, current }, with the ids of albums that still have to be done
  #progressPanel = null; // while albums are fetched or copied
  #elements = {};

  constructor(app, person) {
    this.#app = app;
    this.#person = person;
  }

  render() {
    this.#elements = {
      header: h('header', { class: 'page-header' }),
      notice: h('div', { class: 'notices', 'aria-live': 'polite' }),
      list: h('ul', { class: 'albums' }),
      footer: h('footer', { class: 'actions' }),
    };
    this.#refresh();
    return Object.values(this.#elements);
  }

  onProgress(event) {
    if (!this.#run) {
      return; // events may arrive just after the run has finished
    }
    const album = this.#albums?.find(({ id }) => id === event.albumId);
    switch (event.type) {
      case 'progress':
        this.#progressPanel.showStep(event);
        break;
      case 'album-start':
        this.#run.waiting.delete(album.id);
        this.#run.current = album.id;
        this.#progressPanel.showOverall(
          `${this.#run.name}: album ${event.done + 1} van ${event.total}, ${album.name}`, event.done, event.total);
        this.#updateRow(album);
        break;
      case 'album-result':
        this.#run.current = null;
        this.#store(event);
        this.#updateRow(album);
        break;
    }
  }

  #store(result) {
    this.#results.set(result.albumId, result);
    if (result.synced) {
      const album = this.#albums.find(({ id }) => id === result.albumId);
      Object.assign(album, { syncedAt: new Date().toISOString(), immichCount: result.immichCount });
      this.#selected.delete(result.albumId);
    }
  }

  #renderHeader() {
    const search = this.#albums?.length > 0 && h('input', {
      type: 'search',
      placeholder: 'Zoek een album',
      'aria-label': 'Zoek een album',
      value: this.#query,
      oninput: (event) => {
        this.#query = event.target.value;
        this.#renderList();
      },
    });
    this.#elements.header.replaceChildren(
      h('h1', {}, `Albums van ${this.#person.name}`),
      ...[search].filter(Boolean),
      h('button', { disabled: this.#busy || this.#run !== null, onclick: () => this.#fetch() },
        this.#busy ? 'Albums worden opgehaald' : this.#albums ? 'Opnieuw ophalen' : 'Albums ophalen'),
    );
  }

  #renderNotice() {
    const { notice } = this.#elements;
    notice.replaceChildren();
    if (this.#error) {
      notice.append(h('p', { class: 'notice error' }, this.#error));
    }
    if (this.#summary) {
      const missing = this.#missingRows();
      notice.append(h('div', { class: 'notice' },
        h('p', {}, h('strong', {}, this.#summary.title), ` ${this.#summary.text}`),
        missing.length > 0 && h('button', { class: 'quiet', onclick: () => this.#saveMissing(missing) },
          'Lijst met ontbrekende foto\'s opslaan')));
    }
  }

  #visibleAlbums() {
    const query = this.#query.trim().toLowerCase();
    return (this.#albums ?? []).filter(({ name }) => name.toLowerCase().includes(query));
  }

  #renderList() {
    const { list } = this.#elements;
    this.#rows.clear();
    if (!this.#albums) {
      list.replaceChildren(h('li', { class: 'empty' },
        `Haal de albums op die ${this.#person.name} in Synology Photos heeft gemaakt. Daarna kies je welke naar Immich gaan.`));
      return;
    }
    const visible = this.#visibleAlbums();
    if (visible.length === 0) {
      list.replaceChildren(this.#albums.length === 0
        ? this.#noAlbums()
        : h('li', { class: 'empty' }, 'Geen album met deze naam.'));
      return;
    }
    list.replaceChildren(...visible.map((album) => {
      const row = this.#row(album);
      this.#rows.set(album.id, row);
      return row;
    }));
  }

  #noAlbums() {
    const { sharedAlbums, sharedSpaceFolders } = this.#otherSources;
    const found = (names, description, advice) => names.length > 0 && h('div', {},
      h('p', {}, h('strong', {}, `${names.length} ${description}`), `: ${names.slice(0, 15).join(', ')}${names.length > 15 ? ' en meer' : ''}.`),
      h('p', {}, advice));
    return h('li', { class: 'empty' },
      h('p', {}, `Synology geeft geen albums terug die gemaakt zijn door de gebruiker "${this.#person.synologyUsername}".`),
      found(sharedAlbums, 'albums die anderen met deze gebruiker delen',
        'Haal deze albums op bij de persoon die ze heeft gemaakt.'),
      found(sharedSpaceFolders, 'mappen in de gedeelde ruimte',
        'Dit zijn mappen, geen albums. Importeer ze met de Immich-CLI en de optie --album.'));
  }

  #updateRow(album) {
    const row = this.#rows.get(album.id);
    if (row) {
      const hadFocus = row.contains(document.activeElement);
      const updated = this.#row(album);
      row.replaceWith(updated);
      this.#rows.set(album.id, updated);
      if (hadFocus) {
        updated.querySelector('.details-toggle, input')?.focus();
      }
    }
  }

  #row(album) {
    const open = this.#open.has(album.id);
    return albumRow({
      album,
      result: this.#results.get(album.id),
      selected: this.#selected.has(album.id),
      open,
      activity: this.#activity(album),
      disabled: this.#run !== null,
      personOf: (id) => this.#app.person(id),
      onSelect: (selected) => {
        this.#selected[selected ? 'add' : 'delete'](album.id);
        this.#renderFooter();
      },
      onToggleDetails: () => {
        this.#open[open ? 'delete' : 'add'](album.id);
        this.#updateRow(album);
      },
    });
  }

  /** What the current run is doing with an album: 'busy', 'waiting' or null. */
  #activity({ id }) {
    if (this.#run?.current === id) {
      return 'busy';
    }
    return this.#run?.waiting.has(id) ? 'waiting' : null;
  }

  #renderFooter() {
    const { footer } = this.#elements;
    footer.hidden = !this.#progressPanel && !this.#albums?.length;
    footer.replaceChildren(...(this.#progressPanel ? [this.#progressPanel.element] : this.#selectionActions()));
  }

  #selectionActions() {
    const visible = this.#visibleAlbums();
    const allSelected = visible.length > 0 && visible.every(({ id }) => this.#selected.has(id));
    const chosen = (this.#albums ?? []).filter(({ id }) => this.#selected.has(id));
    const none = chosen.length === 0;
    return [
      h('button', { class: 'quiet', onclick: () => {
        visible.forEach(({ id }) => this.#selected[allSelected ? 'delete' : 'add'](id));
        this.#renderList();
        this.#renderFooter();
      } }, allSelected ? 'Niets selecteren' : 'Alles selecteren'),
      h('span', { class: 'selection', role: 'status' }, none
        ? 'Kies een of meer albums'
        : `${countAlbums(chosen.length)} gekozen, ${photos(chosen.reduce((sum, { count }) => sum + count, 0))}`),
      h('button', { disabled: none, onclick: () => this.#start(chosen, { apply: false }) }, 'Proefronde'),
      h('button', { class: 'primary', disabled: none, onclick: () => this.#confirm(chosen) }, 'Overzetten naar Immich'),
    ];
  }

  async #fetch() {
    this.#busy = true;
    this.#error = null;
    this.#progressPanel = new ProgressPanel({ title: 'Albums ophalen', text: 'Albums lezen uit Synology en vergelijken met Immich' });
    this.#renderHeader();
    this.#renderNotice();
    this.#renderFooter();
    try {
      const result = await withOtp(this.#person.name, (otp) => call('fetchAlbums', this.#person.id, otp));
      if (result) {
        this.#showFetched(result);
      }
    } catch (error) {
      this.#error = error.message;
    }
    this.#busy = false;
    this.#progressPanel = null;
    this.#refresh();
  }

  /** Replaces the albums, but keeps the selection of those that still exist. */
  #showFetched({ albums, otherSources, immichError }) {
    this.#error = immichError && `De aantallen in Immich konden niet worden opgehaald. ${errorText(immichError)}`;
    this.#otherSources = otherSources;
    this.#albums = albums.sort((a, b) => a.name.localeCompare(b.name, 'nl', { numeric: true }));
    this.#results.clear();
    this.#open.clear();
    this.#summary = null;
    const ids = new Set(this.#albums.map(({ id }) => id));
    this.#selected = new Set([...this.#selected].filter((id) => ids.has(id)));
  }

  async #confirm(chosen) {
    const untested = chosen.filter(({ id }) => !this.#results.has(id) || this.#results.get(id).error).length;
    const missing = chosen.flatMap(({ id }) => this.#results.get(id)?.missing ?? []);
    const possible = missing.filter(({ reason }) => !reason).length;
    const answer = await openDialog({
      title: `${countAlbums(chosen.length)} overzetten naar Immich?`,
      content: [
        h('p', {}, 'Nieuwe albums worden in Immich aangemaakt, bestaande worden aangevuld. Ze worden gedeeld met dezelfde personen. Foto\'s worden niet gewijzigd of verwijderd.'),
        untested > 0 && h('p', { class: 'warning' }, `Voor ${countAlbums(untested)} is nog geen proefronde gedaan.`),
        missing.length > possible && h('p', { class: 'warning' },
          `Niet gevonden in Immich en niet uit Synology te kopiëren: ${photos(missing.length - possible)}. De reden staat in de details.`),
        (possible > 0 || untested > 0) && checkbox(
          `Ontbrekende foto's uit Synology kopiëren naar Immich${possible > 0 ? ` (${photos(possible)}${untested > 0 ? ' of meer' : ''})` : ''}`,
          'uploadMissing', false),
        (possible > 0 || untested > 0) && h('p', { class: 'explanation' },
          'Elke foto komt in de bibliotheek van de persoon van wie de foto is, en in het album.'),
      ].filter(Boolean),
      submit: 'Overzetten',
      onSubmit: ({ uploadMissing }) => ({ uploadMissing: uploadMissing === 'on' }),
    });
    if (answer) {
      await this.#start(chosen, { apply: true, ...answer });
    }
  }

  async #start(chosen, { apply, uploadMissing = false }) {
    const ids = chosen.map(({ id }) => id);
    const name = apply ? 'Overzetten' : 'Proefronde';
    this.#run = { name, waiting: new Set(ids), current: null };
    this.#progressPanel = new ProgressPanel({
      title: `${name} van ${countAlbums(ids.length)}`,
      text: 'Verbinding maken',
      onStop: () => call('cancel'),
    });
    this.#error = null;
    this.#summary = null;
    ids.forEach((id) => this.#results.delete(id));
    this.#app.setRunning(true);
    this.#refresh();

    try {
      const outcome = await withOtp(this.#person.name, (otp) =>
        call('copyAlbums', { personId: this.#person.id, albumIds: ids, apply, uploadMissing, otp }));
      if (outcome) {
        outcome.results.forEach((result) => this.#store(result));
        const results = ids.map((id) => this.#results.get(id)).filter(Boolean);
        this.#summary = summarizeRun(results, { apply, cancelled: outcome.cancelled });
      }
    } catch (error) {
      this.#error = error.message;
    }
    this.#run = null;
    this.#progressPanel = null;
    this.#app.setRunning(false);
    this.#refresh();
  }

  /** Rows for a spreadsheet: album, file, person, capture time and why it was not copied. */
  #missingRows() {
    return (this.#albums ?? []).flatMap((album) => (this.#results.get(album.id)?.missing ?? []).map((item) => [
      album.name,
      item.filename,
      item.personId ? this.#app.person(item.personId).name : '',
      item.taken ? new Date(item.taken * 1000).toISOString().slice(0, 19).replace('T', ' ') : '',
      item.reason ? missingReasonText(item.reason) : '',
    ]));
  }

  async #saveMissing(rows) {
    try {
      await call('saveCsv', `ontbrekende-fotos-${this.#person.name}.csv`, [['Album', 'Bestand', 'Van', 'Gemaakt', 'Reden'], ...rows]);
    } catch (error) {
      this.#error = error.message;
      this.#renderNotice();
    }
  }

  #refresh() {
    this.#renderHeader();
    this.#renderNotice();
    this.#renderList();
    this.#renderFooter();
  }
}
