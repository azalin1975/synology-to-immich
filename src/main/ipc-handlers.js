import { ipcMain } from 'electron';

const unexpected = (message) => ({ error: { code: 'unexpected', details: { message } } });

/**
 * Makes the handlers available to the page of the app, and to no other page.
 * The interface receives { data } or { error }, because Electron drops custom error fields.
 */
export function registerHandlers(handlers, pageUrl) {
  for (const [name, handler] of Object.entries(handlers)) {
    ipcMain.handle(name, async (event, ...args) => {
      if (event.senderFrame?.url !== pageUrl) {
        return unexpected('Unknown sender');
      }
      try {
        return { data: await handler(...args) };
      } catch (error) {
        if (error.name === 'AppError') {
          return { error: { code: error.code, details: error.details } };
        }
        console.error(`${name} failed:`, error);
        return unexpected(error.message);
      }
    });
  }
}
