import { beforeEach, describe, expect, it, vi } from "vitest"
import { safeFetch } from "@/lib/net/safe-fetch"

const { get, lookup } = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn() }))
vi.mock("axios", () => ({ default: { get, isAxiosError: (error: { axios?: boolean }) => !!error.axios } }))
vi.mock("node:dns/promises", () => ({ lookup, default: { lookup } }))

const PUBLIC = { address: "93.184.216.34", family: 4 }
const options = { maxBytes: 100, timeoutMs: 5000 }
const answer = (over: Record<string, unknown> = {}) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, data: Buffer.from("oi"), ...over })
const redirect = (location: string) => answer({ status: 302, headers: { location } })
const code = (url: string, over = {}) => safeFetch(url, { ...options, ...over }).then(() => "ok", (error: { code: string }) => error.code)

beforeEach(() => {
    get.mockReset().mockResolvedValue(answer())
    lookup.mockReset().mockResolvedValue(PUBLIC)
})

describe("safeFetch", () => {
    it("devolve o conteúdo e o endereço sem parâmetros, sem cookie nem proxy", async () => {
        expect(await safeFetch("https://site.test/a?token=SEGREDO#x", options)).toEqual({ bytes: Buffer.from("oi"), contentType: "text/html", address: "https://site.test/a" })
        const config = get.mock.calls[0]![1]
        expect(config).toMatchObject({ proxy: false, maxRedirects: 0, maxContentLength: 100 })
        expect(config.headers).toBeUndefined()
        // A conexão usa o IP conferido, sem resolver de novo.
        expect(await config.lookup("site.test")).toEqual(PUBLIC)
        expect(lookup).toHaveBeenCalledTimes(1)
    })

    it.each(["ftp://site.test/a", "file:///etc/passwd", "https://127.0.0.1/", "https://2130706433/", "https://[::1]/", "https://site.test:8080/", "https://a:b@site.test/", "nada"])("recusa %s antes de resolver", async (url) => {
        expect(await code(url)).toBe("invalid")
        expect(lookup).not.toHaveBeenCalled()
    })

    it.each(["127.0.0.1", "10.0.0.5", "172.17.0.1", "192.168.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1"])("recusa o nome que aponta para %s", async (address) => {
        lookup.mockResolvedValue({ address, family: 4 })
        expect(await code("https://interno.test/")).toBe("blocked")
        expect(get).not.toHaveBeenCalled()
    })

    it("confere cada redirecionamento de novo", async () => {
        get.mockResolvedValueOnce(redirect("/b")).mockResolvedValueOnce(answer())
        expect((await safeFetch("https://site.test/a", { ...options, redirects: 3 })).address).toBe("https://site.test/b")
        expect(await code("https://site.test/a", { redirects: 0 })).toBe("ok")

        get.mockReset().mockResolvedValue(redirect("https://interno.test/"))
        lookup.mockResolvedValueOnce(PUBLIC).mockResolvedValueOnce({ address: "10.0.0.1", family: 4 })
        expect(await code("https://site.test/a", { redirects: 3 })).toBe("blocked")
        get.mockResolvedValue(redirect("http://169.254.169.254/latest"))
        expect(await code("https://site.test/a", { redirects: 3 })).toBe("invalid")
        get.mockResolvedValue(redirect("https://site.test/a"))
        expect(await code("https://site.test/a", { redirects: 3 })).toBe("redirect")
        expect(await code("https://site.test/a")).toBe("redirect")
    })

    it("para no teto de bytes e de tempo", async () => {
        get.mockRejectedValueOnce({ axios: true, message: "maxContentLength size of 100 exceeded" })
        expect(await code("https://site.test/")).toBe("too-large")
        get.mockResolvedValueOnce(answer({ data: Buffer.alloc(101) }))
        expect(await code("https://site.test/")).toBe("too-large")
        get.mockImplementationOnce((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("abort")))))
        expect(await code("https://site.test/", { timeoutMs: 20 })).toBe("timeout")
    })

    it("separa resposta de erro de falha de rede", async () => {
        get.mockResolvedValueOnce(answer({ status: 404 }))
        expect(await code("https://site.test/")).toBe("status")
        get.mockRejectedValueOnce(new Error("SEGREDO"))
        expect(await code("https://site.test/")).toBe("network")
        lookup.mockRejectedValueOnce(new Error("ENOTFOUND"))
        expect(await code("https://site.test/")).toBe("network")
    })
})
