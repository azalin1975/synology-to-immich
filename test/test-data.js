import { createHash } from 'node:crypto';

const TAKEN = 1719835200; // 2024-07-01 12:00:00
const LOCAL_TIME = '2024-07-01T12:00:00.000Z';
const sha1 = (content) => createHash('sha1').update(content).digest('hex');

export const photo = (id, filename, content, owner, time = TAKEN) => ({
  id, filename, filesize: content.length, time, owner_user_id: owner, indexed_time: 0, content,
});
export const album = (id, name, owner, items, permission = []) => ({
  id, name, owner_user_id: owner, item_count: items.length, additional: { sharing_info: { permission } }, items,
});
export const asset = (id, owner, filename, content, extra = {}) => ({
  id, ownerId: owner, originalFileName: filename, localDateTime: LOCAL_TIME, isTrashed: false,
  exifInfo: { fileSizeInByte: content.length }, checksum: sha1(content), ...extra,
});
