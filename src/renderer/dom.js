/**
 * Creates an element. Text is always added as text, never as HTML.
 * h('button', { class: 'primary', onclick: save }, 'Opslaan')
 */
export function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name.startsWith('on')) {
      element.addEventListener(name.slice(2), value);
    } else if (name === 'style') {
      // Set through the DOM, because the security policy blocks style attributes
      Object.entries(value).forEach(([property, text]) => element.style.setProperty(property, text));
    } else if (typeof value === 'boolean') {
      element.toggleAttribute(name, value);
    } else if (value != null) {
      element.setAttribute(name, value);
    }
  }
  element.append(...children.flat().filter((child) => child != null && child !== false));
  return element;
}

export const plural = (count, one, many) => `${count.toLocaleString('nl-NL')} ${count === 1 ? one : many}`;
export const photos = (count) => plural(count, 'foto', "foto's");
export const albums = (count) => plural(count, 'album', 'albums');
