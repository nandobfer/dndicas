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
/** Pedido sem resposta neste tempo é abandonado. */
const ATTEMPT_MS = 20_000

export const platformOf = (): Platform => (isDesktop() ? "desktop" : window.matchMedia?.("(display-mode: standalone)")?.matches ? "pwa" : "browser")

export type CollectionStatus = {
    /** `off`: este ambiente não coleta agora, ou a pessoa pediu para não ser medida. `unsampled`: fora do sorteio. `stale`: a página é de outra versão. `resampled`: o servidor não aceita mais a taxa com que ela foi sorteada. */
    phase: "off" | "unsampled" | "checking" | "on" | "stale" | "resampled"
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
/** `unsure`: uma tentativa ficou sem resposta, e o servidor pode ter somado o lote. */
type Waiting = { lot: Lot; at: number; attempts: number; busy: boolean; unsure: boolean; amount: number; cut: AbortController }

type Answer = "done" | "refused" | "again" | null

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
    /** Telemetria desligada na página: para de medir e de enviar, mas ainda espera o desfecho do que já saiu. */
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
            /** Esta página não mede mais: só falta saber o que houve com o que já saiu. */
            closing = false,
            closed: "off" | "resampled" = "off",
            /** Desligada no servidor: nada é medido nem enviado, e a consulta por minuto diz quando ela volta. */
            paused = false,
            over = false,
            generation: string | null = null,
            period: number | null = null,
            /** Pedidos feitos, e o mais novo já respondido: a resposta atrasada de um anterior não muda a situação. */
            asks = 0,
            heard = 0
        this.set({ phase: "checking" })
        this.window.open(platformOf())

        const settle = (change: Partial<CollectionStatus> = {}) => this.set({ ...change, waiting: queue.length + pending.size > 0 })
        const end = (phase: "off" | "stale" | "resampled") => {
            over = true
            this.window.close()
            for (const { cut } of queue) cut.abort()
            queue = []
            pending.clear()
            release()
            settle({ phase })
        }
        /** Perdas antes do servidor: ele só sabe delas por aqui. */
        const miss = (amount: number) => {
            if (!amount) return
            this.window.lost(amount)
            settle({ lost: this.state.lost + amount })
        }
        /** Desiste de lotes. Só é perda certa o que o servidor não pode ter somado. */
        const lose = (entries: readonly Waiting[]) => {
            const gone = entries.filter((each) => queue.includes(each))
            if (!gone.length) return
            queue = queue.filter((each) => !gone.includes(each))
            let lost = 0,
                unknown = 0
            for (const { busy, unsure, amount, cut } of gone) {
                if (busy || unsure) unknown += amount
                else lost += amount
                cut.abort()
            }
            settle({ unknown: this.state.unknown + unknown })
            miss(lost)
        }
        const forsake = () => {
            const unknown = [...pending.values()].reduce((sum, { amount }) => sum + amount, this.state.unknown)
            pending.clear()
            settle({ unknown })
        }
        /** A página não pode mais enviar: nada do que falta sair vai entrar, e do que já saiu não haverá notícia. */
        const cease = (phase: "off" | "stale") => {
            if (answered) miss(this.window.expire(-Infinity))
            lose(queue)
            forsake()
            end(phase)
        }
        /** DNT ou GPC, conferidos antes de cada pedido: ligados no meio da mesa, o que falta enviar é apagado. */
        const allowed = () => {
            if (over) return false
            if (!optedOut()) return true
            end("off")
            return false
        }
        const finish = () => {
            if (!over && closing && !queue.length && !pending.size) end(closed)
        }
        /** Para de medir e desiste do que não está no ar. `known`: a coleta já esteve ligada, e o que foi medido até aqui era para ir. */
        const rest = (known: boolean) => {
            if (known) miss(this.window.expire(-Infinity))
            this.window.close()
            lose(queue.filter(({ busy }) => !busy))
            settle({ phase: closed })
        }
        this.halting = () => {
            if (over || closing) return
            closing = true
            if (!paused) rest(answered)
            finish()
        }
        const learn = (reply: CollectionReply, asked: number, received: number, turn: number, entry?: Waiting) => {
            // Outra versão está no ar: o código desta página não é o dela. Sem publicação, ninguém mais responde pelos envios.
            if (reply.publication !== publication) return cease(reply.enabled ? "stale" : "off")
            const fresh = turn > heard,
                known = answered
            if (fresh) heard = turn
            this.window.sync(reply.now, asked, received)
            answered = true
            // O servidor reiniciou: o novo não sabe dos envios do anterior.
            if (fresh && reply.generation !== generation) {
                forsake()
                generation = reply.generation
            }
            let { confirmedAt, lost, unknown } = this.state,
                missed = false
            // Quem já saiu da fila já foi contado.
            if (entry && queue.includes(entry)) {
                queue = queue.filter((each) => each !== entry)
                if (reply.result === "refused") lost += entry.amount
                else if (reply.result === "unknown") unknown += entry.amount
                else {
                    // O que o servidor não aceitou, ou o Opex recusou depois, ele mesmo já contou.
                    lost += reply.discarded
                    if (reply.generation !== generation) unknown += reply.accepted
                    else if (reply.batch && reply.accepted) pending.set(reply.batch, { at: Date.now(), amount: (pending.get(reply.batch)?.amount ?? 0) + reply.accepted })
                }
            }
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
            settle({ confirmedAt, lost, unknown, failing: fresh ? !reply.available || missed : this.state.failing || missed })
            if (fresh && !closing) {
                const resampled = reply.enabled && !reply.rates.includes(sampleRate)
                if (resampled) {
                    closing = true
                    closed = "resampled"
                }
                if (resampled || !reply.enabled) {
                    if (!paused) rest(known)
                    paused = true
                } else if (paused) {
                    this.window.open(platformOf())
                    paused = false
                } else if (reply.period !== period) {
                    // Houve uma pausa que esta página não viu. Não vai nem como perda: o servidor não deve saber do que se fez nela.
                    const gone = this.window.expire(known ? -Infinity : reply.now - (reply.period ?? reply.now))
                    settle({ lost: this.state.lost + gone })
                }
                period = reply.period
                settle({ phase: paused ? closed : "on" })
            }
            finish()
        }
        /** `again`: o servidor não olhou o lote. `null`: não dá para saber. Nos dois, vale tentar de novo. */
        const ask = async (entry?: Waiting, keepalive = false): Promise<Answer> => {
            if (!allowed()) return "done"
            const cut = new AbortController()
            if (entry) entry.cut = cut
            let limit: ReturnType<typeof setTimeout> | undefined
            const late = new Promise<null>((resolve) => {
                limit = setTimeout(() => {
                    resolve(null)
                    cut.abort()
                }, ATTEMPT_MS)
                retries.add(limit)
            })
            try {
                return await Promise.race([exchange(cut.signal, entry, keepalive), late])
            } finally {
                clearTimeout(limit)
                retries.delete(limit!)
            }
        }
        const exchange = async (signal: AbortSignal, entry: Waiting | undefined, keepalive: boolean): Promise<Answer> => {
            const asked = Date.now(),
                turn = ++asks,
                init: RequestInit | undefined = entry && { method: "POST", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry.lot) }
            const gone = () => over || signal.aborted
            try {
                const response = await fetch(url, { cache: "no-store", signal, ...init }),
                    received = Date.now()
                if (gone()) return "done"
                if ([401, 403, 404, 409].includes(response.status)) {
                    const { code } = ((await response.json().catch(() => null)) ?? {}) as { code?: unknown }
                    if (gone()) return "done"
                    // Só este lote foi recusado.
                    if (code === "DIAGNOSTICS_CONFLICT") return "refused"
                    if (entry) entry.busy = false
                    cease(code === "DIAGNOSTICS_STALE" ? "stale" : "off")
                    return "done"
                }
                if (response.ok) {
                    const { data } = (await response.json()) as { data: CollectionReply }
                    if (gone()) return "done"
                    if (entry) entry.busy = false
                    learn(data, asked, received, turn, entry)
                    return "done"
                }
                return response.status === 429 ? "again" : response.status >= 500 ? null : "refused"
            } catch {
                return null
            }
        }
        const send = async (entry: Waiting, keepalive: boolean) => {
            entry.busy = true
            const result = await ask(entry, keepalive)
            entry.busy = false
            if (over || !queue.includes(entry)) return
            if (result === null) entry.unsure = true
            if (result === "refused" || closing || paused || ++entry.attempts >= ATTEMPTS) {
                lose([entry])
                return finish()
            }
            settle({ failing: true })
            const retry = setTimeout(() => {
                retries.delete(retry)
                if (!entry.busy && queue.includes(entry)) void send(entry, false)
            }, RETRY_MS * 3 ** (entry.attempts - 1))
            retries.add(retry)
        }
        const pack = () => {
            if (!generation || period === null) return miss(this.window.expire(VALID_MS))
            miss(this.window.doubts())
            for (const { window, series: all } of this.window.take())
                for (const series of lots(all, LOT_BYTES - 512))
                    queue.push({ lot: { version: 1, id: crypto.randomUUID(), publication, generation, period, release: APP_VERSION, sampling: sampleRate, window, series: series as Lot["series"] }, at: Date.now(), attempts: 0, busy: false, unsure: false, amount: amountsOf(series), cut: new AbortController() })
            lose(queue.filter(({ busy, at }) => !busy && Date.now() - at > VALID_MS))
            lose(queue.slice(0, Math.max(0, queue.length - WAITING)))
        }
        const flush = (keepalive = false) => {
            if (!allowed() || paused) return 0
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
                forsake()
                return end(closed)
            }
            // Sem saber se há coleta, com ela pausada ou só à espera da confirmação, basta perguntar.
            if ((!flush() && pending.size) || !answered || closing || paused) void hello()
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
