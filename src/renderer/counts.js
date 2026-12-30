const plural = (count, one, many) => `${count.toLocaleString('nl-NL')} ${count === 1 ? one : many}`;

export const photos = (count) => plural(count, 'foto', "foto's");
export const files = (count) => plural(count, 'bestand', 'bestanden');
export const size = (bytes) => {
  const gigabytes = bytes / 1e9;
  return gigabytes >= 0.1
    ? `${gigabytes.toLocaleString('nl-NL', { maximumFractionDigits: 1 })} GB`
    : `${Math.ceil(bytes / 1e6).toLocaleString('nl-NL')} MB`;
};
export const albums = (count) => plural(count, 'album', 'albums');
