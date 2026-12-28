import { photos } from './counts.js';
import { h } from './dom.js';
import { errorText } from './messages.js';
import { missingReasonText } from './missing-reasons.js';
import { personDot } from './person-dot.js';

const signed = (count) => (count > 0 ? `+${count}` : `\u2212${-count}`);

/** Explains the result of a run for one album. @param personOf returns the person with an id */
export function albumDetails(result, personOf) {
  if (result.error) {
    return h('div', { class: 'details' }, h('p', { class: 'error' }, errorText(result.error)));
  }
  return h('div', { class: 'details' },
    h('ul', { class: 'people-counts' }, result.found.map(({ personId, count }) => {
      const person = personOf(personId);
      return h('li', {}, personDot(person), `${person.name}: ${photos(count)}`);
    })),
    (result.exists || result.synced) && comparison(result),
    sharing(result, personOf),
    result.synced && h('p', {}, `${photos(result.added)} toegevoegd, ${photos(result.present)} stonden er al in.`),
    result.uploaded > 0 && h('p', {}, `Uit Synology gekopieerd omdat ze in Immich ontbraken: ${photos(result.uploaded)}.`),
    result.uploadedLive > 0 && h('p', { class: 'warning' },
      `Bij ${photos(result.uploadedLive)} met bewegend beeld (Live Photo) is alleen de foto gekopieerd, niet het filmpje.`),
    result.failed > 0 && h('p', { class: 'error' }, `Immich weigerde ${photos(result.failed)}.`),
    result.missing.length > 0 && missingPhotos(result.missing, personOf));
}

/** Explains where the difference between both albums comes from. */
function comparison({ total, immichCount, missing, identical, toAdd, onlyInImmich }) {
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

function sharing({ members, unknownMembers }, personOf) {
  const names = members.map(({ personId, role }) =>
    `${personOf(personId).name} (${role === 'editor' ? 'mag toevoegen' : 'mag bekijken'})`);
  return [
    names.length > 0 && h('p', {}, `Gedeeld in Immich met ${names.join(', ')}.`),
    unknownMembers.length > 0 && h('p', { class: 'warning' },
      `In Synology ook gedeeld met ${unknownMembers.join(', ')}. Voeg die toe bij Instellingen om het album ook in Immich te delen.`),
  ];
}

function missingPhotos(missing, personOf) {
  const possible = missing.filter(({ reason }) => !reason).length;
  return h('div', {},
    h('p', { class: 'warning' }, `${photos(missing.length)} niet gevonden in Immich.`),
    possible > 0 && h('p', {},
      `Uit Synology te kopiëren: ${photos(possible)}. Kies daarvoor Overzetten naar Immich en vink het kopiëren aan.`),
    h('ul', { class: 'missing' }, missing.map(({ filename, personId, reason }) =>
      h('li', {},
        h('div', {}, filename, reason && h('small', {}, missingReasonText(reason))),
        h('span', {}, personId ? personOf(personId).name : 'onbekende maker')))));
}
