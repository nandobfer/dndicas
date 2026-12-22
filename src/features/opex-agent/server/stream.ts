import type { OpexStreamLine } from "../types"
import { abortTurn, liveJournalRefsOf, liveMessageOf, subscribeSession } from "./hub"
import type { OpexJournalRefs } from "./journal-refs"
import { loadSession } from "./sessions"
import type { OpexServerScope } from "./scope"

const PING_MS = 15_000

/**
 * Diário da campanha (DND-102): nada sai sem conferir de novo as fontes da resposta em andamento. As
 * linhas esperam numa fila e cada conferência cobre tudo o que chegou até ali, então há no máximo uma por vez. Fonte
 * perdida: o cliente recebe um retrato vazio e o turno é interrompido. Usuário desativado: a conexão fecha.
 */
function guardJournal(sessionId: string, scope: OpexServerScope, write: (line: OpexStreamLine) => void, close: () => void): (line: OpexStreamLine) => void {
    let queue: { line: OpexStreamLine; refs: OpexJournalRefs | null }[] = []
    let running = false
    let withheld = false
    // Quem simula o usuário não vê o diário dele, mas também não interrompe a resposta.
    const simulated = scope.kind === "user" && Boolean(scope.actor.realUserId) && scope.actor.realUserId !== scope.actor.id
    const pump = async () => {
        if (running) return
        running = true
        try {
            const { checkJournalDelivery, JOURNAL_SOURCE_LOST } = await import("@/features/campaigns/server/journal/agent-refs")
            while (queue.length) {
                // Um turno por vez: as fontes de um não valem para as linhas do outro.
                const refs = queue[0]!.refs
                const end = queue.findIndex((item) => item.refs !== refs)
                const batch = end < 0 ? queue : queue.slice(0, end)
                queue = end < 0 ? [] : queue.slice(end)
                const access = await checkJournalDelivery(scope, refs)
                if (access !== "ok" && !simulated && refs && liveJournalRefsOf(sessionId) === refs) abortTurn(sessionId, JOURNAL_SOURCE_LOST)
                if (access === "denied") return close()
                if (access === "lost") {
                    withheld = true
                    write({ type: "snapshot", status: "running", live: null })
                    continue
                }
                for (const { line } of batch) {
                    if (line.type === "turn-start" || line.type === "turn-end") withheld = false
                    if (!withheld || line.type === "ping") write(line)
                }
            }
        } catch {
            // Sem conseguir conferir, nada é entregue: o cliente reconecta.
            close()
        } finally {
            running = false
        }
    }
    return (line) => {
        queue.push({ line, refs: liveJournalRefsOf(sessionId) })
        void pump()
    }
}

/**
 * Stream NDJSON da sessão: `snapshot` (situação + resposta em andamento) e as linhas ao vivo, com
 * `ping` a cada 15 s. Reconectar recomeça pelo `snapshot`, então nada se perde no meio do turno.
 */
export async function openSessionStream(sessionId: string, signal: AbortSignal, scope: OpexServerScope): Promise<Response> {
    const session = await loadSession(sessionId, scope)
    const encoder = new TextEncoder()
    let cleanup = () => {}
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            let open = true
            const write = (line: OpexStreamLine) => {
                if (!open) return
                try {
                    controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
                } catch {
                    open = false
                }
            }
            const send = scope.kind === "user" ? guardJournal(sessionId, scope, write, () => cleanup()) : write
            // Assina antes do retrato: nenhuma linha fica entre os dois.
            const unsubscribe = subscribeSession(sessionId, send)
            const live = liveMessageOf(sessionId)
            send({ type: "snapshot", status: live ? "running" : session.status === "running" ? "idle" : session.status, live })
            const ping = setInterval(() => send({ type: "ping" }), PING_MS)
            ping.unref?.()
            cleanup = () => {
                if (!open) return
                open = false
                clearInterval(ping)
                unsubscribe()
                try {
                    controller.close()
                } catch {
                    // já fechado
                }
            }
            signal.addEventListener("abort", cleanup, { once: true })
        },
        cancel() {
            cleanup()
        },
    })
    return new Response(stream, {
        headers: {
            "Content-Type": "application/x-ndjson; charset=utf-8",
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    })
}
