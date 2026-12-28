import { photos } from './counts.js';

/** Summary of a finished or stopped run, as { title, text }. */
export function summarizeSpace(result, { apply, cancelled }) {
  const name = apply ? 'Uploaden' : 'Proefronde';
  return {
    title: `${name} ${cancelled ? 'gestopt' : 'klaar'}.`,
    text: result?.applied
      ? `${photos(result.uploaded)} geüpload naar Immich.`
      : 'Er is niets gewijzigd.',
  };
}
