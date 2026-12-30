import { files } from './counts.js';

const IN_IMMICH = ['album-missing', 'not-in-album']; // the file itself is safe, only its album is not complete

const NEEDS_ALBUM = [...IN_IMMICH, 'not-copied', 'same-name']; // synchronizing adds these to the album

const checked = ({ folders }) => folders.filter(({ error }) => !error);

/** Counts for a report as described in SharedFolderSync. */
export function countSharedFolder(report) {
  const folders = checked(report);
  const reasons = folders.flatMap(({ problems }) => problems.map(({ reason }) => reason.code));
  const total = folders.reduce((sum, folder) => sum + folder.total, 0);
  const notInAlbum = reasons.filter((code) => IN_IMMICH.includes(code)).length;
  const unsupported = reasons.filter((code) => code === 'unsupported').length;
  const missing = reasons.length - notInAlbum;
  return {
    total,
    inImmich: total - missing,
    toUpload: report.toUpload,
    notInAlbum,
    unsupported,
    otherProblems: missing - report.toUpload - unsupported, // these cannot be solved by synchronizing
    newAlbums: countNewAlbums(folders),
    unreadable: report.folders.length - folders.length,
  };
}

/** Folders with the same name share one album. A folder without anything for Immich gets none. */
function countNewAlbums(folders) {
  const needed = folders.filter(({ album, albumExists, problems }) =>
    album && !albumExists && problems.some(({ reason }) => NEEDS_ALBUM.includes(reason.code)));
  return new Set(needed.map(({ album }) => album)).size;
}

/** The conclusion of a report, as { title, text, complete }. */
export function summarizeSharedFolder(report, { cancelled }) {
  const counts = countSharedFolder(report);
  const { title, complete } = conclusion(report.folder, counts);
  return {
    title: cancelled ? 'Synchroniseren gestopt.' : title,
    text: [
      report.applied && `${files(report.uploaded)} geüpload en ${files(report.addedToAlbums)} aan een album toegevoegd.`,
      counts.toUpload > 0 && `Te uploaden: ${files(counts.toUpload)}.`,
      counts.otherProblems > 0 && `Niet te uploaden: ${files(counts.otherProblems)}.`,
      counts.unsupported > 0 && `Niet ondersteund door Immich: ${files(counts.unsupported)}.`,
      counts.notInAlbum > 0 && `Nog niet in het album: ${files(counts.notInAlbum)}.`,
      counts.unreadable > 0 && `Mappen die niet gelezen konden worden: ${counts.unreadable.toLocaleString('nl-NL')}.`,
    ].filter(Boolean).join(' '),
    complete: complete && !cancelled,
  };
}

function conclusion(folder, { total, inImmich, notInAlbum, unsupported, unreadable }) {
  if (total === 0 && unreadable === 0) {
    return { title: `Er staan geen bestanden in ${folder}.`, complete: false };
  }
  if (unreadable > 0 || inImmich + unsupported < total) {
    return { title: `Nog niet alles uit ${folder} staat in Immich.`, complete: false };
  }
  if (unsupported > 0) {
    return { title: `Alles uit ${folder} staat in Immich, behalve bestanden die Immich niet ondersteunt.`, complete: false };
  }
  return notInAlbum > 0
    ? { title: `Alles uit ${folder} staat in Immich, maar nog niet alles staat in een album.`, complete: false }
    : { title: `Alles uit ${folder} staat in Immich.`, complete: true };
}
