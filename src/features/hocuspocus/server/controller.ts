import { HocuspocusProvider } from "@hocuspocus/provider"
import { Doc } from "yjs"
import { getIntegrationConfig } from "@/lib/integrations/config"
import { settings } from "./environment"
import { closers, generation, type CloseReason } from "./lifecycle"
import { DiagnosticError, type DiagnosticCode } from "../diagnostics"
import { probePublic } from "./probe"

type Grant = { id: string; token: string; until: number }
type Event = { type: string; id: string; payload: string }
export async function controller(scope: string, receive: (message: Event) => void, ended: (reason: CloseReason) => void, traffic?: (direction: "in" | "out", bytes: number) => void) {
    const version = generation()
    const fields = await getIntegrationConfig("hocuspocus")
    const config = settings(fields)
    if (!fields.serverKey || !/^([0-9a-f]{64})$/.test(fields.serverKey)) throw new DiagnosticError("KEY")
    const response = await fetch(config.internal + "/health", {
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
    }).catch(() => null)
    if (!response) throw new DiagnosticError("NETWORK")
    if (!response.ok) throw new DiagnosticError("HEALTH")
    const health = await response.json().catch(() => null)
    if (!health?.ok || health.protocol !== 1 || health.hocuspocus !== "4.11.0") throw new DiagnosticError("PROTOCOL")
    if (version !== generation()) throw Error("Configuração alterada. Tente novamente.")
    const name = `${config.namespace}:${config.instance}:${crypto.randomUUID()}`
    const doc = new Doc(),
        requests = new Map<string, (g?: Grant) => void>()
    let closed = false,
        ready = false
    let rejected = false
    const provider = new HocuspocusProvider({
        url: config.internal.replace(/^http/, "ws") + "/internal",
        name,
        document: doc,
        awareness: null,
        token: fields.serverKey,
        onAuthenticationFailed: () => {
            rejected = true
            close()
        },
        onClose: () => close(),
        onStateless: ({ payload }) => {
            const m = JSON.parse(payload)
            if (m.type === "ready") ready = m.protocol === 1
            else if (m.type === "granted" || m.type === "denied") requests.get(m.requestId)?.(m.type === "granted" ? m : undefined)
            else if (!closed) {
                traffic?.("in", Buffer.byteLength(payload))
                receive(m)
            }
        },
    })
    /** Sem motivo, a conexão com o Hocuspocus caiu ou foi recusada. */
    function close(reason: CloseReason = "failure") {
        if (closed) return
        closed = true
        closers.delete(close)
        for (const reject of requests.values()) reject()
        ended(reason)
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
        const code = rejected ? "KEY" : closed ? "INTERNAL" : "SYNC"
        close()
        throw new DiagnosticError(code)
    }
    await flush()
    const emit = (value: unknown) => {
        if (closed) return
        const text = JSON.stringify(value)
        traffic?.("out", Buffer.byteLength(text))
        provider.sendStateless(text)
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
                    else reject(new DiagnosticError("GRANT"))
                })
                emit({ type: "grant", requestId, origin: config.origin, clientId, cursor })
            })
        },
    }
}

export async function diagnostic(request: Request) {
    const { environment } = await import("./environment")
    const fail = (code: DiagnosticCode, status = 503) =>
        Response.json({ code }, { status, headers: { "Cache-Control": "private, no-store" } })
    try {
        const origin = environment().origin
        if (!origin || request.headers.get("origin") !== origin) return fail("ORIGIN", 403)
        const { clientId, probe } = await request.json()
        if (probe === true) return fail(await probePublic(settings(await getIntegrationConfig("hocuspocus")).url, origin))
        if (!Number.isSafeInteger(clientId) || closers.size >= 100) return fail("GRANT", 403)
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
        setTimeout(() => link.close(), 31000).unref()
        return Response.json(await link.grant(clientId, false), { headers: { "Cache-Control": "private, no-store" } })
    } catch (error) {
        return fail(error instanceof DiagnosticError ? error.code : "CONFIG")
    }
}
