import { extname } from 'node:path';

/**
 * Reads the photos and videos in a folder and its subfolders.
 * Returns them in { items }, and in { ignored } the number of files that Immich does not accept.
 * @param immich account that knows which files are accepted
 */
export async function folderPhotos({ synology, immich, folder, signal, onProgress }) {
  const files = await synology.folderItems(folder, {
    signal,
    onFound: (found) => onProgress({ type: 'progress', step: 'reading', found }),
  });
  const extensions = await immich.supportedExtensions(signal);
  const items = files.filter(({ filename }) => extensions.has(extname(filename).toLowerCase()));
  return { items, ignored: files.length - items.length };
}
