import { createHash, generateKeyPairSync, sign } from "node:crypto"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import real from "./fixtures/manifesto-assinado.json"

const { safeFetch, warn } = vi.hoisted(() => ({ safeFetch: vi.fn(), warn: vi.fn() }))
vi.mock("@/lib/logger", () => ({ loggerFor: () => ({ warn }) }))
vi.mock("@/lib/net/safe-fetch", async (original) => ({ ...(await original<typeof import("@/lib/net/safe-fetch")>()), safeFetch }))

/** Par de chaves descartável no formato do `tauri signer`. */
function signer() {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519")
    const id = Buffer.from("12345678")
    const wrap = (...lines: string[]) => Buffer.from(`${lines.join("\n")}\n`).toString("base64")
    const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32)
    return {
        key: wrap("untrusted comment: chave", Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64")),
        prove(text: string) {
            const proof = sign(null, createHash("blake2b512").update(text).digest(), privateKey)
            const comment = "version:0.2.1"
            return wrap("untrusted comment: prova", Buffer.concat([Buffer.from("ED"), id, proof]).toString("base64"), `trusted comment: ${comment}`, sign(null, Buffer.concat([proof, Buffer.from(comment)]), privateKey).toString("base64"))
        },
    }
}
const stable = signer()
const beta = signer()

const signed = (change: Record<string, unknown> = {}) => ({
    schema: 1, channel: "estavel", platform: "windows-x86_64", version: "0.2.1", notes: "- Novidade", published: "2026-12-29T12:00:00Z",
    url: "https://github.com/nandobfer/dndicas/releases/download/desktop-estavel-v0.2.1/dndicas-desktop-estavel-0.2.1-x64-setup.exe", size: 5, sha256: "a".repeat(64), ...change,
})
const text = (change?: Record<string, unknown>, by = stable) => {
    const body = JSON.stringify(signed(change))
    return JSON.stringify({ dndicas: { signed: body, proof: by.prove(body) } })
}
const answer = (change?: Record<string, unknown>) => ({ bytes: Buffer.from(text(change)) })
const load = () => import("@/features/desktop/server/releases")

beforeEach(() => {
    vi.resetModules()
    safeFetch.mockReset()
    warn.mockReset()
    vi.stubEnv("DESKTOP_UPDATE_KEY_ESTAVEL", stable.key)
    vi.stubEnv("DESKTOP_UPDATE_KEY_BETA", beta.key)
})
afterEach(() => vi.unstubAllEnvs())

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

it("aceita o que o assinador do Tauri gerou, com ou sem quebra de linha na chave", async () => {
    vi.stubEnv("DESKTOP_UPDATE_KEY_ESTAVEL", `${real.key}\n`)
    const { readRelease } = await load()
    expect(readRelease("estavel", JSON.stringify(real.manifest))).toMatchObject({ version: "0.2.1", size: 6 })
    vi.stubEnv("DESKTOP_UPDATE_KEY_ESTAVEL", stable.key)
    expect(() => readRelease("estavel", JSON.stringify(real.manifest))).toThrow(/assinatura/)
})

it("sem prova válida da chave do canal, nada é oferecido nem guardado como versão", async () => {
    const good = JSON.parse(text()) as { dndicas: { signed: string; proof: string } }
    const other = JSON.parse(text({ version: "0.2.2" })) as typeof good
    const lines = Buffer.from(good.dndicas.proof, "base64").toString()
    const manifests = {
        "sem prova": { dndicas: { signed: good.dndicas.signed } },
        "prova vazia": { dndicas: { ...good.dndicas, proof: "" } },
        "prova ilegível": { dndicas: { ...good.dndicas, proof: "x" } },
        "conteúdo alterado": { dndicas: { ...good.dndicas, signed: good.dndicas.signed.replace("Novidade", "Outra") } },
        "prova de outra versão": { dndicas: { signed: good.dndicas.signed, proof: other.dndicas.proof } },
        "comentário alterado": { dndicas: { ...good.dndicas, proof: Buffer.from(lines.replace("version:0.2.1", "version:0.2.9")).toString("base64") } },
        "chave de outro canal": JSON.parse(text({}, beta)),
    }
    for (const [name, manifest] of Object.entries(manifests)) {
        vi.resetModules()
        const { desktopRelease } = await load()
        safeFetch.mockResolvedValueOnce({ bytes: Buffer.from(JSON.stringify(manifest)) })
        expect(await desktopRelease("estavel", 0), name).toEqual({ status: "error" })
    }
})

it("sem a chave do canal no servidor, nem um manifesto legítimo é oferecido", async () => {
    vi.stubEnv("DESKTOP_UPDATE_KEY_ESTAVEL", "")
    const { desktopRelease } = await load()
    safeFetch.mockResolvedValue(answer())
    expect(await desktopRelease("estavel", 0)).toEqual({ status: "error" })
})

it("o log da recusa leva só um código fixo, nunca o que o endereço respondeu", async () => {
    const body = "https://segredo.exemplo/?token=abc"
    const cases: [string, string][] = [
        [body, "formato"],
        [JSON.stringify({ dndicas: { signed: body } }), "formato"],
        [JSON.stringify({ dndicas: { signed: body, proof: body } }), "assinatura"],
        [JSON.stringify({ dndicas: { signed: body, proof: stable.prove(body) } }), "formato"],
        [text({ url: body }), "canal"],
    ]
    for (const [answered, reason] of cases) {
        vi.resetModules()
        warn.mockReset()
        const { desktopRelease } = await load()
        safeFetch.mockResolvedValueOnce({ bytes: Buffer.from(answered) })
        expect(await desktopRelease("estavel", 0)).toEqual({ status: "error" })
        expect(warn.mock.calls).toEqual([[{ channel: "estavel", reason }, "Manifesto do Dndicas Desktop recusado"]])
    }
    vi.resetModules()
    vi.stubEnv("DESKTOP_UPDATE_KEY_ESTAVEL", "")
    warn.mockReset()
    safeFetch.mockResolvedValueOnce(answer())
    await (await load()).desktopRelease("estavel", 0)
    expect(warn.mock.calls[0]![0]).toEqual({ channel: "estavel", reason: "configuracao" })
})
