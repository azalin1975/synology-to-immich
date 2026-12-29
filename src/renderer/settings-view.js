import { call } from './backend.js';
import { openDialog } from './dialogs.js';
import { h } from './dom.js';
import { withOtp } from './otp.js';
import { openPersonDialog } from './person-dialog.js';
import { personDot } from './person-dot.js';
import { exportSettings, importSettings } from './settings-file-dialogs.js';
import { serversForm } from './servers-form.js';

/** Servers, people and the owner of the Shared Space. */
export class SettingsView {
  #app;
  #checks = new Map(); // person id => { busy, lines }

  #notice = null; // { text, good } about an export or import, shown once

  constructor(app) {
    this.#app = app;
  }

  render() {
    const { settings, people } = this.#app;
    const notice = this.#notice;
    this.#notice = null;
    return [
      h('header', { class: 'page-header' }, h('h1', {}, 'Instellingen')),
      h('div', { class: 'settings' },
        // At the top, because the page starts there again after it is rendered
        notice && h('p', { class: `notice ${notice.good ? 'good' : 'error'}`, role: 'status' }, notice.text),
        !settings.secretsAreStored && h('p', { class: 'notice warning' },
          'Er is geen sleutelbos gevonden op deze computer. Wachtwoorden en API-sleutels worden alleen onthouden tot je de app sluit.'),
        h('section', {},
          h('h2', {}, 'Servers'),
          serversForm(settings, (newSettings) => this.#app.setSettings(newSettings))),
        h('section', {},
          h('div', { class: 'section-header' },
            h('h2', {}, 'Personen'),
            h('button', { onclick: () => this.#edit() }, 'Persoon toevoegen')),
          h('p', { class: 'explanation' },
            'Voeg iedereen toe die foto\'s in gedeelde albums heeft. Een Synology-account is nodig voor wie zelf albums heeft gemaakt, en voor wie ontbrekende foto\'s uit Synology gekopieerd moeten worden.'),
          people.length > 0 && h('ul', { class: 'people' }, people.map((person) => this.#person(person)))),
        people.length > 0 && this.#sharedSpace(settings, people),
        this.#exportAndImport()),
    ];
  }

  #person(person) {
    const check = this.#checks.get(person.id);
    return h('li', {},
      personDot(person),
      h('div', { class: 'person-info' },
        h('strong', {}, person.name),
        h('span', {}, person.synologyUsername
          ? `Synology: ${person.synologyUsername}${person.hasSynologyPassword ? '' : ', wachtwoord ontbreekt'}`
          : 'Geen Synology-account'),
        this.#immichStatus(person)),
      h('div', { class: 'check', role: 'status' }, check?.lines.map(({ text, good }) => h('p', { class: good ? 'good' : 'error' }, text))),
      h('button', { class: 'quiet', disabled: Boolean(check?.busy), 'aria-label': `Accounts van ${person.name} controleren`,
        onclick: () => this.#check(person) }, check?.busy ? 'Bezig' : 'Controleren'),
      h('button', { class: 'quiet', 'aria-label': `${person.name} bewerken`, onclick: () => this.#edit(person) }, 'Bewerken'));
  }

  #immichStatus({ immichPersonId, hasImmichApiKey }) {
    if (immichPersonId) {
      return h('span', {}, `Immich: gebruikt het account van ${this.#app.person(immichPersonId).name}`);
    }
    return h('span', { class: hasImmichApiKey ? '' : 'warning' },
      hasImmichApiKey ? 'Immich: API-sleutel ingevuld' : 'Immich: API-sleutel ontbreekt');
  }

  #sharedSpace({ sharedSpacePersonId }, people) {
    const select = h('select', {
      onchange: async () => {
        this.#app.setSettings(await call('saveSharedSpacePerson', select.value || null));
      },
    },
    h('option', { value: '' }, 'Niemand'),
    people.map(({ id, name }) => h('option', { value: id, selected: id === sharedSpacePersonId }, name)));
    return h('section', {},
      h('h2', {}, 'Gedeelde ruimte'),
      h('label', { class: 'field' },
        h('span', {}, 'Foto\'s uit de gedeelde ruimte van Synology staan in Immich bij'), select));
  }

  #exportAndImport() {
    return h('section', {},
      h('h2', {}, 'Exporteren en importeren'),
      h('p', { class: 'explanation' },
        'Bewaar de instellingen in een bestand, als reservekopie of om ze op een andere computer te gebruiken.'),
      h('div', { class: 'form-buttons' },
        h('button', { onclick: () => this.#export() }, 'Exporteren'),
        h('button', { onclick: () => this.#import() }, 'Importeren')));
  }

  async #export() {
    if (await exportSettings()) {
      this.#notice = { good: true, text: 'Instellingen geëxporteerd' };
      this.#app.renderMain();
    }
  }

  async #import() {
    try {
      const settings = await importSettings();
      if (settings) {
        this.#checks.clear(); // these were about the previous accounts
        this.#notice = { good: true, text: 'Instellingen geïmporteerd' };
        this.#app.setSettings(settings);
      }
    } catch (error) {
      this.#notice = { good: false, text: error.message };
      this.#app.renderMain();
    }
  }

  async #edit(person = null) {
    const id = await openPersonDialog({
      person,
      people: this.#app.people,
      save: async (values) => {
        const result = await call('savePerson', values);
        this.#app.setSettings(result.settings);
        return result.id;
      },
      remove: () => this.#remove(person),
    });
    if (id) {
      await this.#check(this.#app.person(id));
    }
  }

  async #remove(person) {
    const confirmed = await openDialog({
      title: `${person.name} verwijderen?`,
      content: [h('p', {}, 'Alleen de gegevens in deze app worden gewist. In Synology en Immich verandert niets.')],
      submit: 'Verwijderen',
    });
    if (confirmed) {
      this.#checks.delete(person.id);
      this.#app.setSettings(await call('removePerson', person.id));
    }
    return confirmed;
  }

  async #check(person) {
    this.#checks.set(person.id, { busy: true, lines: [] });
    this.#app.renderMain();
    const lines = [];
    try {
      const result = await withOtp(person.name, (otp) => call('checkPerson', person.id, otp));
      if (result?.synology) {
        lines.push({ good: true, text: 'Synology werkt' });
      }
      if (result?.immich) {
        lines.push({ good: true, text: `Immich werkt: ${result.immich.name || result.immich.email}` });
      }
    } catch (error) {
      lines.push({ good: false, text: error.message });
    }
    this.#checks.set(person.id, { busy: false, lines });
    this.#app.setSettings(await call('getSettings'));
  }
}
