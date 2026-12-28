import { AppError } from '../core/app-error.js';
import { HttpClient } from '../core/http-client.js';

/** @param server 'synology' or 'immich' */
export function createHttpClient(settings, server) {
  const { url, allowSelfSigned } = settings[server];
  if (!url) {
    throw new AppError('no-server', { server });
  }
  return new HttpClient({ allowSelfSigned });
}
