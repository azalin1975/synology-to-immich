// Such as SYNOFILE_THUMB_M.png, SYNOPHOTO_THUMB_XL.jpg, SYNOPHOTO_FILM_M.mp4 and SYNOVIDEO_VIDEO_SCREENSHOT.jpg
const THUMBNAIL_NAME = /^SYNO(FILE?|PHOTO|VIDEO|INDEX)_/i;

/**
 * Whether Synology made this file itself, as a smaller version of a photo or video.
 * These belong in hidden @eaDir folders. When they were copied to a normal folder,
 * Synology Photos lists them as if they were photos.
 */
export const isThumbnail = ({ filename }) => THUMBNAIL_NAME.test(filename);
