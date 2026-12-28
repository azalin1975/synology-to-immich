import { h } from './dom.js';
import { fileText, progressFraction, progressText } from './progress-texts.js';

/**
 * Shows how far a task is. Add the element to the page once: it is updated in place,
 * because a button that is replaced all the time cannot be clicked reliably.
 */
export class ProgressPanel {
  element;
  #title = h('strong', { role: 'status' });
  #overall = h('progress', { 'aria-label': 'Voortgang van alles', hidden: true });
  #text = h('span', { class: 'progress-text' });
  #percentage = h('span', { class: 'progress-percentage' });
  #bar = h('progress', { 'aria-label': 'Voortgang van deze stap' });
  #file = h('small', { class: 'progress-file' });
  #stopButton;

  /** @param onStop called once when the user wants to stop. Leave it out when that is impossible. */
  constructor({ title, text = '', onStop = null }) {
    this.#title.textContent = title;
    this.#text.textContent = text;
    this.#stopButton = onStop && h('button', {
      onclick: () => {
        this.#stopButton.disabled = true;
        this.#stopButton.textContent = 'Wordt gestopt';
        onStop();
      },
    }, 'Stoppen');
    this.element = h('div', { class: 'progress-panel' },
      h('div', { class: 'progress' },
        this.#title,
        this.#overall,
        h('div', { class: 'progress-line' }, this.#text, this.#percentage),
        this.#bar,
        this.#file),
      this.#stopButton);
  }

  /** Shows the part of the task that is done, such as albums. One part needs no bar of its own. */
  showOverall(title, done, total) {
    this.#title.textContent = title;
    this.#overall.hidden = total <= 1;
    this.#overall.max = total;
    this.#overall.value = done;
  }

  /** @param event progress event as described in Migration */
  showStep(event) {
    const fraction = progressFraction(event);
    this.#text.textContent = progressText(event);
    this.#file.textContent = fileText(event);
    this.#percentage.textContent = fraction === null ? '' : `${Math.floor(fraction * 100)}%`;
    if (fraction === null) {
      this.#bar.removeAttribute('value'); // moves to show that something happens
    } else {
      this.#bar.value = fraction;
    }
  }
}
