const SERVERS = { synology: 'Synology', immich: 'Immich' };

const INSTALL_YOURSELF = 'Je kunt hem zelf downloaden via Over dit programma, bij Versies en wijzigingen.';

const MESSAGES = {
  'no-server': ({ server }) => `Vul bij Instellingen eerst het adres van ${SERVERS[server]} in.`,
  'invalid-url': ({ url }) => `"${url}" is geen geldig adres. Begin met http:// of https://.`,
  'no-synology-login': ({ name }) => `Vul bij Instellingen de Synology-gebruikersnaam en het wachtwoord van ${name} in.`,
  'no-api-key': ({ name }) => `Vul bij Instellingen de Immich API-sleutel van ${name} in.`,
  'name-required': () => 'Vul een naam in.',
  'username-in-use': ({ username }) => `De Synology-gebruiker "${username}" is al aan iemand anders gekoppeld.`,
  'person-not-found': () => 'Deze persoon bestaat niet meer.',
  'settings-file-invalid': () => 'Dit is geen bestand met geëxporteerde instellingen van deze app, of het is beschadigd.',
  'settings-file-newer': () => 'Dit bestand is gemaakt met een nieuwere versie van de app. Werk eerst deze app bij.',
  'settings-file-password': () => 'Het wachtwoord klopt niet, of het bestand is beschadigd.',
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
  'folder-not-home': ({ folder }) =>
    `"${folder}" kan niet. Kies een map die begint met /home/, zodat zeker is van wie de foto's zijn.`,
  'folder-not-shared': ({ folder }) =>
    `"${folder}" kan niet. Kies /photo of een map daarin, zoals /photo/Kerst 2012.`,
  'no-shared-space-person': () =>
    'Kies bij Instellingen, onder Gedeelde ruimte, eerst bij wie de foto\'s uit de gedeelde ruimte in Immich staan.',
  'folder-not-found': ({ folder }) =>
    folder.startsWith('/photo')
    ? `De map ${folder} bestaat niet, of deze gebruiker mag hem in File Station niet zien. Let op hoofdletters.`
    : `De map ${folder} bestaat niet. Zoek in File Station onder "home" waar Moments staat, bijvoorbeeld /home/Drive/Moments. Let op hoofdletters.`,
  'folder-no-access': ({ folder }) =>
    `Synology geeft geen toegang tot de map ${folder}. Controleer in DSM of deze gebruiker File Station mag gebruiken.`,
  'otp-required': () => 'Synology vraagt een verificatiecode.',
  'otp-invalid': () => 'De verificatiecode klopt niet. Probeer het opnieuw met een nieuwe code.',
  connection: ({ host, reason }) => `Geen verbinding met ${host} (${reason}). Controleer het adres en of de server aanstaat.`,
  certificate: ({ host }) =>
    `Het certificaat van ${host} wordt niet vertrouwd. Is dit je eigen server, zet dan bij Instellingen het eigen certificaat aan.`,
  'unexpected-response': ({ host }) => `${host} gaf een onverwacht antwoord. Controleer het adres en de poort.`,
  http: ({ host, status, message }) => status === 401
    ? `${host} weigert de API-sleutel. Maak in Immich een nieuwe.`
    : `${host} gaf fout ${status}${message ? `: ${message}` : ''}.`,
  'trash-disabled': () =>
    'De prullenbak van Immich staat uit, dus de bestanden zouden meteen definitief worden verwijderd. Er is niets opgeruimd. Zet de prullenbak in Immich aan bij Beheer, Instellingen.',
  'no-delete-permission': () =>
    'De API-sleutel mag niets verwijderen. Maak in Immich een sleutel met ook het recht asset.delete en vul die in bij Instellingen.',
  busy: () => 'Er loopt al een overzetting. Wacht tot die klaar is of stop hem.',
  'update-busy': () => 'De update wordt al gedownload.',
  'update-connection': ({ host, reason }) => `Geen verbinding met ${host} (${reason}). Controleer je internetverbinding.`,
  'update-http': ({ status }) => `GitHub gaf fout ${status} bij het zoeken of downloaden van de update. Probeer het later opnieuw.`,
  'update-no-package': () => `Bij deze versie staat geen pakket dat de app kan installeren. ${INSTALL_YOURSELF}`,
  'update-damaged': () => 'De download is beschadigd en niet geïnstalleerd. Probeer het opnieuw.',
  'update-disk-full': () => 'Er is te weinig schijfruimte om de update te downloaden.',
  'update-reopen': () => 'De app kan nu geen updates installeren. Sluit hem af, open hem opnieuw en klik weer op Downloaden.',
  'update-dismissed': () => 'De update is niet geïnstalleerd, omdat het wachtwoordvenster is gesloten.',
  'update-install': ({ message }) => `De update kon niet worden geïnstalleerd (${message}). ${INSTALL_YOURSELF}`,
  unexpected: ({ message }) => `Er ging iets mis: ${message}`,
};

export const errorText = ({ code, details }) => (MESSAGES[code] ?? MESSAGES.unexpected)(details ?? { message: code });
