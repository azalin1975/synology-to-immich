import { files } from './counts.js';

/** Synology uses the same few names for all thumbnails, so counts per name are easier to judge than a long list. */
export function countPerName(found) {
  const groups = Object.groupBy(found, ({ filename }) => filename);
  return Object.entries(groups)
    .map(([filename, { length: count }]) => ({ filename, count }))
    .sort((a, b) => b.count - a.count || a.filename.localeCompare(b.filename));
}

/** Summary of a finished or stopped cleanup, as { title, text }. */
export function summarizeCleanup({ cancelled, trashed }) {
  return {
    title: `Opruimen ${cancelled ? 'gestopt' : 'klaar'}.`,
    text: trashed > 0
      ? `${files(trashed)} naar de prullenbak van Immich verplaatst. Je kunt ze daar terugzetten tot Immich de prullenbak leegt.`
      : 'Er is niets verplaatst.',
  };
}
