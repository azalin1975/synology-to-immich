import { isComplete, partStatus, partTitle, problemsByReason, reportParts } from './check-texts.js';
import { albums as countAlbums, files, photos } from './counts.js';
import { h } from './dom.js';
import { errorText } from './messages.js';

const MAX_VISIBLE = 100; // photos per reason. The saved report contains all of them

/** Shows a report as described in TransferCheck. @param personOf returns the person with an id */
export function checkReport(report, personOf) {
  const incomplete = reportParts(report).filter((part) => !isComplete(part));
  const hasProblems = incomplete.some(({ error }) => !error);
  return [
    totals(report),
    incomplete.length > 0 && h('div', {},
      h('h2', {}, 'Niet in orde'),
      h('div', { class: 'report-parts' }, incomplete.map((part) => partDetails(part, personOf)))),
    hasProblems && !report.contentCompared && h('p', { class: 'explanation' },
      'Foto\'s zijn herkend aan naam, grootte en datum. Een foto die in Immich een andere naam heeft, staat hier als niet gevonden. Vink aan dat de inhoud ook wordt vergeleken om dat zeker te weten.'),
  ].filter(Boolean);
}

function totals({ albums, space, moments }) {
  const completeAlbums = albums.filter(isComplete).length;
  const photoTotals = ({ total, problems }) =>
    `${(total - problems.length).toLocaleString('nl-NL')} van ${total.toLocaleString('nl-NL')} foto's in orde`;
  const rows = [
    ['Albums', albums.length === 0
      ? 'Geen eigen albums in Synology'
      : `${completeAlbums.toLocaleString('nl-NL')} van ${countAlbums(albums.length)} compleet`],
    ['Persoonlijke ruimte', space.error ? 'Niet gecontroleerd' : photoTotals(space)],
    moments && ['Moments', moments.error ? 'Niet gecontroleerd' : photoTotals(moments)],
    moments?.ignored > 0 && ['Andere bestanden in Moments', moments.ignored.toLocaleString('nl-NL')],
  ].filter(Boolean);
  return h('dl', {}, rows.flatMap(([label, text]) => [h('dt', {}, label), h('dd', {}, text)]));
}

/** One part of a report with its problems. The part has its kind, like in reportParts. */
export function partDetails(part, personOf) {
  return h('details', {},
    h('summary', {},
      h('span', { class: 'report-name' }, partTitle(part)),
      h('span', { class: `status ${part.error ? 'bad' : 'attention'}` }, partStatus(part))),
    part.error
      ? h('div', { class: 'report-reason' }, h('p', { class: 'error' }, errorText(part.error)))
      : problemsByReason(part, personOf).map((group) => reasonDetails(group, part, personOf)));
}

function reasonDetails({ text, problems }, { kind }, personOf) {
  return h('div', { class: 'report-reason' },
    h('p', {}, h('strong', {}, `${kind === 'folder' ? files(problems.length) : photos(problems.length)}:`), ` ${text}`),
    h('ul', { class: 'missing' }, problems.slice(0, MAX_VISIBLE).map(({ filename, folder, personId }) => h('li', {},
      h('div', {}, filename, folder && h('small', {}, folder)),
      // In the other parts everything belongs to the same person
      kind === 'album' && h('span', {}, personId ? personOf(personId).name : 'onbekende maker')))),
    problems.length > MAX_VISIBLE && h('small', {},
      `Dit zijn de eerste ${MAX_VISIBLE}. Sla het rapport op om alles te zien.`));
}
