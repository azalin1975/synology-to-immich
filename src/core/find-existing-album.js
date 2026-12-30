/**
 * Returns the id of the Immich album that belongs to a Synology album, or null. It is
 * known from an earlier run, or else it is the only album with the same name.
 * @param linkKey of the Synology album in links
 * @param uniqueName whether this is the only Synology album of the owner with this name
 * @param ownedAlbums Immich albums of the owner
 */
export function findExistingAlbum({ name, linkKey, uniqueName, ownedAlbums, links }) {
  const known = links.get(linkKey)?.albumId;
  if (ownedAlbums.some(({ id }) => id === known)) {
    return known;
  }
  // Never take over an album that belongs to another Synology album
  const candidates = ownedAlbums.filter(({ id, albumName }) => albumName === name && !links.isUsed(id));
  return uniqueName && candidates.length === 1 ? candidates[0].id : null;
}
