import { runInNewContext } from 'node:vm'
import { it, expect, vi } from 'vitest'
import { GET } from '@/app/sw.js/route'
import { GET as legacy } from '@/app/campanhas/mesa-offline.js/route'
import { GET as offline } from '@/app/offline.html/route'
import * as version from '@/features/pwa/version'
import { READY } from '@/features/pwa/constants'

async function runtime(route = GET) {
    const handlers: Record<string, (event: object) => void> = {}
    const fetch = vi.fn(), put = vi.fn(), match = vi.fn(), remove = vi.fn(), claim = vi.fn(), skipWaiting = vi.fn()
    const open = vi.fn(async () => ({put,match}))
    const caches = {open,delete:remove,keys:async()=>['dndicas-offline:%2F:old','dndicas-offline:%2Fapp%2F:other','foreign',open.mock.calls[0]?.at(0)]}
    const showNotification = vi.fn(), openWindow = vi.fn()
    const self = {location:new URL('https://app.test/sw.js'),skipWaiting,clients:{claim,openWindow},registration:{showNotification},
        addEventListener:(key:string, fn: (event:object)=>void)=>{handlers[key]=fn}}
    runInNewContext(await (await route()).text(), {self,fetch,caches,URL,Response,crypto,setTimeout,clearTimeout})
    function dispatch(key:string, params = {}) {
        const handle = vi.fn()
        handlers[key]({respondWith:handle,waitUntil:handle,...params})
        return handle.mock.calls[0]?.[0]
    }
    function navigate(path:string, overrides = {}) {
        return dispatch('fetch',{request:{url:new URL(path,self.location).href,method:'GET',mode:'navigate',destination:'document',headers:new Headers(),...overrides}})
    }
    return {navigate, dispatch, fetch, put, match, remove, claim, skipWaiting, showNotification, openWindow}
}

it.each([GET,legacy])('recalcula o script por publicação com revalidação', async route => {
    const id = vi.spyOn(version,'buildId').mockResolvedValue('A')
    try {
        const first = await route()
        expect(first.headers.get('cache-control')).toContain('no-store')
        expect(first.headers.get('content-type')).toContain('javascript')
        const text = await first.text()
        expect(await (await route()).text()).toBe(text)
        id.mockResolvedValue('B')
        expect(await (await route()).text()).not.toBe(text)
    } finally {id.mockRestore()}
})

it('guarda apenas a página pública verificada e limpa somente a versão anterior', async () => {
    const sw = await runtime()
    sw.fetch.mockResolvedValueOnce(await offline())
    await sw.dispatch('install')
    expect(sw.skipWaiting).toHaveBeenCalledOnce()
    await sw.dispatch('activate')
    expect(sw.claim).toHaveBeenCalledOnce()
    expect(sw.remove.mock.calls).toEqual([['dndicas-offline:%2F:old']])
    expect(sw.put.mock.calls[0][0]).toMatch(/^\/offline.html\?v=/)
    const response = new Response('erro',{status:503})
    sw.fetch.mockResolvedValueOnce(response).mockRejectedValue(Error('offline'))
    expect(await sw.navigate('/campanhas/abc')).toBe(response)
    sw.match.mockResolvedValue(sw.put.mock.calls[0][1])
    const page = await sw.navigate('/sheets/minha?aba=x')
    const text = await page.text()
    expect(text).toContain('data:image/png;base64,')
    expect(text).toContain('Você está sem conexão')
    expect(sw.put).toHaveBeenCalledOnce()
})

it.each([false,true])('sem cache mantém a marca e retoma mesmo se a origem demorar (online inicial: %s)', async onLine => {
    const sw = await runtime()
    sw.fetch.mockRejectedValue(Error('offline'))
    if (onLine) sw.match.mockRejectedValue(Error('cache indisponível'))
    const text = await (await sw.navigate('/spells?teste=1')).text()
    expect(text).toBe(await (await offline()).text())
    expect(text).toContain('Tentar novamente')
    expect(text).toContain('data:image/png;base64,')
    const location = {href:'https://app.test/spells?teste=1#item',reload:vi.fn()}
    const addEventListener = vi.fn(), button = {onclick:vi.fn()}, navigator = {onLine}
    const probe = vi.fn().mockRejectedValue(Error())
    vi.useFakeTimers()
    try {
        runInNewContext(text.match(/<script>([\s\S]+)<\/script>/)![1],{location,addEventListener,document:{getElementById:()=>button},
            navigator,fetch:probe,setTimeout,clearTimeout,history:{replaceState:vi.fn()}})
        if (!onLine) {
            await vi.advanceTimersByTimeAsync(1000)
            expect(probe).not.toHaveBeenCalled()
            navigator.onLine = true
            expect(addEventListener.mock.calls[0][0]).toBe('online')
            addEventListener.mock.calls[0][1]()
        }
        await vi.advanceTimersByTimeAsync(8000)
        expect(probe.mock.calls.length).toBeGreaterThan(3)
        expect(location.reload).not.toHaveBeenCalled()
        probe.mockResolvedValue({status:200})
        await vi.advanceTimersByTimeAsync(30000)
        expect(probe).toHaveBeenLastCalledWith(location.href,expect.objectContaining({method:'HEAD',cache:'no-store'}))
        expect(location.reload).toHaveBeenCalledOnce()
        button.onclick()
        expect(location.reload).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
})

it.each([GET, legacy])('repete apenas a navegação do próprio cliente e descarta a requisição inativa', async route => {
    vi.useFakeTimers()
    try {
        const sw = await runtime(route)
        const url = new URL('https://app.test/spells?q=teste')
        const request = {url:url.href,method:'GET',mode:'navigate',destination:'document',headers:new Headers(),clone:vi.fn()}
        request.clone.mockReturnValue({...request})
        sw.fetch.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(new Response(null,{status:503}))
            .mockRejectedValueOnce(Error('rede')).mockResolvedValue(new Response(null,{status:200}))
        await sw.dispatch('fetch',{request,resultingClientId:'aba'})
        async function probe(id:string) {
            const postMessage = vi.fn()
            await sw.dispatch('message',{source:{id},ports:[{postMessage}],data:'dndicas:probe-document'})
            return postMessage.mock.calls[0][0]
        }
        expect(await probe('outra')).toBe('missing')
        expect(await probe('aba')).toBe('ready') // HTTP 503 no catálogo confirma conectividade
        expect(await probe('aba')).toBe('waiting')
        expect(await probe('aba')).toBe('ready')
        expect(request.clone).toHaveBeenCalledTimes(3)
        expect(sw.fetch).toHaveBeenLastCalledWith(expect.objectContaining({url:url.href,mode:'navigate',destination:'document'}))
        expect(sw.put).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(90001)
        expect(await probe('aba')).toBe('missing')
    } finally { vi.useRealTimers() }
})

it.each([
    ['/spells?q=teste', 200, true],
    ['/spells?q=teste', 503, true],
    ['/campanhas/0123456789abcdef12345678?mesa=1', 200, false],
] as const)('após cinco recargas, confirma HTTP 503 em %s com HEAD %i', async (path, status, reload) => {
    vi.useFakeTimers()
    try {
        const sw = await runtime()
        const location = {href:'https://app.test'+path, reload:vi.fn()}
        const request = {url:location.href, method:'GET', mode:'navigate', destination:'document', headers:new Headers(), clone:vi.fn()}
        request.clone.mockReturnValue({...request})
        sw.fetch.mockRejectedValueOnce(Error('offline')).mockResolvedValue(new Response(null,{status:503}))
        const page = await sw.dispatch('fetch',{request,resultingClientId:'aba'})
        const script = (await page.text()).match(/<script>([\s\S]+)<\/script>/)![1]
        class Channel {
            port1 = {close:vi.fn(),onmessage:vi.fn()}
            port2 = {postMessage:(data:string)=>this.port1.onmessage({data})}
        }
        const controller = {postMessage:(data:string,ports:unknown[])=>sw.dispatch('message',{source:{id:'aba'},data,ports})}
        const addEventListener = vi.fn()
        runInNewContext(script,{location,history:{state:{offlineRetry:5,tableRetry:5},replaceState:vi.fn()},
            navigator:{onLine:true,serviceWorker:{controller}},MessageChannel:Channel,document:{getElementById:()=>({})},
            fetch:vi.fn().mockResolvedValue({status}),setTimeout,clearTimeout,setInterval,addEventListener})
        await addEventListener.mock.calls[0][1]()
        await vi.advanceTimersByTimeAsync(30000)
        expect(request.clone).toHaveBeenCalledOnce()
        expect(location.reload).toHaveBeenCalledTimes(reload ? 1 : 0)
        if (reload) expect((await sw.navigate(path)).status).toBe(503)
    } finally { vi.useRealTimers() }
})

it('após cinco recargas com HEAD em 200, aguarda a recuperação do documento', async () => {
    const script = (await (await offline()).text()).match(/<script>([\s\S]+)<\/script>/)![1]
    const history = {state:{}, replaceState(state: object) { this.state = state }}
    const location = {href:'https://app.test/ficha', reload:vi.fn()}
    const fetch = vi.fn().mockResolvedValue({status:200})
    const button = {onclick:vi.fn()}, addEventListener = vi.fn()
    let result = 'waiting'
    class Channel {
        port1 = {close:vi.fn(),onmessage:vi.fn()}
        port2 = {postMessage:()=>this.port1.onmessage({data:result})}
    }
    const controller = {postMessage:vi.fn((_message, [port])=>port.postMessage())}
    vi.useFakeTimers()
    try {
        const load = () => runInNewContext(script, {history, location, fetch, addEventListener,
            navigator:{onLine:true,serviceWorker:{controller}}, MessageChannel:Channel, document:{getElementById:()=>button}, setTimeout, clearTimeout})
        for (const [attempt, delay] of [500,3000,6000,12000,15000].entries()) {
            load()
            await vi.advanceTimersByTimeAsync(delay - 1)
            expect(location.reload).toHaveBeenCalledTimes(attempt)
            await vi.advanceTimersByTimeAsync(1)
            expect(location.reload).toHaveBeenCalledTimes(attempt + 1)
            expect(fetch).toHaveBeenLastCalledWith(location.href, expect.objectContaining({method:'HEAD'}))
        }
        load()
        await vi.advanceTimersByTimeAsync(120000)
        expect(fetch.mock.calls.length).toBeGreaterThan(5)
        expect(location.reload).toHaveBeenCalledTimes(5)
        expect(controller.postMessage).toHaveBeenCalledTimes(8)
        result = 'ready'
        await vi.advanceTimersByTimeAsync(15000)
        expect(location.reload).toHaveBeenCalledTimes(6)
        result = 'missing'
        load()
        await vi.advanceTimersByTimeAsync(59999)
        expect(location.reload).toHaveBeenCalledTimes(6)
        await vi.advanceTimersByTimeAsync(1)
        expect(location.reload).toHaveBeenCalledTimes(7)
        button.onclick()
        expect(location.reload).toHaveBeenCalledTimes(8)
    } finally { vi.useRealTimers() }
})

it('recompõe o aviso descartado antes de confirmar a migração', async () => {
    const sw = await runtime()
    sw.fetch.mockResolvedValue(await offline())
    const postMessage = vi.fn()
    await sw.dispatch('message', {data:READY, ports:[{postMessage}]})
    expect(sw.put).toHaveBeenCalledOnce()
    expect(postMessage).toHaveBeenCalledWith(READY)
})

it('recusa HTML inesperado mesmo com HTTP 200', async () => {
    const sw = await runtime()
    sw.fetch.mockResolvedValue(new Response('privado',{headers:{'content-type':'text/html'}}))
    await expect(sw.dispatch('install')).rejects.toThrow()
    expect(sw.skipWaiting).not.toHaveBeenCalled()
    expect(sw.put).not.toHaveBeenCalled()
    expect(sw.remove).not.toHaveBeenCalled()
})

it('ignora APIs, mídia, RSC, embeds, outras origens e métodos', async () => {
    const sw = await runtime()
    for (const path of ['/api/auth/session','/api/upload','/_next/static/a','/owlbear','/?owlbearCatalogEmbed=1','/a?_rsc=x','/audio.mp3','https://other.test/']) expect(sw.navigate(path)).toBeUndefined()
    for (const options of [{method:'POST'},{method:'HEAD'},{mode:'cors'},{destination:'iframe'},{headers:new Headers({RSC:'1'})}]) expect(sw.navigate('/',options)).toBeUndefined()
    expect(sw.fetch).not.toHaveBeenCalled()
})

it('legado atende o lobby e só trata 5xx da mesa humana', async () => {
    const sw = await runtime(legacy)
    const id = 'a'.repeat(24)
    const error = new Response(null,{status:502})
    sw.fetch.mockResolvedValue(error)
    for (const path of [`/campanhas/${id}`,`/campanhas/${id}?mesa=0`,'/campanhas/convite/t?mesa=1','/campanhas/abc?mesa=1',`/campanhas-maddox/${id}?mesa=1`]) expect(await sw.navigate(path)).toBe(error)
    expect(await (await sw.navigate(`/campanhas/${id}?extra=1&mesa=1`)).text()).toContain('Mesa indisponível')
    sw.fetch.mockRejectedValue(Error())
    expect(await (await sw.navigate(`/campanhas/${id}`)).text()).toContain('Você está sem conexão')
})

it('preserva push e clique', async () => {
    const sw = await runtime()
    sw.dispatch('push',{data:{json:()=>({title:'Teste',body:'Mensagem'})}})
    expect(sw.showNotification).toHaveBeenCalledWith('Teste',expect.objectContaining({body:'Mensagem'}))
    const close = vi.fn()
    sw.dispatch('notificationclick',{notification:{close}})
    expect(close).toHaveBeenCalledOnce()
    expect(sw.openWindow).toHaveBeenCalledWith('https://app.test/')
})
