import { AppError } from './app-error.js';
import { isThumbnail } from './is-thumbnail.js';

const NAME_PART = 'SYNO'; // in the name of every thumbnail that Synology makes

/**
 * Finds the thumbnails that Synology made in one Immich account, and moves them to
 * the trash of Immich. They came along with uploads before the app skipped them.
 * It never deletes anything permanently: Immich keeps the trash for a while, so a
 * mistake can be undone there.
 */
export class ThumbnailCleaner {
  #immich;
  #signal;
  #onProgress;

  constructor({ immich, signal, onProgress = () => {} }) {
    this.#immich = immich;
    this.#signal = signal;
    this.#onProgress = onProgress;
  }

  /**
   * Changes nothing.
   * @returns { files, external }: files as { id, filename, taken, size }, and the number of
   *   thumbnails in external libraries. Those are left alone, because emptying the trash
   *   would delete them from the folder outside Immich.
   */
  async find() {
    this.#onProgress({ type: 'progress', step: 'connecting' });
    await this.#immich.connect(this.#signal);
    this.#onProgress({ type: 'progress', step: 'loading' });
    const assets = await this.#immich.ownAssetsByName(NAME_PART, this.#signal);
    const thumbnails = assets.filter(({ originalFileName }) => isThumbnail({ filename: originalFileName }));
    const uploaded = thumbnails.filter(({ libraryId }) => !libraryId);
    return {
      files: uploaded.map((asset) => ({
        id: asset.id,
        filename: asset.originalFileName,
        taken: asset.localDateTime,
        size: asset.exifInfo?.fileSizeInByte ?? 0,
      })),
      external: thumbnails.length - uploaded.length,
    };
  }

  /**
   * Moves only files that were shown to the user and that are still thumbnails in this account.
   * @param shownIds ids from an earlier find
   * @param onTrashed receives how many files were moved so far
   */
  async trash(shownIds, onTrashed) {
    const shown = new Set(shownIds);
    const { files } = await this.find();
    // Without the trash, Immich deletes these files permanently
    if (!await this.#immich.hasTrash(this.#signal)) {
      throw new AppError('trash-disabled');
    }
    const ids = files.map(({ id }) => id).filter((id) => shown.has(id));
    await this.#immich.moveToTrash(ids, {
      signal: this.#signal,
      onProcessed: (done) => {
        onTrashed(done);
        this.#onProgress({ type: 'progress', step: 'trashing', done, total: ids.length });
      },
    });
  }
}
