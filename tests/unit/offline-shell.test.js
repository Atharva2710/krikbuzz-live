import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';

const shell = release => `<script type="module" src="/assets/${release}.js"></script>`;
const page = body => new Response(body, { headers: { 'content-type': 'text/html' } });

test('promotes an updated shell only after its assets exist and ignores successful non-app HTML', async () => {
  const handlers = new Map();
  const stored = new Map();
  let current = shell('old');
  let unavailable = null;
  const cache = {
    async match(path) { return stored.get(path)?.clone(); },
    async put(path, response) { stored.set(path, response.clone()); },
    async addAll(paths) {
      if (paths.includes(unavailable)) throw new Error('Missing build asset');
      for (const path of paths) stored.set(path, new Response('asset'));
    },
  };
  const self = {
    location: { origin: 'https://fixture.test' },
    addEventListener(name, handler) { handlers.set(name, handler); },
    skipWaiting: async () => {},
  };
  const source = await readFile(new URL('../../apps/web/public/sw.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    self, URL, Response,
    fetch: async () => page(current),
    caches: { open: async () => cache },
  });
  let background;
  let foreground;
  const event = {
    request: { method: 'GET', mode: 'navigate', url: 'https://fixture.test/', headers: new Headers() },
    waitUntil(promise) { background = promise; },
    respondWith(promise) { foreground = promise; },
  };
  handlers.get('install')(event);
  await background;
  expect(await (await cache.match('/')).text()).toBe(shell('old'));

  current = shell('new');
  unavailable = '/assets/new.js';
  handlers.get('fetch')(event);
  expect(await (await foreground).text()).toBe(current);
  await background;
  expect(await (await cache.match('/')).text()).toBe(shell('old'));

  unavailable = null;
  handlers.get('fetch')(event);
  await background;
  expect(await (await cache.match('/')).text()).toBe(shell('new'));

  current = '<html><h1>Maintenance</h1></html>';
  handlers.get('fetch')(event);
  await background;
  expect(await (await cache.match('/')).text()).toBe(shell('new'));
});
