import { beforeEach, expect, it, vi } from "vitest"

const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }))
vi.mock("@/lib/net/safe-fetch", async (original) => ({ ...(await original<typeof import("@/lib/net/safe-fetch")>()), safeFetch }))

const signed = (change: Record<string, unknown> = {}) => ({
    schema: 1, channel: "estavel", platform: "windows-x86_64", version: "0.2.1", notes: "- Novidade", published: "2026-12-29T12:00:00Z",
    url: "https://github.com/nandobfer/dndicas/releases/download/desktop-estavel-v0.2.1/dndicas-desktop-estavel-0.2.1-x64-setup.exe", size: 5, sha256: "a".repeat(64), ...change,
})
const text = (change?: Record<string, unknown>) => JSON.stringify({ dndicas: { signed: JSON.stringify(signed(change)) } })
const answer = (change?: Record<string, unknown>) => ({ bytes: Buffer.from(text(change)) })
const load = () => import("@/features/desktop/server/releases")

beforeEach(() => {
    vi.resetModules()
    safeFetch.mockReset()
})

it("lê o manifesto do canal e guarda a resposta", async () => {
    const { desktopRelease } = await load()
    safeFetch.mockResolvedValue(answer())
    const [first, second] = await Promise.all([desktopRelease("estavel", 0), desktopRelease("estavel", 0)])
    expect(first).toMatchObject({ status: "available", release: { version: "0.2.1", url: signed().url } })
    expect(second).toBe(first)
    await desktopRelease("estavel", 9 * 60_000)
    expect(safeFetch).toHaveBeenCalledTimes(1)
    expect(safeFetch.mock.calls[0]![0]).toBe("https://github.com/nandobfer/dndicas/releases/download/desktop-canal-estavel/atualizacao.json")
})

it("canal sem publicação é diferente de falha, e a falha mantém a última versão", async () => {
    const { desktopRelease } = await load()
    const { SafeFetchError } = await import("@/lib/net/safe-fetch")
    safeFetch.mockRejectedValueOnce(new SafeFetchError("status", 404))
    expect(await desktopRelease("beta", 0)).toEqual({ status: "none" })
    safeFetch.mockRejectedValueOnce(new SafeFetchError("timeout"))
    expect(await desktopRelease("estavel", 0)).toEqual({ status: "error" })
    safeFetch.mockResolvedValueOnce(answer())
    expect(await desktopRelease("estavel", 61_000)).toMatchObject({ status: "available" })
    safeFetch.mockRejectedValueOnce(new SafeFetchError("network"))
    expect(await desktopRelease("estavel", 61_000 + 11 * 60_000)).toMatchObject({ status: "available" })
})

it.each([{ channel: "beta" }, { version: "0.2.1-beta.1" }, { url: "https://exemplo.com/a.exe" }, { url: "javascript:alert(1)" }, { sha256: "x" }, { schema: 2 }, { size: -1 }])("recusa manifesto divergente: %j", async (change) => {
    const { readRelease } = await load()
    expect(() => readRelease("estavel", text(change))).toThrow()
})
