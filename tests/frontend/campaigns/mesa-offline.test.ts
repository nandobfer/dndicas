import { workerResponse } from '@/features/pwa/service-worker'
import { runInNewContext } from "node:vm"
import { expect, it, vi } from "vitest"

const scope = "https://example.test/app/campanhas/"
const url = `${scope}0123456789abcdef12345678?mesa=1`

async function navigate(response?: Response) {
    const worker = await (await workerResponse(false, '/app')).text()
    const addEventListener = vi.fn()
    runInNewContext(worker, {
        self: { location: new URL(scope), addEventListener },
        URL, Response, fetch: async () => { if (!response) throw Error(); return response },
    })
    const respondWith = vi.fn()
    addEventListener.mock.calls.find(([name]) => name === 'fetch')![1]({ request: { mode: "navigate", method: "GET", url, destination:'document', headers:new Headers() }, respondWith })
    return await respondWith.mock.calls[0][0] as Response
}

it.each([200, 302, 401, 403, 404])("mantém a resposta original da navegação HTTP %i", async (status) => {
    const response = status === 302 ? Response.redirect("https://example.test/login", status) : new Response(null, { status })
    expect(await navigate(response)).toBe(response)
})

it.each([500, 502, 503, 504])("continua aguardando após HTTP %i na navegação e na sondagem", async (status) => {
    const page = await navigate(new Response("Falha do proxy", { status }))
    expect(page.headers.get("Cache-Control")).toBe("no-store")
    const script = (await page.text()).match(/<script>([\s\S]+)<\/script>/)![1]
    const fetch = vi.fn().mockResolvedValueOnce({ status }).mockResolvedValueOnce({ status: 200 })
    const location = { href: url, reload: vi.fn() }
    const addEventListener = vi.fn(), setInterval = vi.fn()
    runInNewContext(script, { fetch, location, navigator: { onLine: true }, addEventListener, setInterval, history:{replaceState:vi.fn()}, document:{getElementById:()=>({})} })
    expect(setInterval).toHaveBeenCalledWith(expect.any(Function),3000)
    await addEventListener.mock.calls[0][1]()
    expect(fetch).toHaveBeenCalledWith(url, { method: "HEAD", cache: "no-store" })
    expect(location.reload).not.toHaveBeenCalled()
    await setInterval.mock.calls[0][0]()
    expect(location.reload).toHaveBeenCalledOnce()
})

function documentController(probe: () => Promise<number>) {
    const controller = {postMessage:vi.fn(async (_message, [port]) => {
        const status = await probe().catch(()=>503)
        port.postMessage(status >= 500 ? 'waiting' : 'ready')
    })}
    return {navigator:{onLine:true,serviceWorker:{controller}},MessageChannel,setTimeout,clearTimeout}
}

it('com HEAD sempre em 200, espera o documento se recuperar depois da quinta recarga', async () => {
    const script = (await (await navigate(new Response(null, {status:503}))).text()).match(/<script>([\s\S]+)<\/script>/)![1]
    const history = { state: {}, replaceState(state: object) { this.state = state } }
    const location = {href:url, reload:vi.fn()}
    const fetch = vi.fn().mockResolvedValue({status:200})
    const probe = vi.fn().mockResolvedValue(503)
    function load() {
        const setInterval = vi.fn()
        runInNewContext(script, {fetch, location, history, ...documentController(probe), setInterval,
            addEventListener:vi.fn(), document:{getElementById:()=>({})}})
        return setInterval.mock.calls[0][0]
    }
    for (const [attempt, ticks] of [1,2,4,8,10].entries()) {
        const retry = load()
        for (let i = 1; i < ticks; i++) await retry()
        expect(location.reload).toHaveBeenCalledTimes(attempt)
        await retry()
        expect(location.reload).toHaveBeenCalledTimes(attempt + 1)
        if (attempt) expect(fetch).toHaveBeenLastCalledWith(url, {cache:'no-store'})
    }
    const tick = load()
    for (let i = 0; i < 40; i++) await tick()
    expect(location.reload).toHaveBeenCalledTimes(5)
    expect(probe).toHaveBeenCalledTimes(4)
    probe.mockResolvedValue(200)
    for (let i = 0; i < 10; i++) await tick()
    expect(location.reload).toHaveBeenCalledTimes(6)
    expect(fetch).toHaveBeenLastCalledWith(url, {method:'HEAD',cache:'no-store'})
})

it.each(['503', 'rede'])('espaça todos os GETs com falha de %s em 30 s e mantém o HEAD a cada 3 s', async failure => {
    const script = (await (await navigate()).text()).match(/<script>([\s\S]+)<\/script>/)![1]
    const setInterval = vi.fn(), location = {href:url, reload:vi.fn()}
    const button = {onclick:vi.fn()}, gets: number[] = []
    let tick = 0
    const fetch = vi.fn().mockResolvedValue({status:200})
    const probe = async () => {
        gets.push(tick)
        if (gets.length === 3) return 200
        if (failure === 'rede') throw Error('sem conexão')
        return 503
    }
    runInNewContext(script, {fetch,location,...documentController(probe),setInterval,addEventListener:vi.fn(),
        history:{state:{tableRetry:5},replaceState:vi.fn()},document:{getElementById:()=>button}})
    const [retry, interval] = setInterval.mock.calls[0]
    expect(interval).toBe(3000)
    for (tick = 1; tick < 30; tick++) await retry()
    expect(gets).toEqual([10,20])
    expect(location.reload).not.toHaveBeenCalled()
    await retry()
    expect(gets).toEqual([10,20,30])
    expect(fetch.mock.calls.filter(([,options])=>options.method === 'HEAD')).toHaveLength(30)
    expect(location.reload).toHaveBeenCalledOnce()
})

it('sem rede aguarda; HEAD simultâneo e GET ainda indisponível não provocam recargas', async () => {
    const text = await (await navigate()).text()
    expect(text).toContain('Reconectando à mesa…')
    const fetch = vi.fn().mockResolvedValueOnce({status:200}).mockResolvedValueOnce({status:200}).mockResolvedValueOnce({status:503})
    const location = {href:url,reload:vi.fn()}, setInterval = vi.fn(), button = {onclick:vi.fn()}
    runInNewContext(text.match(/<script>([\s\S]+)<\/script>/)![1], {fetch,location,navigator:{onLine:true},setInterval,
        history:{state:{tableRetry:true}}, addEventListener:vi.fn(),document:{getElementById:()=>button}})
    const retry = setInterval.mock.calls[0][0]
    await Promise.all([retry(),retry()])
    expect(fetch).toHaveBeenCalledOnce()
    await retry()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(location.reload).not.toHaveBeenCalled()
    button.onclick()
    expect(location.reload).toHaveBeenCalledOnce()
})
