const number = (value) => value.toLocaleString('nl-NL');

const STEPS = {
  connecting: () => 'Verbinding maken met Immich',
  // The number of files in a folder is not known in advance
  reading: (event) => `Lezen uit Synology${event.found ? `: ${number(event.found)} bestanden gevonden` : current(event)}`,
  loading: () => 'Foto\'s opzoeken in Immich',
  albums: (event) => `Albums lezen uit Immich${current(event)}`,
  comparing: (event) => `Foto's vergelijken${current(event)}`,
  checking: (event) => `Ontbrekende foto's controleren${current(event)}`,
  uploading: (event) => `Foto's kopiëren naar Immich${current(event)}${event.failed > 0 ? `, ${number(event.failed)} niet gelukt` : ''}`,
  trashing: ({ done, total }) => `Naar de prullenbak verplaatsen: ${number(done)} van ${number(total)}`,
  // Added in large groups, so there is no current photo
  adding: ({ done, total }) => `Foto's toevoegen aan het album: ${number(done)} van ${number(total)}`,
};

/** Which one is being handled now. */
function current({ done, total }) {
  return total ? `: ${number(Math.min(done + 1, total))} van ${number(total)}` : '';
}

/** What a run is doing now, for a progress event as described in Migration. */
export const progressText = (event) => STEPS[event.step](event);

/** Which file is being read or copied now, or an empty text. */
export function fileText({ step, file }) {
  if (!file) {
    return '';
  }
  const action = step === 'comparing' ? 'Wordt gelezen om te vergelijken' : 'Wordt gekopieerd';
  const size = file.size >= 1e6 ? `, ${megabytes(file.done)} van ${megabytes(file.size)} MB` : '';
  return `${action}: ${file.name}${size}`;
}

const megabytes = (bytes) => (bytes / 1e6).toLocaleString('nl-NL', { maximumFractionDigits: 1 });

/**
 * How far a step is, from 0 to 1. Includes the part of the current file that is done.
 * Returns null when that is unknown, or when there is only one thing to wait for.
 */
export function progressFraction({ done, total, file }) {
  if (!total || (total === 1 && !file)) {
    return null;
  }
  const partOfFile = file?.size > 0 ? Math.min(file.done / file.size, 1) : 0;
  return Math.min((done + partOfFile) / total, 1);
}
