import { call } from './backend.js';
import { h } from './dom.js';

const link = (name, text) => h('button', { class: 'quiet', onclick: () => call('openLink', name) }, text);

export class AboutView {
  #about;
  #checkForUpdate;

  /** @param checkForUpdate returns the newer version, or null when this is the latest one */
  constructor(about, checkForUpdate) {
    this.#about = about;
    this.#checkForUpdate = checkForUpdate;
  }

  render() {
    const { version, electron, dataFolder } = this.#about;
    return [
      h('header', { class: 'page-header' }, h('h1', {}, 'Over dit programma')),
      h('div', { class: 'about' },
        h('div', { class: 'about-title' },
          h('img', { src: 'icon.svg', alt: '', width: 72, height: 72 }),
          h('div', {}, h('h2', {}, 'Synology to Immich'), h('p', {}, `Versie ${version}`))),
        this.#updateCheck(),
        h('p', {}, 'Zet albums uit Synology Photos over naar Immich, met de personen met wie ze gedeeld zijn en de foto\'s die anderen hebben toegevoegd. Ook alle foto\'s uit iemands persoonlijke ruimte kunnen naar Immich. Een controle laat per persoon zien wat nog niet is overgezet, en waarom.'),
        h('p', {}, 'Het programma koppelt foto\'s die al in Immich staan. Foto\'s die daar ontbreken, kopieert het alleen als je daarvoor kiest. Het wijzigt of verwijdert geen foto\'s en leest alleen uit Synology.'),
        h('dl', {},
          h('dt', {}, 'Gemaakt door'), h('dd', {}, 'Alex van Niel'),
          h('dt', {}, 'Instellingen staan in'), h('dd', { class: 'path' }, dataFolder),
          h('dt', {}, 'Broncode'), h('dd', {}, link('source', 'github.com/azalin1975/synology-to-immich')),
          h('dt', {}, 'Licentie'), h('dd', {}, link('license', 'GNU GPL versie 3'))),
        h('p', {}, 'Dit is vrije software: je mag het programma gebruiken, aanpassen en verspreiden volgens de voorwaarden van de licentie. Er is geen garantie.'),
        h('div', { class: 'about-links' }, link('releases', 'Versies en wijzigingen')),
        ...this.#credits(electron),
        h('p', { class: 'explanation' }, 'Dit programma hoort niet bij Synology of Immich.')),
    ];
  }

  /** The sources and licenses are explained in THIRD-PARTY-NOTICES.md. Keep both the same. */
  #credits(electron) {
    return [
      h('h2', {}, 'Bronnen en credits'),
      h('p', {}, 'Bij het maken van dit programma zijn deze bronnen geraadpleegd:'),
      h('dl', {},
        h('dt', {}, link('synmich', 'synmich')),
        h('dd', {}, 'Van Jeffrey Schnyder, MIT-licentie. De manier van aanmelden bij Synology en van albums en originele foto\'s ophalen is hierop gebaseerd.'),
        h('dt', {}, link('immich', 'Immich')),
        h('dd', {}, 'Van de makers van Immich, AGPL versie 3. De API-beschrijving en de broncode zijn gebruikt om te zien hoe Immich werkt.'),
        h('dt', {}, link('fileStationGuide', 'File Station API Guide')),
        h('dd', {}, 'Van Synology. Gebruikt voor het lezen van de map Moments en de gedeelde map.'),
        h('dt', {}, link('synologyApi', 'synology-api')),
        h('dd', {}, 'Van Renato Visaggio, MIT-licentie. Gebruikt om te zien hoe Synology Photos de naam van een map geeft.')),
      h('p', {}, 'Deze onderdelen worden meegeleverd:'),
      h('dl', {},
        h('dt', {}, link('electron', `Electron ${electron}`)),
        h('dd', {}, 'Van de makers van Electron en GitHub, MIT-licentie. Bevat ook Chromium en Node.js, met eigen licenties.'),
        h('dt', {}, link('instrumentSans', 'Instrument Sans')),
        h('dd', {}, 'Lettertype van The Instrument Sans Project Authors, SIL Open Font License 1.1.')),
      h('div', { class: 'about-links' }, link('notices', 'Volledige vermelding en licenties')),
    ];
  }

  #updateCheck() {
    const result = h('span', { role: 'status' });
    const button = h('button', {
      onclick: async () => {
        button.disabled = true;
        result.className = '';
        result.textContent = 'Bezig met zoeken';
        try {
          const version = await this.#checkForUpdate();
          result.textContent = version
            ? `Versie ${version} is beschikbaar. Klik links op Downloaden.`
            : 'Je hebt de nieuwste versie.';
        } catch (error) {
          result.className = 'error';
          result.textContent = error.message;
        } finally {
          button.disabled = false;
        }
      },
    }, 'Zoeken naar updates');
    return h('div', { class: 'update-check' }, button, result);
  }
}
