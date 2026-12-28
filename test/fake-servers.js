import http from 'node:http';
import { FakeImmich } from './fake-immich.js';
import { FakeSynology } from './fake-synology.js';

/** The answer to a request, as [status, JSON or Buffer]. */
async function answerTo(request, { synology, immich }) {
  const url = new URL(request.url, 'http://localhost');
  const content = Buffer.concat(await request.toArray());
  if (!url.pathname.startsWith('/api')) {
    const form = Object.fromEntries(new URLSearchParams(content.toString()));
    return [200, synology.handle(url.pathname, Object.fromEntries(url.searchParams), form)];
  }
  const type = request.headers['content-type'] ?? '';
  const body = type.startsWith('multipart/')
    ? await new Response(content, { headers: { 'Content-Type': type } }).formData()
    : content.length > 0 && JSON.parse(content.toString());
  return immich.handle(request.method, url.pathname.slice(4), request.headers['x-api-key'], body);
}

/** Starts one server that behaves like both Synology Photos and Immich. */
export async function startServers({ logins, albums, space, assets, immichUsers }) {
  const synology = new FakeSynology({ logins, albums, space });
  const immich = new FakeImmich({ users: immichUsers, assets });

  const server = http.createServer(async (request, response) => {
    let status;
    let answer;
    try {
      [status, answer] = await answerTo(request, { synology, immich });
    } catch (error) {
      if (request.complete) {
        throw error;
      }
      return; // the app stopped halfway, like after an incomplete download
    }
    const binary = Buffer.isBuffer(answer);
    response.writeHead(status, { 'Content-Type': binary ? 'image/jpeg' : 'application/json' });
    response.end(binary ? answer : answer && JSON.stringify(answer));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return { synology, immich, url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}
