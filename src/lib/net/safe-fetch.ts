import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"
import axios from "axios"

/**
 * Busca segura de um endereço informado por alguém (DND-127), extraída da cópia de retratos do catálogo. O IP público é
 * validado e fixado na própria conexão, sem segunda resolução; cada redirecionamento passa pela mesma conferência; nenhum
 * cookie, credencial ou proxy vai junto; e há teto de bytes (já descomprimidos) e de tempo para a busca inteira.
 */
export type SafeFetchFailure = "invalid" | "blocked" | "redirect" | "too-large" | "timeout" | "status" | "network"
export class SafeFetchError extends Error {
    constructor(
        readonly code: SafeFetchFailure,
        readonly status?: number,
    ) {
        super(code)
        this.name = "SafeFetchError"
    }
}

const reserved = new BlockList()
for (const cidr of ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
    "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/3"]) {
    const [address, bits] = cidr.split("/")
    reserved.addSubnet(address!, Number(bits))
}

function checked(raw: string, base?: string): URL {
    let url: URL
    try {
        url = new URL(raw, base)
    } catch {
        throw new SafeFetchError("invalid")
    }
    if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password || isIP(url.hostname) || url.hostname.startsWith("[")) throw new SafeFetchError("invalid")
    return url
}

export interface SafeFetchOptions {
    maxBytes: number
    timeoutMs: number
    /** Redirecionamentos aceitos, cada um conferido de novo. Padrão: nenhum. */
    redirects?: number
    signal?: AbortSignal
}
export interface SafeFetchResult {
    bytes: Buffer
    contentType: string
    /** Endereço final, sem parâmetros nem fragmento: é o que pode ser guardado e mostrado. */
    address: string
}

export const publicAddress = (url: URL | string) => {
    const { origin, pathname } = new URL(url)
    return origin + pathname
}

export async function safeFetch(raw: string, { maxBytes, timeoutMs, redirects = 0, signal }: SafeFetchOptions): Promise<SafeFetchResult> {
    const timeout = AbortSignal.timeout(timeoutMs)
    const cancel = signal ? AbortSignal.any([signal, timeout]) : timeout
    let url = checked(raw)
    for (let hop = 0; ; hop++) {
        const target = await lookup(url.hostname, { family: 4 }).catch(() => {
            throw new SafeFetchError("network")
        })
        if (target.family !== 4 || reserved.check(target.address)) throw new SafeFetchError("blocked")
        if (cancel.aborted) throw new SafeFetchError("timeout")
        let response
        try {
            response = await axios.get<Buffer>(url.href, {
                adapter: "http", proxy: false, maxRedirects: 0, family: 4, lookup: async () => target,
                signal: cancel, responseType: "arraybuffer", maxContentLength: maxBytes,
                validateStatus: () => true,
            })
        } catch (error) {
            if (cancel.aborted) throw new SafeFetchError("timeout")
            if (axios.isAxiosError(error) && /maxContentLength/.test(error.message)) throw new SafeFetchError("too-large")
            throw new SafeFetchError("network")
        }
        const status = response.status ?? 200
        if (status >= 300 && status < 400) {
            const next = response.headers.location
            if (hop >= redirects || !next) throw new SafeFetchError("redirect", status)
            url = checked(String(next), url.href)
            continue
        }
        if (status < 200 || status >= 400) throw new SafeFetchError("status", status)
        const bytes = Buffer.from(response.data)
        if (bytes.length > maxBytes) throw new SafeFetchError("too-large")
        return { bytes, contentType: String(response.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase(), address: publicAddress(url) }
    }
}
