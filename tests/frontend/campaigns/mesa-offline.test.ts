import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { expect, it, vi } from "vitest"

const worker = readFileSync("public/campanhas/mesa-offline.js", "utf8")
const scope = "https://example.test/app/campanhas/"
const url = `${scope}0123456789abcdef12345678?mesa=1`

async function navigate(response: Response) {
    const addEventListener = vi.fn()
    runInNewContext(worker, {
        self: { registration: { scope }, addEventListener },
        URL, Response, fetch: async () => response,
    })
    const respondWith = vi.fn()
    addEventListener.mock.calls[0][1]({ request: { mode: "navigate", method: "GET", url }, respondWith })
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
    runInNewContext(script, { fetch, location, navigator: { onLine: true }, addEventListener, setInterval })
    await addEventListener.mock.calls[0][1]()
    expect(fetch).toHaveBeenCalledWith(url, { method: "HEAD", cache: "no-store" })
    expect(location.reload).not.toHaveBeenCalled()
    await setInterval.mock.calls[0][0]()
    expect(location.reload).toHaveBeenCalledOnce()
})
