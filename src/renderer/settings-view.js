import { dot } from './albums-view.js';
import { call, withOtp } from './backend.js';
import { field, openDialog } from './dialogs.js';
import { h } from './dom.js';

const FILLED_IN = 'Ingevuld, laat leeg om te behouden';
const API_PERMISSIONS = [
  'user.read', 'asset.read', 'asset.upload', 'asset.share', 'album.read', 'album.create',
  'albumAsset.create', 'albumUser.create', 'albumUser.update',
];

export class SettingsView {
  #app;
  #checks = new Map(); // person id => { busy, lines }

  constructor(app) {
    this.#app = app;
  }

  render() {
    const { settings, people } = this.#app;
    return [
      h('header', { class: 'page-header' }, h('h1', {}, 'Instellingen')),
      h('div', { class: 'settings' },
        !settings.secretsAreStored && h('p', { class: 'notice warning' },
          'Er is geen sleutelbos gevonden op deze computer. Wachtwoorden en API-sleutels worden alleen onthouden tot je de app sluit.'),
        this.#servers(settings),
        h('section', {},
          h('div', { class: 'section-header' },
            h('h2', {}, 'Personen'),
            h('button', { onclick: () => this.#edit() }, 'Persoon toevoegen')),
          h('p', { class: 'explanation' },
            'Voeg iedereen toe die foto\'s in gedeelde albums heeft. Een Synology-account is alleen nodig voor wie zelf albums heeft gemaakt.'),
          people.length > 0 && h('ul', { class: 'people' }, people.map((person) => this.#person(person)))),
        people.length > 0 && this.#sharedSpace(settings, people)),
    ];
  }

  #servers({ synology, immich }) {
    const saved = h('span', { class: 'saved', role: 'status' });
    const error = h('p', { class: 'error', role: 'alert' });
    const form = h('form', {
      class: 'servers',
      onsubmit: async (event) => {
        event.preventDefault();
        const { elements } = form;
        saved.textContent = error.textContent = '';
        try {
          this.#app.setSettings(await call('saveServers', {
            synology: { url: elements.synologyUrl.value, allowSelfSigned: elements.synologySelfSigned.checked },
            immich: { url: elements.immichUrl.value, allowSelfSigned: elements.immichSelfSigned.checked },
          }));
          saved.textContent = 'Opgeslagen';
        } catch (failure) {
          error.textContent = failure.message;
        }
      },
      oninput: () => {
        saved.textContent = '';
      },
    },
    h('div', { class: 'server' },
      field('Adres van Synology', { name: 'synologyUrl', value: synology.url, placeholder: 'https://192.168.1.10:5001', spellcheck: 'false' }),
      checkbox('Eigen certificaat toestaan', 'synologySelfSigned', synology.allowSelfSigned)),
    h('div', { class: 'server' },
      field('Adres van Immich', { name: 'immichUrl', value: immich.url, placeholder: 'http://192.168.1.10:2283', spellcheck: 'false' }),
      checkbox('Eigen certificaat toestaan', 'immichSelfSigned', immich.allowSelfSigned)),
    h('div', { class: 'form-buttons' }, h('button', {}, 'Servers opslaan'), saved),
    error);
    return h('section', {}, h('h2', {}, 'Servers'), form);
  }

  #person(person) {
    const check = this.#checks.get(person.id);
    return h('li', {},
      dot(person),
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

  /** Choose between an own Immich account and the account of someone else. */
  #immichFields(person) {
    const targets = this.#app.people.filter(({ id, immichPersonId }) => id !== person?.id && !immichPersonId);
    const isTarget = this.#app.people.some(({ immichPersonId }) => person && immichPersonId === person.id);
    const ownAccount = h('div', { class: 'own-account' },
      field('API-sleutel', { name: 'immichApiKey', type: 'password', autocomplete: 'off',
        placeholder: person?.hasImmichApiKey ? FILLED_IN : null },
      'Maak deze in Immich aan bij Accountinstellingen, ingelogd als deze persoon.'),
      h('details', {}, h('summary', {}, 'Benodigde rechten'), h('p', {}, API_PERMISSIONS.join(', '))));
    const select = h('select', { name: 'immichPersonId', onchange: () => {
      ownAccount.hidden = select.value !== '';
    } },
    h('option', { value: '' }, 'Eigen account'),
    targets.map(({ id, name }) => h('option', { value: id, selected: id === person?.immichPersonId }, `Account van ${name}`)));
    ownAccount.hidden = select.value !== '';

    return h('fieldset', {},
      h('legend', {}, 'Immich'),
      targets.length > 0 && !isTarget && h('label', { class: 'field' },
        h('span', {}, 'Albums en foto\'s komen in'), select,
        h('small', {}, 'Kies iemand anders als deze persoon geen eigen Immich-account heeft.')),
      ownAccount);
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

  async #edit(person = null) {
    const id = await openDialog({
      title: person ? `${person.name} bewerken` : 'Persoon toevoegen',
      content: [
        field('Naam', { name: 'name', value: person?.name, required: true, autofocus: true, autocomplete: 'off' }),
        h('fieldset', {},
          h('legend', {}, 'Synology'),
          field('Gebruikersnaam', { name: 'synologyUsername', value: person?.synologyUsername, autocomplete: 'off', spellcheck: 'false' },
            'Exact zoals in DSM. Nodig om gedeelde albums te herkennen.'),
          field('Wachtwoord', { name: 'synologyPassword', type: 'password', autocomplete: 'new-password',
            placeholder: person?.hasSynologyPassword ? FILLED_IN : null })),
        this.#immichFields(person),
      ],
      submit: 'Opslaan en controleren',
      extra: person && ((finish) => h('button', { type: 'button', class: 'quiet danger', onclick: async () => {
        if (await this.#remove(person)) {
          finish(null);
        }
      } }, 'Verwijderen')),
      onSubmit: async (values) => {
        const result = await call('savePerson', { ...values, id: person?.id });
        this.#app.setSettings(result.settings);
        return result.id;
      },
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

function checkbox(label, name, checked) {
  return h('label', { class: 'checkbox' }, h('input', { type: 'checkbox', name, checked: Boolean(checked) }), label);
}
