import { call } from './backend.js';
import { h } from './dom.js';

const megabytes = (bytes) => Math.round(bytes / 1_000_000);

/**
 * Downloads and installs an update. The dialog blocks the rest of the app,
 * so no photos are being copied when the app restarts.
 */
export async function openUpdateDialog(version) {
  const status = h('p', { role: 'status' }, 'Downloaden');
  const bar = h('progress', { 'aria-label': 'Voortgang van de update' });
  const button = h('button', { onclick: () => call('cancelUpdate') }, 'Annuleren');
  const dialog = h('dialog', { 'aria-labelledby': 'update-title' },
    h('div', { class: 'update-dialog' },
      h('h2', { id: 'update-title' }, `Versie ${version} installeren`),
      status,
      bar,
      h('div', { class: 'dialog-buttons' }, button)));
  // Escape would close the dialog while the update continues
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  document.body.append(dialog);
  dialog.showModal();

  const stopListening = window.api.onUpdateProgress(({ step, done, total }) => {
    if (step === 'download') {
      status.textContent = `Downloaden: ${megabytes(done)} van ${megabytes(total)} MB`;
      bar.value = done / total;
    } else {
      status.textContent = 'Installeren. Ubuntu vraagt om je wachtwoord. Daarna start de app opnieuw.';
      bar.removeAttribute('value');
      button.hidden = true;
    }
  });
  try {
    await call('installUpdate');
    status.textContent = 'De app start opnieuw.';
  } catch (error) {
    if (error.code === 'cancelled') {
      dialog.remove();
      return;
    }
    showFailure({ dialog, status, bar, button }, error);
  } finally {
    stopListening();
  }
}

function showFailure({ dialog, status, bar, button }, error) {
  bar.hidden = true;
  status.className = 'error';
  status.textContent = error.message;
  button.replaceWith(h('button', { class: 'primary', onclick: () => dialog.remove() }, 'Sluiten'));
}
