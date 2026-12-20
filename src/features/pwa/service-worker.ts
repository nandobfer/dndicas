import { BASE_PATH, withBasePath } from '@/lib/base-path'
import { READY } from './constants'
import { offlinePage } from './offline-page'
import { tablePage } from './table-offline-page'
import { buildId, digest } from './version'

// Texto literal: a minificação do servidor não pode introduzir referências ao bundle do Next.
const source = String.raw`
const cacheName = config.prefix + config.version;
const offline = config.root + 'offline.html?v=' + config.version;
const html = body => new Response(body, {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'}});

async function prepare() {
    const response = await fetch(offline, {credentials:'omit', cache:'reload', redirect:'error'});
    if (response.status !== 200 || response.redirected || !response.headers.get('content-type')?.startsWith('text/html')) throw Error('Página offline inválida');
    const bytes = await response.arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, n => n.toString(16).padStart(2,'0')).join('') !== config.hash) throw Error('Página offline divergente');
    const cache = await caches.open(cacheName);
    await cache.put(offline, html(bytes));
}

// O escopo em desativação leva o aviso embutido; nunca disputa o cache da raiz.
self.addEventListener('install', event => event.waitUntil((async () => {
    if (!config.legacy) await prepare();
    await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
    if (!config.legacy) {
        for (const key of await caches.keys()) {
            if (key.startsWith(config.prefix) && key !== cacheName) await caches.delete(key);
        }
    }
    await self.clients.claim();
})()));
// Somente o worker pode repetir o GET mantendo mode=navigate e destination=document.
// Cada aviso só pode testar sua própria requisição. Nunca guardar a resposta.
const pending = new Map();
function rememberNavigation(id, request, table) {
    if (!id) return;
    const entry = {request, table, expires:0};
    pending.set(id, entry);
    renew(id, entry);
}
function renew(id, entry) {
    clearTimeout(entry.expires);
    entry.expires = setTimeout(() => pending.delete(id), 90000);
}
async function probeDocument(id) {
    const entry = pending.get(id);
    if (!entry) return 'missing';
    renew(id, entry);
    try {
        const response = await fetch(entry.request.clone());
        response.body?.cancel().catch(() => {});
        return entry.table && response.status >= 500 ? 'waiting' : 'ready';
    } catch { return 'waiting'; }
}
self.addEventListener('message', event => {
    if (event.data === 'dndicas:probe-document' && event.ports[0]) {
        event.waitUntil(probeDocument(event.source?.id).then(result => event.ports[0].postMessage(result)));
        return;
    }
    if (config.legacy || event.data !== config.ready) return;
    event.waitUntil((async () => {
        // O sistema pode descartar o cache sem remover o registro.
        const cache = await caches.open(cacheName);
        if (!await cache.match(offline)) await prepare();
        event.ports[0]?.postMessage(config.ready);
    })());
});

async function navigate(request, table, id) {
    try {
        const response = await fetch(request);
        if (!table || response.status < 500) return response;
        rememberNavigation(id, request, table);
        return html(config.table);
    } catch {
        rememberNavigation(id, request, table);
        if (table) return html(config.table);
        if (config.legacy) return html(config.page);
        try {
            const cache = await caches.open(cacheName);
            return (await cache.match(offline)) || html(config.page);
        } catch {
            return html(config.page);
        }
    }
}
self.addEventListener('fetch', event => {
    const r = event.request;
    if (r.method !== 'GET' || r.mode !== 'navigate' || r.destination !== 'document') return;
    const url = new URL(r.url);
    if (url.origin !== self.location.origin || !url.pathname.startsWith(config.root)) return;
    const path = url.pathname.slice(config.root.length);
    if (/^(api|_next|owlbear|trpc|conectar|pwa)(\/|$)/i.test(path) || /\.[a-z0-9]+$/i.test(path)) return;
    if (r.headers.has('RSC') || url.searchParams.has('_rsc') || url.searchParams.has('owlbearCatalogEmbed')) return;
    const table = /^campanhas\/[a-f\d]{24}\/?$/i.test(path) && url.searchParams.get('mesa') === '1';
    event.respondWith(navigate(r, table, event.resultingClientId));
});
self.addEventListener('push', event => {
    if (!event.data) return;
    const data = event.data.json();
    const badge = config.root + 'dndicas.webp';
    event.waitUntil(self.registration.showNotification(data.title, {
        body:data.body, icon:data.icon || badge, badge, vibrate:[100,50,100],
        data:{dateOfArrival:Date.now(), primaryKey:'2'}
    }));
});
self.addEventListener('notificationclick', event => {
    event.notification.close();
    event.waitUntil(self.clients.openWindow(new URL(config.root, self.location.origin).href));
});`

export async function workerResponse(legacy = false, basePath = BASE_PATH) {
    const [id, page] = await Promise.all([buildId(), offlinePage()])
    const root = withBasePath('/', basePath)
    const hash = digest(page)
    const version = digest(JSON.stringify([id, root, source, READY, tablePage, hash])).slice(0, 20)
    const config = { version, root, hash, prefix: `dndicas-offline:${encodeURIComponent(root)}:`,
        table: tablePage, ready: READY, legacy, page }
    return new Response(`"use strict";const config=${JSON.stringify(config)};\n${source}`, { headers: {
        'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache, no-store, must-revalidate',
    } })
}
