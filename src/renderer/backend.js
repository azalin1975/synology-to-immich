import { BackendError } from './backend-error.js';

/** Runs a method of the main process, and throws a BackendError when it fails. */
export async function call(method, ...args) {
  const { data, error } = await window.api[method](...args);
  if (error) {
    throw new BackendError(error);
  }
  return data;
}
