/** @vitest-environment happy-dom */
import { render, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ServiceWorkerRegistrar } from '@/features/pwa/components/ServiceWorkerRegistrar'
import { retireLegacy } from '@/features/pwa/registrations'

afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals()})

function setup() {
    const url = (path:string)=>new URL(path,location.origin).href
    const old = {scope:url('/campanhas/'),active:{scriptURL:url('/campanhas/mesa-offline.js')},unregister:vi.fn()}
    const active = Object.assign(new EventTarget(),{state:'activated',scriptURL:url('/sw.js'),
        postMessage:(data:string,ports:MessagePort[])=>ports[0].postMessage(data)})
    const root = {scope:url('/'),active,update:vi.fn().mockResolvedValue(undefined)}
    const container = Object.assign(new EventTarget(),{register:vi.fn().mockResolvedValue(root),getRegistration:vi.fn().mockResolvedValue(old)})
    vi.stubGlobal('isSecureContext',true)
    vi.stubGlobal('navigator',{serviceWorker:container})
    vi.stubEnv('NODE_ENV','production')
    return {container,root,old}
}

it('registra na raiz, migra só após confirmação e atualiza ao retornar',async()=>{
    const {container,root,old} = setup()
    const view = render(<ServiceWorkerRegistrar/>)
    await waitFor(()=>expect(old.unregister).toHaveBeenCalledOnce())
    expect(container.register).toHaveBeenCalledWith('/sw.js',{scope:'/',updateViaCache:'none'})
    container.getRegistration.mockResolvedValue(root)
    document.dispatchEvent(new Event('visibilitychange'))
    view.unmount()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(root.update).toHaveBeenCalledOnce()
})

it('preserva o legado antes da ativação e registros alheios',async()=>{
    const {container,root,old} = setup()
    const migrate = ()=>retireLegacy(container as unknown as ServiceWorkerContainer,root as unknown as ServiceWorkerRegistration)
    root.active.state='activating'
    await migrate()
    root.active.state='activated'
    old.active.scriptURL+='-outro'
    await migrate()
    expect(old.unregister).not.toHaveBeenCalled()
})

it('ignora desenvolvimento, contexto inseguro e falta de suporte',()=>{
    const {container} = setup()
    vi.stubEnv('NODE_ENV','development')
    render(<ServiceWorkerRegistrar/>)
    vi.stubEnv('NODE_ENV','production')
    vi.stubGlobal('isSecureContext',false)
    render(<ServiceWorkerRegistrar/>)
    vi.stubGlobal('isSecureContext',true)
    vi.stubGlobal('navigator',{})
    render(<ServiceWorkerRegistrar/>)
    expect(container.register).not.toHaveBeenCalled()
})
