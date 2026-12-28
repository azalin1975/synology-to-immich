/**
 * Where SpaceView can upload photos from, as { name, explanation, folder }.
 * With a folder, the user can change it and only the photos in it are uploaded.
 */

export const PERSONAL_SPACE = {
  name: 'Persoonlijke ruimte',
  explanation: (person, account) =>
    `Zet alle foto's en video's uit de persoonlijke ruimte van ${person} in het Immich-account van ${account}, ook als ze niet in een album zitten. Wat al in Immich staat, wordt overgeslagen. De gedeelde ruimte hoort hier niet bij.`,
};

export const MOMENTS = {
  name: 'Moments',
  folder: '/home/Moments',
  explanation: (person, account) =>
    `Zet alle foto's en video's uit de oude map Moments van ${person}, met alle submappen, in het Immich-account van ${account}. Synology Photos toont die map meestal niet. Wat al in Immich staat, wordt overgeslagen. Vul de map in zoals ${person} die in File Station ziet; "home" is de eigen map van ${person}.`,
};
