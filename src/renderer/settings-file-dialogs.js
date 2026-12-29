import { call } from './backend.js';
import { field, openDialog } from './dialogs.js';
import { h } from './dom.js';

const MIN_PASSWORD_LENGTH = 8;

/** Resolves with whether a file was saved. */
export async function exportSettings() {
  const passwordFields = h('fieldset', {},
    field('Wachtwoord voor het bestand', { name: 'password', type: 'password', required: true,
      minlength: MIN_PASSWORD_LENGTH, autocomplete: 'new-password' },
    `Minstens ${MIN_PASSWORD_LENGTH} tekens. Zonder dit wachtwoord kan niemand het bestand openen, ook jij niet.`),
    field('Herhaal het wachtwoord', { name: 'repeated', type: 'password', required: true, autocomplete: 'new-password' }));
  const withSecrets = h('input', { type: 'checkbox', checked: true, onchange: () => {
    passwordFields.hidden = !withSecrets.checked;
    passwordFields.disabled = !withSecrets.checked; // otherwise the empty fields block the form
  } });

  return Boolean(await openDialog({
    title: 'Instellingen exporteren',
    content: [
      h('p', {}, 'Het bestand bevat de servers, de personen en welke albums al zijn overgezet. Er staan geen foto\'s in.'),
      h('label', { class: 'checkbox' }, withSecrets, 'Wachtwoorden en API-sleutels meenemen'),
      passwordFields,
    ],
    submit: 'Exporteren',
    onSubmit: ({ password, repeated }) => {
      if (password !== repeated) {
        throw new Error('De twee wachtwoorden zijn niet gelijk.');
      }
      return call('exportSettings', password);
    },
  }));
}

/** Resolves with the new settings, or null when nothing was imported. */
export async function importSettings() {
  const chosen = await call('chooseSettingsFile');
  if (!chosen) {
    return null;
  }
  const { name, file } = chosen;
  const date = new Date(file.exportedAt).toLocaleDateString('nl-NL', { dateStyle: 'long' });
  return openDialog({
    title: 'Instellingen importeren?',
    content: [
      h('p', {}, `${name}, geëxporteerd op ${date}.`),
      h('p', {}, 'Dit vervangt de servers en alle personen die nu in de app staan. In Synology en Immich verandert niets.'),
      file.encrypted
        ? field('Wachtwoord van het bestand', { name: 'password', type: 'password', required: true, autofocus: true, autocomplete: 'off' })
        : h('p', { class: 'warning' }, 'Er staan geen wachtwoorden en API-sleutels in dit bestand. Die vul je daarna per persoon opnieuw in.'),
    ],
    submit: 'Importeren',
    onSubmit: ({ password }) => call('importSettings', file, password),
  });
}
