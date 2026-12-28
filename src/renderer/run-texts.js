import { albums as countAlbums, photos } from './counts.js';

/** Summary of a finished or stopped run, as { title, text }. */
export function summarizeRun(results, { apply, cancelled }) {
  const failed = results.filter(({ error }) => error).length;
  const good = results.filter(({ error }) => !error);
  const sum = (count) => good.reduce((total, result) => total + count(result), 0);
  const missing = sum((result) => result.missing.length);
  const uploaded = sum((result) => result.uploaded);
  const found = sum((result) => result.total - result.missing.length);

  const name = apply ? 'Overzetten' : 'Proefronde';
  return {
    title: cancelled ? `${name} gestopt na ${countAlbums(results.length)}.` : `${name} klaar.`,
    text: [
      apply
        ? `${photos(sum(({ added }) => added))} toegevoegd aan ${countAlbums(good.filter(({ synced }) => synced).length)}.`
        : `${photos(found)} gevonden in ${countAlbums(good.length)}. Er is niets gewijzigd.`,
      uploaded > 0 ? `Daarvan ${uploaded === 1 ? 'is 1 ontbrekende foto' : `zijn ${uploaded.toLocaleString('nl-NL')} ontbrekende foto's`} uit Synology gekopieerd.` : '',
      missing > 0 ? `${photos(missing)} niet gevonden in Immich.` : '',
      failed > 0 ? `${countAlbums(failed)} mislukt, zie de details.` : '',
    ].filter(Boolean).join(' '),
  };
}
