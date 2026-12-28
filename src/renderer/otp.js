import { field, openDialog } from './dialogs.js';
import { h } from './dom.js';

/** Runs request(otp), and asks for a verification code when Synology wants one. Returns null when cancelled. */
export async function withOtp(personName, request) {
  let otp;
  for (;;) {
    let hint = null;
    try {
      return await request(otp);
    } catch (error) {
      if (!['otp-required', 'otp-invalid'].includes(error.code)) {
        throw error;
      }
      hint = error.code === 'otp-invalid' ? error.message : null;
    }
    otp = await askOtp(personName, hint);
    if (otp === null) {
      return null;
    }
  }
}

function askOtp(personName, hint) {
  return openDialog({
    title: `Verificatiecode van ${personName}`,
    content: [
      h('p', {}, 'Synology vraagt de code van 6 cijfers uit de authenticator-app. Daarna wordt deze computer onthouden.'),
      hint && h('p', { class: 'error' }, hint),
      field('Code', { name: 'otp', inputmode: 'numeric', autocomplete: 'off', pattern: '[0-9 ]{6,7}', required: true, autofocus: true }),
    ].filter(Boolean),
    submit: 'Doorgaan',
    onSubmit: ({ otp }) => otp.replaceAll(' ', ''),
  });
}
