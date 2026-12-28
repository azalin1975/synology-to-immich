import { call } from './backend.js';
import { field } from './dialogs.js';
import { h } from './dom.js';

/** @param onSaved receives the new settings */
export function serversForm({ synology, immich }, onSaved) {
  const saved = h('span', { class: 'saved', role: 'status' });
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h('form', {
    class: 'servers',
    onsubmit: async (event) => {
      event.preventDefault();
      const { elements } = form;
      saved.textContent = error.textContent = '';
      try {
        onSaved(await call('saveServers', {
          synology: { url: elements.synologyUrl.value, allowSelfSigned: elements.synologySelfSigned.checked },
          immich: { url: elements.immichUrl.value, allowSelfSigned: elements.immichSelfSigned.checked },
        }));
        saved.textContent = 'Opgeslagen';
      } catch (failure) {
        error.textContent = failure.message;
      }
    },
    oninput: () => {
      saved.textContent = '';
    },
  },
  h('div', { class: 'server' },
    field('Adres van Synology', { name: 'synologyUrl', value: synology.url, placeholder: 'https://192.168.1.10:5001', spellcheck: 'false' }),
    checkbox('Eigen certificaat toestaan', 'synologySelfSigned', synology.allowSelfSigned)),
  h('div', { class: 'server' },
    field('Adres van Immich', { name: 'immichUrl', value: immich.url, placeholder: 'http://192.168.1.10:2283', spellcheck: 'false' }),
    checkbox('Eigen certificaat toestaan', 'immichSelfSigned', immich.allowSelfSigned)),
  h('div', { class: 'form-buttons' }, h('button', {}, 'Servers opslaan'), saved),
  error);
  return form;
}

function checkbox(label, name, checked) {
  return h('label', { class: 'checkbox' }, h('input', { type: 'checkbox', name, checked: Boolean(checked) }), label);
}
