import { photos } from './counts.js';

/** What an upload of the Personal Space is doing now. */
export function spaceProgressText({ step, done, total, failed }) {
  switch (step) {
    case 'reading':
      return 'Foto\'s in Synology lezen';
    case 'loading':
      return 'Foto\'s in Immich lezen';
    case 'uploading':
      return `${done.toLocaleString('nl-NL')} van ${photos(total)} verwerkt${failed > 0 ? `, ${failed.toLocaleString('nl-NL')} niet gelukt` : ''}`;
    default:
      return 'Verbinding maken met Immich';
  }
}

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
