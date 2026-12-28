import { call } from './backend.js';
import { h } from './dom.js';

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
    const link = (name, text) => h('button', { class: 'quiet', onclick: () => call('openLink', name) }, text);
    return [
      h('header', { class: 'page-header' }, h('h1', {}, 'Over dit programma')),
      h('div', { class: 'about' },
        h('div', { class: 'about-title' },
          h('img', { src: 'icon.svg', alt: '', width: 72, height: 72 }),
          h('div', {}, h('h2', {}, 'Synology to Immich'), h('p', {}, `Versie ${version}`))),
        this.#updateCheck(),
        h('p', {}, 'Zet albums uit Synology Photos over naar Immich, met de personen met wie ze gedeeld zijn en de foto\'s die anderen hebben toegevoegd. Ook alle foto\'s uit iemands persoonlijke ruimte kunnen naar Immich.'),
        h('p', {}, 'Het programma koppelt foto\'s die al in Immich staan. Foto\'s die daar ontbreken, kopieert het alleen als je daarvoor kiest. Het wijzigt of verwijdert geen foto\'s en leest alleen uit Synology.'),
        h('dl', {},
          h('dt', {}, 'Gemaakt door'), h('dd', {}, 'Alex van Niel'),
          h('dt', {}, 'Instellingen staan in'), h('dd', { class: 'path' }, dataFolder),
          h('dt', {}, 'Gebouwd met'), h('dd', {}, `Electron ${electron}`),
          h('dt', {}, 'Broncode'), h('dd', {}, link('source', 'github.com/azalin1975/synology-to-immich')),
          h('dt', {}, 'Licentie'), h('dd', {}, link('license', 'GNU GPL versie 3'))),
        h('p', {}, 'Dit is vrije software: je mag het programma gebruiken, aanpassen en verspreiden volgens de voorwaarden van de licentie. Er is geen garantie.'),
        h('div', { class: 'about-links' }, link('releases', 'Versies en wijzigingen')),
        h('p', { class: 'explanation' }, 'Dit programma hoort niet bij Synology of Immich.')),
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
