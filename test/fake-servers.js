import http from 'node:http';
import { FakeImmich } from './fake-immich.js';
import { FakeSynology } from './fake-synology.js';

/** Starts one server that behaves like both Synology Photos and Immich. */
export async function startServers({ logins, albums, assets, immichUsers }) {
  const synology = new FakeSynology({ logins, albums });
  const immich = new FakeImmich({ users: immichUsers, assets });

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    const text = Buffer.concat(await request.toArray()).toString();
    const [status, answer] = url.pathname.startsWith('/api')
      ? immich.handle(request.method, url.pathname.slice(4), request.headers['x-api-key'], text && JSON.parse(text))
      : [200, synology.handle(url.pathname, Object.fromEntries(url.searchParams), Object.fromEntries(new URLSearchParams(text)))];
    const binary = Buffer.isBuffer(answer);
    response.writeHead(status, { 'Content-Type': binary ? 'image/jpeg' : 'application/json' });
    response.end(binary ? answer : answer && JSON.stringify(answer));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return { synology, immich, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
