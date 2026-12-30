import { albums as countAlbums, files, photos } from './counts.js';
import { errorText } from './messages.js';
import { missingReasonText } from './missing-reasons.js';

/**
 * The kinds of parts in a report, as described in TransferCheck and SharedFolderSync, and how to complete them.
 * Reasons replaces some of the texts in REASONS.
 */
const PARTS = {
  album: { label: 'Album', upload: 'Zet het album over op het tabblad Albums en vink het kopiëren van ontbrekende foto\'s aan.' },
  space: { label: 'Persoonlijke ruimte', upload: 'Upload wat ontbreekt op het tabblad Persoonlijke ruimte.' },
  moments: { label: 'Moments', upload: 'Upload wat ontbreekt op het tabblad Moments.' },
  folder: {
    label: 'Gedeelde map',
    upload: 'Kies Synchroniseren om het te kopiëren.',
    reasons: {
      'album-missing': () => 'Het bestand staat in Immich, maar het album van deze map nog niet. Synchroniseren maakt het album.',
      'not-in-album': () => 'Het bestand staat in Immich, maar nog niet in het album van deze map. Synchroniseren voegt het toe.',
      'same-name': () => 'In Immich staat een bestand met dezelfde naam, maar het is niet zeker dat het hetzelfde is. Synchroniseren kopieert het alleen als het echt ontbreekt.',
    },
  },
};

/** Reasons that only a check gives. The others are in missing-reasons.js. */
const REASONS = {
  'album-missing': () => 'De foto staat in Immich, maar het album nog niet. Zet het album over op het tabblad Albums.',
  'not-in-album': () => 'De foto staat in Immich, maar nog niet in dit album. Zet het album opnieuw over op het tabblad Albums.',
  'not-copied': (reason, { upload }) => `Niet gevonden in Immich. ${upload}`,
  'same-name': (reason, { upload }) =>
    `In Immich staat alleen een foto met dezelfde naam en een andere grootte of datum. Vergelijk ook de inhoud om te zien of het dezelfde is. Zo niet: ${upload}`,
  'other-account': ({ personId }, part, personOf) => `Staat alleen in het Immich-account van ${personOf(personId).name}.`,
  'live-video': () => 'Van deze Live Photo staat de foto in Immich, maar het filmpje niet. Deze app kan het filmpje niet kopiëren.',
  unsupported: ({ extension }) => `Immich ondersteunt dit soort bestand niet (${extension || 'zonder extensie'}).`,
};

const reasonText = (reason, kind, personOf) =>
  (PARTS[kind].reasons?.[reason.code] ?? REASONS[reason.code])?.(reason, PARTS[kind], personOf) ?? missingReasonText(reason);

/** All parts of a report in one list, each with its kind: 'album', 'space' or 'moments'. */
export function reportParts({ albums, space, moments }) {
  return [
    ...albums.map((album) => ({ kind: 'album', ...album })),
    { kind: 'space', ...space },
    ...(moments ? [{ kind: 'moments', ...moments }] : []),
  ];
}

export const isComplete = ({ error, problems }) => !error && problems.length === 0;

export const partTitle = ({ kind, name }) => (['album', 'folder'].includes(kind) ? name : PARTS[kind].label);

/** What is wrong with a part that is not complete. */
export function partStatus({ kind, error, total, exists, problems }) {
  if (error) {
    return 'Niet gecontroleerd';
  }
  if (kind === 'album' && !exists) {
    return `Album staat niet in Immich, ${photos(total)}`;
  }
  return `${problems.length.toLocaleString('nl-NL')} van ${kind === 'folder' ? files(total) : photos(total)} niet in orde`;
}

/** The conclusion of a report, as { title, text, complete }. */
export function summarizeCheck(report, name) {
  const parts = reportParts(report);
  const unchecked = parts.filter(({ error }) => error);
  const incomplete = parts.filter((part) => !part.error && !isComplete(part));
  const incompleteAlbums = incomplete.filter(({ kind }) => kind === 'album').length;
  const uncheckedText = unchecked.length > 0 ? `Niet gecontroleerd: ${unchecked.map(partTitle).join(', ')}.` : '';
  if (incomplete.length === 0) {
    return {
      title: unchecked.length > 0 ? 'Alles wat gecontroleerd kon worden, staat in Immich.' : `Alles van ${name} staat in Immich.`,
      text: uncheckedText,
      complete: unchecked.length === 0,
    };
  }
  const texts = [
    incompleteAlbums > 0 && `${incompleteAlbums.toLocaleString('nl-NL')} van ${countAlbums(report.albums.length)}`,
    ...incomplete.filter(({ kind }) => kind !== 'album')
      .map((part) => `${partTitle(part)}: ${photos(part.problems.length)}`),
  ].filter(Boolean);
  return {
    title: `Nog niet alles van ${name} staat in Immich.`,
    text: [`Niet in orde: ${texts.join('; ')}.`, uncheckedText].filter(Boolean).join(' '),
    complete: false,
  };
}

/** The problems of a part per reason, as { text, problems }, with the most common reason first. */
export function problemsByReason({ kind, problems }, personOf) {
  return [...Map.groupBy(problems, ({ reason }) => reasonText(reason, kind, personOf))]
    .map(([text, list]) => ({ text, problems: list }))
    .sort((a, b) => b.problems.length - a.problems.length);
}

/** The whole report as rows for a spreadsheet, with a row for every photo that is not in order. */
export const reportRows = (report, personOf) => partRows(reportParts(report), personOf);

/** Like reportRows, for a list of parts that each have their kind. */
export function partRows(parts, personOf) {
  const rows = parts.flatMap((part) => {
    const { label } = PARTS[part.kind];
    const name = part.name ?? '';
    if (part.error) {
      return [[label, name, '', '', '', '', `Niet gecontroleerd. ${errorText(part.error)}`]];
    }
    return part.problems.map(({ filename, folder, personId, taken, reason }) => [
      label,
      name,
      filename,
      folder ?? '',
      personId ? personOf(personId).name : '',
      taken ? new Date(taken * 1000).toISOString().slice(0, 19).replace('T', ' ') : '',
      reasonText(reason, part.kind, personOf),
    ]);
  });
  return [['Onderdeel', 'Naam', 'Bestand', 'Map', 'Van', 'Gemaakt', 'Reden'], ...rows];
}
