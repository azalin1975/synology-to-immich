import { albumDetails } from './album-details.js';
import { albumStatus } from './album-status.js';
import { photos } from './counts.js';
import { h } from './dom.js';

/**
 * One album in the list, with the result of its last run if there is one.
 * @param activity what a run is doing with this album now: 'busy', 'waiting' or null
 * @param personOf returns the person with an id
 * @param onSelect receives whether the album is now selected
 */
export function albumRow({ album, result, selected, open, activity, disabled, personOf, onSelect, onToggleDetails }) {
  const { text, style } = albumStatus(album, result, activity);
  return h('li', { class: 'album' },
    h('label', {},
      h('input', {
        type: 'checkbox',
        checked: selected,
        disabled,
        onchange: (event) => onSelect(event.target.checked),
      }),
      h('span', { class: 'album-name' }, album.name),
      h('span', { class: 'album-shared' }, album.sharedWith.length > 0 ? `Gedeeld met ${album.sharedWith.join(', ')}` : '')),
    h('div', { class: 'album-count' },
      countText(album, result),
      result && !result.error && result.total > 0 && peopleStrip(result, personOf)),
    h('span', { class: `status ${style}` }, text),
    result && h('button', {
      class: 'quiet details-toggle',
      'aria-expanded': String(open),
      'aria-label': `Details van ${album.name}`,
      onclick: onToggleDetails,
    }, open ? 'Verberg' : 'Details'),
    result && open && albumDetails(result, personOf));
}

function countText(album, result) {
  if (album.immichCount === null && !result?.exists) {
    return photos(album.count);
  }
  return `Synology ${album.count}, Immich ${result?.immichCount ?? album.immichCount}`;
}

/** Shows whose photos the album consists of. Every person has a fixed color. */
function peopleStrip({ found, missing }, personOf) {
  const parts = found.map(({ personId, count }) => ({ person: personOf(personId), count }));
  const description = [
    ...parts.map(({ person, count }) => `${person.name} ${count}`),
    ...(missing.length > 0 ? [`${missing.length} niet gevonden`] : []),
  ].join(', ');
  return h('span', { class: 'strip', role: 'img', 'aria-label': description, title: description },
    parts.map(({ person, count }) => h('span', { style: { 'flex-grow': count, background: person.color } })),
    missing.length > 0 && h('span', { class: 'strip-missing', style: { 'flex-grow': missing.length } }));
}
