import { h } from './dom.js';

/** The color that belongs to a person everywhere in the app. */
export function personDot(person) {
  return h('span', { class: 'dot', style: { background: person.color }, 'aria-hidden': 'true' });
}
