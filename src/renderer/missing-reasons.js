const REASONS = {
  'owner-unknown': () => 'Niet zeker van wie deze foto is. Vul bij Instellingen de Synology-gebruikersnaam en het wachtwoord van de maker in en kies Controleren. Kies voor de gedeelde ruimte daar een persoon.',
  'not-downloadable': () => 'Synology geeft het originele bestand niet.',
  'size-differs': () => 'Het bestand uit Synology heeft een andere grootte dan verwacht en is daarom niet gekopieerd.',
  trashed: () => 'Staat in de prullenbak van Immich. Zet de foto daar eerst terug.',
  'other-owner': () => 'Volgens Synology is deze foto van iemand anders.',
  refused: ({ message }) => `Immich weigerde dit bestand${message ? `: ${message}` : ''}.`,
};

/** Why a missing photo was not, or cannot be, copied from Synology. */
export const missingReasonText = (reason) => REASONS[reason.code](reason);
