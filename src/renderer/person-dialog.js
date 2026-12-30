import { field, openDialog } from './dialogs.js';
import { h } from './dom.js';

const FILLED_IN = 'Ingevuld, laat leeg om te behouden';
const API_PERMISSIONS = [
  'user.read', 'asset.read', 'asset.upload', 'asset.share', 'album.read', 'album.create',
  'albumAsset.create', 'albumUser.create', 'albumUser.update',
];

/**
 * Edits a person, or adds one when person is null.
 * Resolves with the result of save, or null when nothing was saved.
 * @param save receives the values of the form
 * @param remove resolves with whether the person was really removed
 */
export function openPersonDialog({ person, people, save, remove }) {
  return openDialog({
    title: person ? `${person.name} bewerken` : 'Persoon toevoegen',
    content: [
      field('Naam', { name: 'name', value: person?.name, required: true, autofocus: true, autocomplete: 'off' }),
      synologyFields(person),
      immichFields(person, people),
    ],
    submit: 'Opslaan en controleren',
    extra: person && ((finish) => h('button', { type: 'button', class: 'quiet danger', onclick: async () => {
      if (await remove()) {
        finish(null);
      }
    } }, 'Verwijderen')),
    onSubmit: (values) => save({ ...values, id: person?.id }),
  });
}

function synologyFields(person) {
  return h('fieldset', {},
    h('legend', {}, 'Synology'),
    field('Gebruikersnaam', { name: 'synologyUsername', value: person?.synologyUsername, autocomplete: 'off', spellcheck: 'false' },
      'Exact zoals in DSM. Nodig om gedeelde albums te herkennen.'),
    field('Wachtwoord', { name: 'synologyPassword', type: 'password', autocomplete: 'new-password',
      placeholder: person?.hasSynologyPassword ? FILLED_IN : null }));
}

/** Choose between an own Immich account and the account of someone else. */
function immichFields(person, people) {
  const targets = people.filter(({ id, immichPersonId }) => id !== person?.id && !immichPersonId);
  const isTarget = people.some(({ immichPersonId }) => person && immichPersonId === person.id);
  const ownAccount = h('div', { class: 'own-account' },
    field('API-sleutel', { name: 'immichApiKey', type: 'password', autocomplete: 'off',
      placeholder: person?.hasImmichApiKey ? FILLED_IN : null },
    'Maak deze in Immich aan bij Accountinstellingen, ingelogd als deze persoon.'),
    h('details', {}, h('summary', {}, 'Benodigde rechten'), h('p', {}, API_PERMISSIONS.join(', ')),
      h('p', {}, 'Alleen voor het tabblad Opruimen ook: asset.delete')));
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
