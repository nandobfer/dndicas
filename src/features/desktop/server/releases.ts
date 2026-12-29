import { z } from "zod"
import { safeFetch, SafeFetchError } from "@/lib/net/safe-fetch"

/** Versões públicas do Dndicas Desktop, lidas do mesmo manifesto que o aplicativo usa. */

export const PUBLIC_CHANNELS = ["estavel", "beta"] as const
export type PublicChannel = (typeof PUBLIC_CHANNELS)[number]

const RELEASES = "https://github.com/nandobfer/dndicas/releases/download"
const FRESH_MS = 10 * 60_000
const RETRY_MS = 60_000
const VERSION: Record<PublicChannel, RegExp> = { estavel: /^\d{1,6}\.\d{1,6}\.\d{1,6}$/, beta: /^\d{1,6}\.\d{1,6}\.\d{1,6}-beta\.\d{1,6}$/ }

const envelope = z.object({ dndicas: z.object({ signed: z.string().max(200_000) }) })
const signed = z.object({
    schema: z.literal(1),
    channel: z.string(),
    platform: z.literal("windows-x86_64"),
    version: z.string(),
    notes: z.string().min(1).max(20_000),
    published: z.iso.datetime(),
    url: z.string(),
    size: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
})

export interface DesktopRelease {
    channel: PublicChannel
    version: string
    notes: string
    published: string
    url: string
    size: number
    sha256: string
}
/** `none`: o canal ainda não publicou. `error`: não foi possível saber. */
export type ReleaseResult = { status: "available"; release: DesktopRelease } | { status: "none" } | { status: "error" }

/** O endereço é remontado aqui: um manifesto trocado não consegue levar o download para outro lugar. */
export function readRelease(channel: PublicChannel, text: string): DesktopRelease {
    const data = signed.parse(JSON.parse(envelope.parse(JSON.parse(text)).dndicas.signed))
    const url = `${RELEASES}/desktop-${channel}-v${data.version}/dndicas-desktop-${channel}-${data.version}-x64-setup.exe`
    if (data.channel !== channel || !VERSION[channel].test(data.version) || data.url !== url) throw new Error("O manifesto não é deste canal.")
    const { version, notes, published, size, sha256 } = data
    return { channel, version, notes, published, url, size, sha256 }
}

const cache = new Map<PublicChannel, { until: number; result: ReleaseResult }>()
const loading = new Map<PublicChannel, Promise<ReleaseResult>>()

async function load(channel: PublicChannel): Promise<ReleaseResult> {
    try {
        const { bytes } = await safeFetch(`${RELEASES}/desktop-canal-${channel}/atualizacao.json`, { maxBytes: 256 * 1024, timeoutMs: 8_000, redirects: 3 })
        return { status: "available", release: readRelease(channel, bytes.toString("utf8")) }
    } catch (error) {
        return error instanceof SafeFetchError && error.status === 404 ? { status: "none" } : { status: "error" }
    }
}

/** Uma consulta por vez e por canal. Se o GitHub falhar, continua valendo a última versão conhecida. */
export function desktopRelease(channel: PublicChannel, now = Date.now()): Promise<ReleaseResult> {
    const known = cache.get(channel)
    if (known && known.until > now) return Promise.resolve(known.result)
    const running = loading.get(channel)
    if (running) return running
    const next = load(channel)
        .then((fresh) => {
            const failed = fresh.status === "error"
            const result = failed && known ? known.result : fresh
            cache.set(channel, { until: now + (failed ? RETRY_MS : FRESH_MS), result })
            return result
        })
        .finally(() => loading.delete(channel))
    loading.set(channel, next)
    return next
}
