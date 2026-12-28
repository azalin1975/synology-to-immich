import { field, openDialog } from './dialogs.js';
import { h } from './dom.js';
import { errorText } from './messages.js';

/** Error with a readable text. */
export class BackendError extends Error {
  constructor(error) {
    super(errorText(error));
    this.code = error.code;
  }
}

export async function call(method, ...args) {
  const { data, error } = await window.api[method](...args);
  if (error) {
    throw new BackendError(error);
  }
  return data;
}

/** Runs request(otp), and asks for a verification code when Synology wants one. Returns null when cancelled. */
export async function withOtp(personName, request) {
  let hint = null;
  let otp;
  for (;;) {
    try {
      return await request(otp);
    } catch (error) {
      if (!['otp-required', 'otp-invalid'].includes(error.code)) {
        throw error;
      }
      hint = error.code === 'otp-invalid' ? error.message : null;
    }
    otp = await openDialog({
      title: `Verificatiecode van ${personName}`,
      content: [
        h('p', {}, 'Synology vraagt de code van 6 cijfers uit de authenticator-app. Daarna wordt deze computer onthouden.'),
        hint && h('p', { class: 'error' }, hint),
        field('Code', { name: 'otp', inputmode: 'numeric', autocomplete: 'off', pattern: '[0-9 ]{6,7}', required: true, autofocus: true }),
      ].filter(Boolean),
      submit: 'Doorgaan',
      onSubmit: ({ otp: code }) => code.replaceAll(' ', ''),
    });
    if (otp === null) {
      return null;
    }
  }
}
