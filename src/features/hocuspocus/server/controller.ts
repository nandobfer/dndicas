import { HocuspocusProvider } from "@hocuspocus/provider"
import { Doc } from "yjs"
import { getIntegrationConfig } from "@/lib/integrations/config"
import { settings } from "./environment"
import { closers, generation } from "./lifecycle"

type Grant = { id: string; token: string; until: number }
type Event = { type: string; id: string; payload: string }
export async function controller(scope: string, receive: (message: Event) => void, ended: () => void) {
    const version = generation()
    const fields = await getIntegrationConfig("hocuspocus")
    const config = settings(fields)
    if (!fields.serverKey || !/^([0-9a-f]{64})$/.test(fields.serverKey)) throw Error("Confira a chave do servidor.")
    const response = await fetch(config.internal + "/health", {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
    }).catch(() => null)
    if (!response?.ok) throw Error("Serviço indisponível. Confira DNS e rede interna.")
    const health = await response.json()
    if (!health.ok || health.protocol !== 1 || health.hocuspocus !== "4.11.0") throw Error("Protocolo incompatível.")
    if (version !== generation()) throw Error("Configuração alterada. Tente novamente.")
    const name = `${config.namespace}:${config.instance}:${crypto.randomUUID()}`
    const doc = new Doc(),
        requests = new Map<string, (g?: Grant) => void>()
    let closed = false,
        ready = false
    const provider = new HocuspocusProvider({
        url: config.internal.replace(/^http/, "ws") + "/internal",
        name,
        document: doc,
        awareness: null,
        token: fields.serverKey,
        onAuthenticationFailed: close,
        onClose: close,
        onStateless: ({ payload }) => {
            const m = JSON.parse(payload)
            if (m.type === "ready") ready = m.protocol === 1
            else if (m.type === "granted" || m.type === "denied") requests.get(m.requestId)?.(m.type === "granted" ? m : undefined)
            else if (!closed) receive(m)
        },
    })
    function close() {
        if (closed) return
        closed = true
        closers.delete(close)
        for (const reject of requests.values()) reject()
        ended()
        queueMicrotask(() => {
            provider.destroy()
            doc.destroy()
        })
    }
    closers.set(close, scope)
    async function flush() {
        const limit = Date.now() + 6000
        while (!closed && Date.now() < limit) {
            if (ready && provider.synced && !provider.hasUnsyncedChanges) return
            await new Promise((resolve) => setTimeout(resolve, 15))
        }
        close()
        throw Error("Confira a chave, o namespace e a sincronização interna.")
    }
    await flush()
    const emit = (value: unknown) => {
        if (!closed) provider.sendStateless(JSON.stringify(value))
    }
    return {
        doc,
        flush,
        close,
        send: (id: string, data: unknown) => emit({ type: "send", id, payload: JSON.stringify(data) }),
        revoke: (id: string) => emit({ type: "revoke", id }),
        grant(clientId: number, cursor: boolean) {
            return new Promise<Grant & { url: string; name: string }>((resolve, reject) => {
                if (closed || requests.size >= 128) return reject(Error("Sala indisponível."))
                const requestId = crypto.randomUUID()
                const timer = setTimeout(() => requests.get(requestId)?.(), 4000)
                requests.set(requestId, (g) => {
                    clearTimeout(timer)
                    requests.delete(requestId)
                    if (g) resolve({ name, url: config.url, id: g.id, token: g.token, until: g.until })
                    else reject(Error("Ingresso recusado."))
                })
                emit({ type: "grant", requestId, origin: config.origin, clientId, cursor })
            })
        },
    }
}

export async function diagnostic(request: Request) {
    const { environment } = await import("./environment")
    const { clientId } = await request.json()
    if (request.headers.get("origin") !== environment().origin || !Number.isSafeInteger(clientId) || closers.size >= 100)
        return new Response(null, { status: 403 })
    try {
        const link = await controller(
            "diagnostic",
            (m) => {
                if (m.type === "message" && m.payload === "ping") {
                    link.send(m.id, "pong")
                    setTimeout(() => {
                        link.revoke(m.id)
                        link.close()
                    }, 500)
                }
                if (m.type === "leave") link.close()
            },
            () => {},
        )
        setTimeout(link.close, 31000).unref()
        return Response.json(await link.grant(clientId, false), { headers: { "Cache-Control": "private, no-store" } })
    } catch {
        return new Response(null, { status: 503 })
    }
}
