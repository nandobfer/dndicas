import { withBasePath } from '@/lib/base-path'
import { isDesktop } from '@/features/desktop/runtime'
import { LEGACY, READY, WORKER } from './constants'

// O script de push anterior tinha o mesmo endereço. Só o novo confirma a migração.
function confirmsPwa(worker: ServiceWorker) {
    return new Promise<boolean>(resolve => {
        const { port1, port2 } = new MessageChannel()
        function finish(ok: boolean) {
            clearTimeout(timeout)
            port1.close()
            resolve(ok)
        }
        const timeout = setTimeout(() => finish(false), 3000)
        port1.onmessage = event => finish(event.data === READY)
        worker.postMessage(READY, [port2])
    })
}

export async function retireLegacy(container: ServiceWorkerContainer, registration: ServiceWorkerRegistration) {
    const absolute = (path: string) => new URL(withBasePath(path), location.origin).href
    const active = registration.active
    if (registration.scope !== absolute('/') || active?.state !== 'activated' || active.scriptURL !== absolute(WORKER)) return
    if (!await confirmsPwa(active) || registration.active !== active) return
    const old = await container.getRegistration(absolute('/campanhas/'))
    if (!old || old.scope !== absolute('/campanhas/') || old.active?.scriptURL !== absolute(LEGACY)) return
    if (registration.active === active &&
        [old.installing, old.waiting, old.active].every(worker => !worker || worker.scriptURL === absolute(LEGACY))) {
        await old.unregister()
    }
}

export function registerPwa() {
    if (process.env.NODE_ENV !== 'production' || !window.isSecureContext || window.top !== window ||
        !navigator.serviceWorker || location.pathname.startsWith(withBasePath('/owlbear/')) ||
        new URLSearchParams(location.search).has('owlbearCatalogEmbed')) return
    const container = navigator.serviceWorker
    if (isDesktop()) {
        // O aplicativo tem a própria tela de recuperação: com o aviso do worker, ele tomaria a queda por página carregada.
        void container.getRegistration(withBasePath('/')).then(value => value?.unregister()).catch(() => undefined)
        return
    }
    let disposed = false
    let registration: ServiceWorkerRegistration | undefined
    const migrate = () => {
        if (!disposed && registration) void retireLegacy(container, registration).catch(() => undefined)
    }
    const visible = () => {
        if (document.visibilityState === 'visible') void registration?.update().then(migrate).catch(() => undefined)
    }
    void container.register(withBasePath(WORKER), { scope: withBasePath('/'), updateViaCache: 'none' }).then(value => {
        if (disposed) return
        registration = value
        const pending = value.installing ?? value.waiting ?? value.active
        pending?.addEventListener('statechange', migrate)
        migrate()
    }).catch(() => undefined)
    document.addEventListener('visibilitychange', visible)
    container.addEventListener('controllerchange', migrate)
    return () => {
        disposed = true
        document.removeEventListener('visibilitychange', visible)
        container.removeEventListener('controllerchange', migrate)
        for (const worker of [registration?.active, registration?.installing, registration?.waiting]) worker?.removeEventListener('statechange', migrate)
    }
}
