const SERVERS = { synology: 'Synology', immich: 'Immich' };

const MESSAGES = {
  'no-server': ({ server }) => `Vul bij Instellingen eerst het adres van ${SERVERS[server]} in.`,
  'invalid-url': ({ url }) => `"${url}" is geen geldig adres. Begin met http:// of https://.`,
  'no-synology-login': ({ name }) => `Vul bij Instellingen de Synology-gebruikersnaam en het wachtwoord van ${name} in.`,
  'no-api-key': ({ name }) => `Vul bij Instellingen de Immich API-sleutel van ${name} in.`,
  'name-required': () => 'Vul een naam in.',
  'username-in-use': ({ username }) => `De Synology-gebruiker "${username}" is al aan iemand anders gekoppeld.`,
  'person-not-found': () => 'Deze persoon bestaat niet meer.',
  'same-immich-account': ({ first, second }) =>
    `${first} en ${second} gebruiken een API-sleutel van hetzelfde Immich-account. Maak voor ieder een eigen sleutel.`,
  'invalid-link': ({ name, target }) =>
    `${name} kan niet aan ${target} worden gekoppeld. Koppel altijd aan iemand met een eigen Immich-account.`,
  'synology-password': () => 'Synology weigert de gebruikersnaam of het wachtwoord.',
  'synology-disabled': () => 'Dit Synology-account is uitgeschakeld.',
  'synology-permission': () => 'Dit Synology-account heeft geen toegang tot Synology Photos.',
  'synology-blocked': () => 'Synology blokkeert deze computer. Haal hem in DSM van de blokkeerlijst bij Beveiliging.',
  'synology-session': () => 'De Synology-sessie is verlopen. Probeer het opnieuw.',
  'synology-api': ({ api, code }) => `Synology gaf fout ${code} bij ${api}.`,
  'otp-required': () => 'Synology vraagt een verificatiecode.',
  'otp-invalid': () => 'De verificatiecode klopt niet. Probeer het opnieuw met een nieuwe code.',
  connection: ({ host, reason }) => `Geen verbinding met ${host} (${reason}). Controleer het adres en of de server aanstaat.`,
  certificate: ({ host }) =>
    `Het certificaat van ${host} wordt niet vertrouwd. Is dit je eigen server, zet dan bij Instellingen het eigen certificaat aan.`,
  'unexpected-response': ({ host }) => `${host} gaf een onverwacht antwoord. Controleer het adres en de poort.`,
  http: ({ host, status, message }) => status === 401
    ? `${host} weigert de API-sleutel. Maak in Immich een nieuwe.`
    : `${host} gaf fout ${status}${message ? `: ${message}` : ''}.`,
  busy: () => 'Er loopt al een overzetting. Wacht tot die klaar is of stop hem.',
  unexpected: ({ message }) => `Er ging iets mis: ${message}`,
};

export const errorText = ({ code, details }) => (MESSAGES[code] ?? MESSAGES.unexpected)(details ?? { message: code });
