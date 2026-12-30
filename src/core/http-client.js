import http from 'node:http';
import https from 'node:https';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppError } from './app-error.js';

const IDLE_TIMEOUT = 180_000; // large videos may take long, but must keep moving
const MAX_ATTEMPTS = 4;

const isTemporary = ({ code, details }) =>
  code === 'connection' || details?.status === 429 || details?.status >= 500;

/** HTTP client for one server, with retries for temporary errors. */
export class HttpClient {
  #agent;
  #retryDelay;

  constructor({ allowSelfSigned = false, retryDelay = 2000 } = {}) {
    this.#agent = {
      'http:': new http.Agent({ keepAlive: true, maxSockets: 6 }),
      'https:': new https.Agent({ keepAlive: true, maxSockets: 6, rejectUnauthorized: !allowSelfSigned }),
    };
    this.#retryDelay = retryDelay;
  }

  /**
   * Set retry to false for requests that must not be repeated, such as creating something.
   * @param body text, or for a large body a function that returns its chunks
   */
  async json(method, url, { headers = {}, body, signal, retry = true } = {}) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.#jsonOnce(method, url, { headers, body, signal });
      } catch (error) {
        if (!retry || !isTemporary(error) || attempt >= MAX_ATTEMPTS) {
          throw error;
        }
        await sleep(attempt * this.#retryDelay, undefined, { signal }).catch(() => {
          throw new AppError('cancelled');
        });
      }
    }
  }

  /** Returns the chunks of a file, or null when the answer is not a file. */
  async download(url, { signal } = {}) {
    const response = await this.#open('GET', url, { signal });
    // Synology reports errors as JSON with HTTP status 200
    if (response.statusCode !== 200 || /json|html|text/i.test(response.headers['content-type'] ?? '')) {
      response.resume();
      return null;
    }
    return this.#read(response, url, signal);
  }

  /**
   * Streams a file through SHA-1 without storing it. Returns null when the answer is not a file.
   * @param onRead receives the number of bytes read so far
   */
  async sha1(url, { signal, onRead = () => {} } = {}) {
    const file = await this.download(url, { signal });
    if (!file) {
      return null;
    }
    const hash = createHash('sha1');
    let size = 0;
    for await (const chunk of file) {
      hash.update(chunk);
      size += chunk.length;
      onRead(size);
    }
    return size > 0 ? hash.digest('hex') : null;
  }

  close() {
    Object.values(this.#agent).forEach((agent) => agent.destroy());
  }

  async #jsonOnce(method, url, options) {
    const response = await this.#open(method, url, options);
    const chunks = await Array.fromAsync(this.#read(response, url, options.signal));
    return this.#parse(Buffer.concat(chunks).toString('utf8'), response, new URL(url).host);
  }

  #parse(text, { statusCode: status, headers }, host) {
    let data = null;
    try {
      data = text === '' ? null : JSON.parse(text);
    } catch {
      if (status < 400) {
        throw new AppError('unexpected-response', { host, status });
      }
    }
    if (status >= 300) {
      const message = data?.message ?? headers.location ?? '';
      throw new AppError('http', { host, status, message: [message].flat().join(', ') });
    }
    return data;
  }

  #open(method, url, { headers = {}, body, signal }) {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    return new Promise((resolve, reject) => {
      const request = client.request(target, { method, headers, signal, agent: this.#agent[target.protocol] }, resolve);
      request.setTimeout(IDLE_TIMEOUT, () => request.destroy(new Error('timeout')));
      const fail = (error) => reject(this.#translate(error, target, signal));
      request.on('error', fail);
      if (typeof body === 'function') {
        pipeline(body(), request, (error) => error && fail(error));
      } else {
        if (body !== undefined) {
          // Node.js leaves this out for DELETE, and then the server cannot read the body
          request.setHeader('Content-Length', Buffer.byteLength(body));
        }
        request.end(body);
      }
    });
  }

  async *#read(response, url, signal) {
    try {
      yield* response;
    } catch (error) {
      throw this.#translate(error, new URL(url), signal);
    }
  }

  #translate(error, target, signal) {
    if (signal?.aborted) {
      return new AppError('cancelled');
    }
    if (error instanceof AppError) {
      return error; // from a body that could not be read
    }
    const certificateError = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(error.code ?? '');
    return new AppError(certificateError ? 'certificate' : 'connection', {
      host: target.host,
      reason: error.code ?? error.message,
    });
  }
}
