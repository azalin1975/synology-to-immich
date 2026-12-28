import { call, withOtp } from './backend.js';
import { openDialog } from './dialogs.js';
import { errorText } from './messages.js';
import { albums as countAlbums, h, photos } from './dom.js';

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
  #run = null; // { apply, total, done, text, stopping }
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
    this.#renderHeader();
    this.#renderNotice();
    this.#renderList();
    this.#renderFooter();
    return Object.values(this.#elements);
  }

  onProgress(event) {
    if (!this.#run) {
      return; // events may arrive just after the run has finished
    }
    const album = this.#albums?.find(({ id }) => id === event.albumId);
    switch (event.type) {
      case 'connecting':
        this.#run.text = 'Verbinding maken met Immich';
        break;
      case 'loading':
        this.#run.text = `Foto's uit dezelfde periode opzoeken bij ${event.people.join(', ')}`;
        break;
      case 'reading':
        this.#run.text = 'Albums in Synology lezen';
        break;
      case 'album-start':
        this.#run.text = `"${album.name}" wordt verwerkt`;
        break;
      case 'checksum':
        this.#run.text = `"${album.name}": foto ${event.done + 1} van ${event.total} wordt op inhoud vergeleken`;
        break;
      case 'album-result':
        this.#run.done++;
        this.#store(event);
        this.#updateRow(album);
        break;
    }
    this.#renderFooter();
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
    const result = this.#results.get(album.id);
    const open = this.#open.has(album.id);
    const { text, style } = albumStatus(album, result);
    return h('li', { class: 'album' },
      h('label', {},
        h('input', {
          type: 'checkbox',
          checked: this.#selected.has(album.id),
          disabled: this.#run !== null,
          onchange: (event) => {
            this.#selected[event.target.checked ? 'add' : 'delete'](album.id);
            this.#renderFooter();
          },
        }),
        h('span', { class: 'album-name' }, album.name),
        h('span', { class: 'album-shared' }, album.sharedWith.length > 0 ? `Gedeeld met ${album.sharedWith.join(', ')}` : '')),
      h('div', { class: 'album-count' },
        countText(album, result),
        result && !result.error && result.total > 0 && this.#strip(result)),
      h('span', { class: `status ${style}` }, text),
      result && h('button', {
        class: 'quiet details-toggle',
        'aria-expanded': String(open),
        'aria-label': `Details van ${album.name}`,
        onclick: () => {
          this.#open[open ? 'delete' : 'add'](album.id);
          this.#updateRow(album);
        },
      }, open ? 'Verberg' : 'Details'),
      result && open && this.#details(result));
  }

  /** Shows whose photos the album consists of. Every person has a fixed color. */
  #strip({ found, missing }) {
    const parts = found.map(({ personId, count }) => ({ person: this.#app.person(personId), count }));
    const description = [
      ...parts.map(({ person, count }) => `${person.name} ${count}`),
      ...(missing.length > 0 ? [`${missing.length} niet gevonden`] : []),
    ].join(', ');
    return h('span', { class: 'strip', role: 'img', 'aria-label': description, title: description },
      parts.map(({ person, count }) => h('span', { style: { 'flex-grow': count, background: person.color } })),
      missing.length > 0 && h('span', { class: 'strip-missing', style: { 'flex-grow': missing.length } }));
  }

  #details(result) {
    if (result.error) {
      return h('div', { class: 'details' }, h('p', { class: 'error' }, errorText(result.error)));
    }
    const members = result.members.map(({ personId, role }) =>
      `${this.#app.person(personId).name} (${role === 'editor' ? 'mag toevoegen' : 'mag bekijken'})`);
    return h('div', { class: 'details' },
      h('ul', { class: 'people-counts' }, result.found.map(({ personId, count }) => {
        const person = this.#app.person(personId);
        return h('li', {}, dot(person), `${person.name}: ${photos(count)}`);
      })),
      (result.exists || result.synced) && this.#comparison(result),
      members.length > 0 && h('p', {}, `Gedeeld in Immich met ${members.join(', ')}.`),
      result.unknownMembers.length > 0 && h('p', { class: 'warning' },
        `In Synology ook gedeeld met ${result.unknownMembers.join(', ')}. Voeg die toe bij Instellingen om het album ook in Immich te delen.`),
      result.synced && h('p', {}, `${photos(result.added)} toegevoegd, ${photos(result.present)} stonden er al in.`),
      result.failed > 0 && h('p', { class: 'error' }, `Immich weigerde ${photos(result.failed)}.`),
      result.missing.length > 0 && h('div', {},
        h('p', { class: 'warning' }, `${photos(result.missing.length)} niet gevonden in Immich. Importeer ze eerst en zet het album daarna opnieuw over.`),
        h('ul', { class: 'missing' }, result.missing.map(({ filename, personId }) =>
          h('li', {}, filename, h('span', {}, personId ? this.#app.person(personId).name : 'onbekende maker'))))));
  }

  /** Explains where the difference between both albums comes from. */
  #comparison({ total, immichCount, missing, identical, toAdd, onlyInImmich }) {
    const reasons = [
      [-toAdd, 'nog toe te voegen aan Immich'],
      [-missing.length, 'niet gevonden in Immich'],
      [-identical, 'dubbel in het Synology-album, in Immich maar één keer'],
      [onlyInImmich, 'alleen in het Immich-album'],
    ].filter(([count]) => count !== 0);
    return h('table', { class: 'comparison' },
      h('caption', {}, 'Vergelijking'),
      h('tbody', {},
        h('tr', {}, h('th', { scope: 'row' }, 'Synology'), h('td', {}, String(total)), h('td')),
        reasons.map(([count, reason]) => h('tr', { class: 'reason' }, h('th'), h('td', {}, signed(count)), h('td', {}, reason))),
        h('tr', {}, h('th', { scope: 'row' }, 'Immich'), h('td', {}, String(immichCount)),
          h('td', {}, immichCount === total ? 'Evenveel foto\'s' : `Verschil van ${photos(Math.abs(immichCount - total))}`))));
  }

  #renderFooter() {
    const { footer } = this.#elements;
    footer.hidden = !this.#albums?.length;
    if (this.#run) {
      const { total, done, text, stopping } = this.#run;
      footer.replaceChildren(
        h('div', { class: 'progress' },
          h('span', { role: 'status' }, stopping ? 'Wordt gestopt' : text),
          h('progress', { max: total, value: done, 'aria-label': 'Voortgang' })),
        h('button', { disabled: stopping, onclick: () => this.#stop() }, 'Stoppen'));
      return;
    }
    const visible = this.#visibleAlbums();
    const allSelected = visible.length > 0 && visible.every(({ id }) => this.#selected.has(id));
    const chosen = (this.#albums ?? []).filter(({ id }) => this.#selected.has(id));
    const none = chosen.length === 0;
    footer.replaceChildren(
      h('button', { class: 'quiet', onclick: () => {
        visible.forEach(({ id }) => this.#selected[allSelected ? 'delete' : 'add'](id));
        this.#renderList();
        this.#renderFooter();
      } }, allSelected ? 'Niets selecteren' : 'Alles selecteren'),
      h('span', { class: 'selection', role: 'status' }, none
        ? 'Kies een of meer albums'
        : `${countAlbums(chosen.length)} gekozen, ${photos(chosen.reduce((sum, { count }) => sum + count, 0))}`),
      h('button', { disabled: none, onclick: () => this.#start(chosen, false) }, 'Proefronde'),
      h('button', { class: 'primary', disabled: none, onclick: () => this.#confirm(chosen) }, 'Overzetten naar Immich'));
  }

  async #fetch() {
    this.#busy = true;
    this.#error = null;
    this.#renderHeader();
    this.#renderNotice();
    try {
      const result = await withOtp(this.#person.name, (otp) => call('fetchAlbums', this.#person.id, otp));
      if (result) {
        this.#error = result.immichError && `De aantallen in Immich konden niet worden opgehaald. ${errorText(result.immichError)}`;
        this.#otherSources = result.otherSources;
        this.#albums = result.albums.sort((a, b) => a.name.localeCompare(b.name, 'nl', { numeric: true }));
        this.#results.clear();
        this.#open.clear();
        this.#summary = null;
        const ids = new Set(this.#albums.map(({ id }) => id));
        this.#selected = new Set([...this.#selected].filter((id) => ids.has(id)));
      }
    } catch (error) {
      this.#error = error.message;
    }
    this.#busy = false;
    this.#renderHeader();
    this.#renderNotice();
    this.#renderList();
    this.#renderFooter();
  }

  async #confirm(chosen) {
    const untested = chosen.filter(({ id }) => !this.#results.has(id) || this.#results.get(id).error).length;
    const incomplete = chosen.filter(({ id }) => this.#results.get(id)?.missing?.length > 0).length;
    const confirmed = await openDialog({
      title: `${countAlbums(chosen.length)} overzetten naar Immich?`,
      content: [
        h('p', {}, 'Nieuwe albums worden in Immich aangemaakt, bestaande worden aangevuld. Ze worden gedeeld met dezelfde personen. Foto\'s worden niet geüpload, gewijzigd of verwijderd.'),
        untested > 0 && h('p', { class: 'warning' }, `Voor ${countAlbums(untested)} is nog geen proefronde gedaan.`),
        incomplete > 0 && h('p', { class: 'warning' }, `Bij ${countAlbums(incomplete)} ontbreken nog foto's in Immich. Die kun je later aanvullen.`),
      ].filter(Boolean),
      submit: 'Overzetten',
    });
    if (confirmed) {
      await this.#start(chosen, true);
    }
  }

  async #start(chosen, apply) {
    this.#run = { apply, total: chosen.length, done: 0, text: 'Verbinding maken', stopping: false };
    this.#error = null;
    this.#summary = null;
    const ids = chosen.map(({ id }) => id);
    ids.forEach((id) => this.#results.delete(id));
    this.#app.setRunning(true);
    this.#refresh();

    try {
      const outcome = await withOtp(this.#person.name, (otp) =>
        call('copyAlbums', { personId: this.#person.id, albumIds: ids, apply, otp }));
      if (outcome) {
        outcome.results.forEach((result) => this.#store(result));
        this.#summary = this.#summarize(ids, apply, outcome.cancelled);
      }
    } catch (error) {
      this.#error = error.message;
    }
    this.#run = null;
    this.#app.setRunning(false);
    this.#refresh();
  }

  async #stop() {
    this.#run.stopping = true;
    this.#renderFooter();
    await call('cancel');
  }

  #summarize(ids, apply, cancelled) {
    const results = ids.map((id) => this.#results.get(id)).filter(Boolean);
    const failed = results.filter(({ error }) => error).length;
    const good = results.filter(({ error }) => !error);
    const sum = (count) => good.reduce((total, result) => total + count(result), 0);
    const missing = sum((result) => result.missing.length);
    const found = sum((result) => result.total - result.missing.length);

    const name = apply ? 'Overzetten' : 'Proefronde';
    return {
      title: cancelled ? `${name} gestopt na ${countAlbums(results.length)}.` : `${name} klaar.`,
      text: [
        apply
          ? `${photos(sum(({ added }) => added))} toegevoegd aan ${countAlbums(good.filter(({ synced }) => synced).length)}.`
          : `${photos(found)} gevonden in ${countAlbums(good.length)}. Er is niets gewijzigd.`,
        missing > 0 ? `${photos(missing)} niet gevonden in Immich.` : '',
        failed > 0 ? `${countAlbums(failed)} mislukt, zie de details.` : '',
      ].filter(Boolean).join(' '),
    };
  }

  #missingRows() {
    return (this.#albums ?? []).flatMap((album) => (this.#results.get(album.id)?.missing ?? []).map((item) => [
      album.name,
      item.filename,
      item.personId ? this.#app.person(item.personId).name : '',
      item.taken ? new Date(item.taken * 1000).toISOString().slice(0, 19).replace('T', ' ') : '',
    ]));
  }

  async #saveMissing(rows) {
    try {
      await call('saveCsv', `ontbrekende-fotos-${this.#person.name}.csv`, [['Album', 'Bestand', 'Van', 'Gemaakt'], ...rows]);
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

export function dot(person) {
  return h('span', { class: 'dot', style: { background: person.color }, 'aria-hidden': 'true' });
}

const signed = (count) => (count > 0 ? `+${count}` : `\u2212${-count}`);

function countText(album, result) {
  if (album.immichCount === null && !result?.exists) {
    return photos(album.count);
  }
  return `Synology ${album.count}, Immich ${result?.immichCount ?? album.immichCount}`;
}

const status = (text, style = '') => ({ text, style });

/** What the row says about an album, before and after a run. */
function albumStatus(album, result) {
  if (result?.error) {
    return status('Mislukt', 'bad');
  }
  if (result) {
    if (result.total === 0) {
      return status('Leeg, wordt overgeslagen');
    }
    if (result.missing.length > 0) {
      return status(`${result.missing.length} niet gevonden`, 'attention');
    }
    if (result.synced) {
      return status('Bijgewerkt', 'good');
    }
    return result.exists && result.toAdd === 0
      ? status('Al bijgewerkt', 'good')
      : status(`${photos(result.toAdd)} toe te voegen`, 'good');
  }
  if (!album.syncedAt) {
    return status('');
  }
  const date = new Date(album.syncedAt).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
  if (album.immichCount === null) {
    return status(`Overgezet op ${date}`);
  }
  const difference = album.immichCount - album.count;
  return difference === 0
    ? status(`Gelijk, ${date}`, 'good')
    : status(`${Math.abs(difference)} ${difference < 0 ? 'minder' : 'meer'} in Immich, ${date}`, 'attention');
}
