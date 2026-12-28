const INTERVAL = 100; // milliseconds

/**
 * Passes on progress events, but not more often than the interface can show.
 * The core reports every chunk of a file, which would keep the window busy.
 * Other events, and the first event of a step, are always passed on immediately.
 */
export class ProgressThrottle {
  #send;
  #step = null; // of the last event that was sent, together with its album
  #waiting = null; // newest event that was not sent yet
  #timer = null;

  constructor(send) {
    this.#send = send;
  }

  report(event) {
    if (event.type !== 'progress') {
      this.#sendWaiting();
      this.#send(event);
      return;
    }
    const step = `${event.step}|${event.albumId}`;
    if (this.#timer && step === this.#step) {
      this.#waiting = event;
      return;
    }
    this.#step = step;
    this.#sendNow(event);
  }

  /** The last event has to arrive as well, because the next one may take minutes. */
  #sendWaiting() {
    const event = this.#waiting;
    this.#reset();
    if (event) {
      this.#sendNow(event);
    }
  }

  #sendNow(event) {
    this.#reset();
    this.#timer = setTimeout(() => this.#sendWaiting(), INTERVAL);
    this.#send(event);
  }

  #reset() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#waiting = null;
  }
}
