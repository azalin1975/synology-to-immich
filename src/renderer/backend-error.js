import { errorText } from './messages.js';

/** Error with a readable text. */
export class BackendError extends Error {
  constructor(error) {
    super(errorText(error));
    this.code = error.code;
  }
}
