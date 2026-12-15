import type { Plugin } from 'vite';

export function porosShell(): Plugin {
  return {
    name: 'poros-static-shell',
    apply: 'build',
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const files = [
          '/',
          '/manifest.webmanifest',
          '/favicon.svg',
          '/poros-mark-dark.svg',
          '/poros-mark-light.svg',
          '/poros-mark.png',
          '/poros-192.png',
          '/poros-512.png',
          '/poros-maskable-512.png',
          ...Object.keys(bundle).filter((name) => name.startsWith('assets/')).map((name) => `/${name}`),
        ].sort();
        const index = bundle['index.html'];
        const signature = new TextEncoder().encode(JSON.stringify([
          makeWorker(files, ''),
          index?.type === 'asset' ? index.source : '',
        ]));
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', signature));
        const version = Array.from(digest.slice(0, 12), (byte) => byte.toString(16).padStart(2, '0')).join('');

        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: makeWorker(files, version),
        });
      },
    },
  };
}

function makeWorker(files: string[], version: string) {
  return `
const CACHE = 'poros-static-${version}';
const SHELL = new Set(${JSON.stringify(files)});

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(
    [...SHELL].map((path) => new Request(path, { cache: 'reload', credentials: 'omit' })),
  )));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('poros-static-') && key !== CACHE)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search) return;
  if (request.mode === 'navigate') {
    if (url.pathname !== '/' && url.pathname !== '/index.html') return;
    event.respondWith(caches.open(CACHE).then(async (cache) => (
      await cache.match('/', { ignoreVary: true }) || await fetch(request)
    )));
    return;
  }
  if (!SHELL.has(url.pathname) || url.pathname === '/') return;
  // Precache omits credentials and request headers. These allowlisted public
  // files are identical for navigation, module and stylesheet requests.
  event.respondWith(caches.open(CACHE).then(async (cache) => (
    await cache.match(url.pathname, { ignoreVary: true }) || await fetch(request)
  )));
});
`;
}
