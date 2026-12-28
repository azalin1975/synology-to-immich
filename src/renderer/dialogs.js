import { h } from './dom.js';

let nextId = 0;

/** Shows a dialog and resolves with the result of onSubmit, or null when it is cancelled. */
export function openDialog({ title, content = [], submit, cancel = 'Annuleren', extra = null, onSubmit = () => true }) {
  return new Promise((resolve) => {
    const id = `dialog-${nextId++}`;
    const error = h('p', { class: 'error', role: 'alert', hidden: true });
    const submitButton = h('button', { class: 'primary' }, submit);
    const form = h('form', {
      onsubmit: async (event) => {
        event.preventDefault();
        submitButton.disabled = true;
        error.hidden = true;
        try {
          const result = await onSubmit(Object.fromEntries(new FormData(form)));
          finish(result);
        } catch (failure) {
          error.textContent = failure.message;
          error.hidden = false;
        } finally {
          submitButton.disabled = false;
        }
      },
    },
    h('h2', { id }, title),
    ...content,
    error,
    h('div', { class: 'dialog-buttons' },
      extra?.((result) => finish(result)),
      h('button', { type: 'button', class: 'quiet', onclick: () => finish(null) }, cancel),
      submitButton));

    const dialog = h('dialog', { 'aria-labelledby': id }, form);
    dialog.addEventListener('cancel', () => finish(null));
    function finish(result) {
      dialog.remove();
      resolve(result);
    }
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function field(label, attributes, hint) {
  return h('label', { class: 'field' }, h('span', {}, label), h('input', attributes), hint && h('small', {}, hint));
}

export function checkbox(label, name, checked) {
  return h('label', { class: 'checkbox' }, h('input', { type: 'checkbox', name, checked: Boolean(checked) }), label);
}
