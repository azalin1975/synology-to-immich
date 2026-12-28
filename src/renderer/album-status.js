import { photos } from './counts.js';

const status = (text, style = '') => ({ text, style });

/** What the row says about an album, before and after a run. */
export function albumStatus(album, result) {
  return result ? statusAfterRun(result) : statusBeforeRun(album);
}

function statusAfterRun(result) {
  if (result.error) {
    return status('Mislukt', 'bad');
  }
  if (result.total === 0) {
    return status('Leeg, wordt overgeslagen');
  }
  if (result.missing.length > 0) {
    return status(`${result.missing.length} niet gevonden`, 'attention');
  }
  if (result.synced) {
    return status('Bijgewerkt', 'good');
  }
  return result.exists && result.toAdd === 0
    ? status('Al bijgewerkt', 'good')
    : status(`${photos(result.toAdd)} toe te voegen`, 'good');
}

function statusBeforeRun({ count, immichCount, syncedAt }) {
  if (!syncedAt) {
    return status('');
  }
  const date = new Date(syncedAt).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
  if (immichCount === null) {
    return status(`Overgezet op ${date}`);
  }
  const difference = immichCount - count;
  return difference === 0
    ? status(`Gelijk, ${date}`, 'good')
    : status(`${Math.abs(difference)} ${difference < 0 ? 'minder' : 'meer'} in Immich, ${date}`, 'attention');
}
