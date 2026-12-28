const plural = (count, one, many) => `${count.toLocaleString('nl-NL')} ${count === 1 ? one : many}`;

export const photos = (count) => plural(count, 'foto', "foto's");
export const albums = (count) => plural(count, 'album', 'albums');
