import { withBasePath } from "@/lib/base-path"
import { APP_VERSION } from "@/lib/config/version"
import { isDesktop } from "@/features/desktop/runtime"
import { optedOut } from "@/features/telemetry/opt-out"
import { amountsOf, type Series } from "@/features/telemetry/series"
import type { Platform } from "./diagnostic-catalog"
import { LOT_BYTES, type CollectionReply, type Lot } from "./diagnostic-contract"
import { DiagnosticWindow } from "./diagnostic-windows"

const EVERY_MS = 60_000
/** Lotes à espera. O mais antigo cede o lugar, e o que passa da validade não é mais enviado. */
const WAITING = 8
const VALID_MS = 5 * 60_000
const ATTEMPTS = 3
const RETRY_MS = 5_000
/** Confirmação que não veio neste tempo não é mais esperada. */
const CONFIRM_MS = 20 * 60_000
/** Com a coleta desligada, um envio sem resposta do servidor segura o encerramento só por este tempo. */
const CLOSE_MS = 60_000

export const platformOf = (): Platform => (isDesktop() ? "desktop" : window.matchMedia?.("(display-mode: standalone)")?.matches ? "pwa" : "browser")

export type CollectionStatus = {
    /** `off`: este ambiente não coleta, ou a pessoa pediu para não ser medida. `unsampled`: fora do sorteio. `stale`: a página é de outra versão. */
    phase: "off" | "unsampled" | "checking" | "on" | "stale"
    /** Há dados sem confirmação do Opex. */
    waiting: boolean
    /** Última confirmação de dados deste aparelho. */
    confirmedAt: number | null
    /** Medições que não chegaram. */
    lost: number
    /** Medições enviadas que ficaram sem resposta: podem ter chegado ou não. */
    unknown: number
    /** A última tentativa falhou, aqui ou entre o servidor e o Opex. */
    failing: boolean
}
const idle: CollectionStatus = { phase: "off", waiting: false, confirmedAt: null, lost: 0, unknown: 0, failing: false }
type Waiting = { lot: Lot; at: number; attempts: number; busy: boolean; amount: number }

/** Separa as séries em lotes que cabem no limite. */
function lots(series: readonly Series[], room: number) {
    const all: Series[][] = []
    let size = Infinity
    for (const each of series) {
        const bytes = JSON.stringify(each).length + 1
        if (size + bytes > room || all.at(-1)!.length >= 200) {
            all.push([])
            size = 0
        }
        all.at(-1)!.push(each)
        size += bytes
    }
    return all
}

/** Leva os agregados da mesa ao servidor do Dndicas, uma vez por minuto de uso. Nada é gravado neste aparelho. */
export class DiagnosticCollection {
    readonly window = new DiagnosticWindow()
    private state = idle
    private readonly listeners = new Set<() => void>()
    private halting = () => {}
    /** Coleta desligada: para de medir e de enviar, mas ainda espera o desfecho do que já saiu. */
    readonly halt = () => this.halting()
    readonly snapshot = () => this.state
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    private set(change: Partial<CollectionStatus>) {
        this.state = { ...this.state, ...change }
        this.listeners.forEach((notify) => notify())
    }

    /**
     * `publication`: a que serviu esta página, e não a que responder primeiro. `sampleRate`: parte das aberturas da mesa que é medida.
     * Devolve o encerramento, que envia o que sobrou.
     */
    start(campaignId: string, { enabled, sampleRate, publication }: { enabled: boolean; sampleRate: number; publication: string | null }): () => void {
        this.set(idle)
        this.halting = () => {}
        if (!enabled || !publication || optedOut()) return () => {}
        if (Math.random() >= sampleRate) {
            this.set({ phase: "unsampled" })
            return () => {}
        }
        const url = withBasePath(`/api/campaigns/${encodeURIComponent(campaignId)}/table/diagnostics`),
            retries = new Set<ReturnType<typeof setTimeout>>(),
            /** Envios do servidor ao Opex que levam dados daqui. */
            pending = new Map<string, { at: number; amount: number }>()
        let queue: Waiting[] = [],
            answered = false,
            /** A coleta foi desligada: só falta saber o que houve com o que já saiu. */
            closing = false,
            over = false
        const cut = new AbortController()
        this.set({ phase: "checking" })
        this.window.open(platformOf())

        const settle = (change: Partial<CollectionStatus> = {}) => this.set({ ...change, waiting: queue.length + pending.size > 0 })
        const end = (phase: "off" | "stale") => {
            over = true
            this.window.close()
            queue = []
            pending.clear()
            release()
            settle({ phase })
        }
        /** A página não pode mais enviar: nada do que falta sair vai entrar, e do que já saiu não haverá notícia. */
        const cease = (phase: "off" | "stale") => {
            const lost = this.state.lost + this.window.expire(-Infinity) + queue.reduce((sum, { amount }) => sum + amount, 0),
                unknown = this.state.unknown + [...pending.values()].reduce((sum, { amount }) => sum + amount, 0)
            end(phase)
            this.set({ lost, unknown })
        }
        /** DNT ou GPC, conferidos antes de cada pedido: ligados no meio da mesa, o que falta enviar é apagado. */
        const allowed = () => {
            if (over) return false
            if (!optedOut()) return true
            cut.abort()
            end("off")
            return false
        }
        const halt = () => {
            if (over || closing) return
            closing = true
            this.window.close()
            queue = queue.filter(({ busy }) => busy)
            settle({ phase: "off" })
            if (!queue.length && !pending.size) return end("off")
            if (!queue.length) return
            const limit = setTimeout(() => {
                retries.delete(limit)
                if (!queue.length) return
                const unknown = this.state.unknown + queue.reduce((sum, { amount }) => sum + amount, 0)
                queue = []
                cut.abort()
                settle({ unknown })
                if (!pending.size) end("off")
            }, CLOSE_MS)
            retries.add(limit)
        }
        this.halting = halt
        /** Perdas antes do servidor: ele só sabe delas por aqui. */
        const miss = (amount: number) => {
            if (!amount) return
            this.window.lost(amount)
            settle({ lost: this.state.lost + amount })
        }
        const lose = (entry: Waiting) => {
            queue = queue.filter((each) => each !== entry)
            miss(entry.amount)
        }
        const learn = (reply: CollectionReply, asked: number, received: number) => {
            // Outra versão está no ar: o código desta página não é o dela. Sem publicação, ninguém mais responde pelos envios.
            if (reply.publication !== publication) return cease(reply.enabled ? "stale" : "off")
            this.window.sync(reply.now, asked, received)
            answered = true
            if (reply.batch && reply.accepted) pending.set(reply.batch, { at: Date.now(), amount: (pending.get(reply.batch)?.amount ?? 0) + reply.accepted })
            let { confirmedAt, lost, unknown } = this.state,
                missed = false
            // O que o servidor não aceitou, ou o Opex recusou depois, ele mesmo já contou.
            lost += reply.discarded
            for (const [batch, { at, amount }] of pending) {
                if (reply.confirmed.includes(batch)) confirmedAt = Date.now()
                else if (reply.lost.includes(batch)) {
                    lost += amount
                    missed = true
                } else if (Date.now() - at > CONFIRM_MS) {
                    unknown += amount
                    missed = true
                } else continue
                pending.delete(batch)
            }
            settle({ phase: closing ? "off" : "on", confirmedAt, lost, unknown, failing: !reply.available || missed })
            if (!reply.enabled) halt()
            if (closing && !queue.length && !pending.size) end("off")
        }
        /** `null`: vale tentar de novo. */
        const ask = async (init?: RequestInit): Promise<"done" | "refused" | null> => {
            if (!allowed()) return "done"
            const asked = Date.now()
            try {
                const response = await fetch(url, { cache: "no-store", ...init }),
                    received = Date.now()
                if (over || init?.signal?.aborted) return "done"
                if ([401, 403, 404, 409].includes(response.status)) {
                    const { code } = ((await response.json().catch(() => null)) ?? {}) as { code?: unknown }
                    if (over || init?.signal?.aborted) return "done"
                    // Só este lote foi recusado.
                    if (code === "DIAGNOSTICS_CONFLICT") return "refused"
                    cease(code === "DIAGNOSTICS_STALE" ? "stale" : "off")
                    return "done"
                }
                if (response.ok) {
                    const { data } = (await response.json()) as { data: CollectionReply }
                    if (!over && !init?.signal?.aborted) learn(data, asked, received)
                    return "done"
                }
                return response.status === 429 || response.status >= 500 ? null : "refused"
            } catch {
                return null
            }
        }
        const send = async (entry: Waiting, keepalive: boolean) => {
            entry.busy = true
            const result = await ask({ method: "POST", keepalive, signal: cut.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry.lot) })
            entry.busy = false
            if (over || !queue.includes(entry)) return
            if (result === "done") {
                queue = queue.filter((each) => each !== entry)
                return settle()
            }
            if (result === "refused" || closing || ++entry.attempts >= ATTEMPTS) return lose(entry)
            settle({ failing: true })
            const retry = setTimeout(() => {
                retries.delete(retry)
                if (!entry.busy && queue.includes(entry)) void send(entry, false)
            }, RETRY_MS * 3 ** (entry.attempts - 1))
            retries.add(retry)
        }
        const pack = () => {
            if (!answered) return miss(this.window.expire(VALID_MS))
            miss(this.window.doubts())
            for (const { window, series: all } of this.window.take())
                for (const series of lots(all, LOT_BYTES - 512))
                    queue.push({ lot: { version: 1, id: crypto.randomUUID(), publication, release: APP_VERSION, sampling: sampleRate, window, series: series as Lot["series"] }, at: Date.now(), attempts: 0, busy: false, amount: amountsOf(series) })
            for (const entry of [...queue]) if (!entry.busy && Date.now() - entry.at > VALID_MS) lose(entry)
            while (queue.length > WAITING) lose(queue[0])
        }
        const flush = (keepalive = false) => {
            if (!allowed()) return 0
            pack()
            const ready = queue.filter(({ busy, attempts }) => !busy && (keepalive || !attempts))
            for (const entry of ready) void send(entry, keepalive)
            return ready.length
        }
        const hello = async () => {
            if ((await ask()) !== "done" && !over) settle({ failing: true })
        }
        const timer = setInterval(() => {
            if (!allowed()) return
            if (closing && !queue.length && [...pending.values()].every(({ at }) => Date.now() - at > CONFIRM_MS)) {
                settle({ unknown: [...pending.values()].reduce((sum, { amount }) => sum + amount, this.state.unknown) })
                return end("off")
            }
            // Sem saber se há coleta, ou só à espera da confirmação, basta perguntar.
            if ((!flush() && pending.size) || !answered || closing) void hello()
        }, EVERY_MS)
        const hidden = () => document.hidden && void flush(true),
            leave = () => void flush(true)
        document.addEventListener("visibilitychange", hidden)
        window.addEventListener("pagehide", leave)
        const release = () => {
            clearInterval(timer)
            retries.forEach(clearTimeout)
            document.removeEventListener("visibilitychange", hidden)
            window.removeEventListener("pagehide", leave)
        }
        void hello()
        return () => {
            if (over) return
            flush(true)
            over = true
            release()
            this.window.close()
            this.set(idle)
        }
    }
}
