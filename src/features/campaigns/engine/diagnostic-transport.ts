import { withBasePath } from "@/lib/base-path"
import { APP_VERSION } from "@/lib/config/version"
import { isDesktop } from "@/features/desktop/runtime"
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
    /** A última tentativa falhou, aqui ou entre o servidor e o Opex. */
    failing: boolean
}
const idle: CollectionStatus = { phase: "off", waiting: false, confirmedAt: null, lost: 0, failing: false }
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
    readonly snapshot = () => this.state
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    private set(change: Partial<CollectionStatus>) {
        this.state = { ...this.state, ...change }
        this.listeners.forEach((notify) => notify())
    }

    /** `sampleRate`: parte das aberturas da mesa que é medida. Devolve o encerramento, que envia o que sobrou. */
    start(campaignId: string, { enabled, sampleRate }: { enabled: boolean; sampleRate: number }): () => void {
        this.set(idle)
        if (!enabled) return () => {}
        if (Math.random() >= sampleRate) {
            this.set({ phase: "unsampled" })
            return () => {}
        }
        const url = withBasePath(`/api/campaigns/${encodeURIComponent(campaignId)}/table/diagnostics`),
            retries = new Set<ReturnType<typeof setTimeout>>(),
            /** Envios do servidor ao Opex que levam dados daqui. */
            pending = new Map<string, number>()
        let queue: Waiting[] = [],
            publication: string | null = null,
            over = false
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
        const lose = (entry: Waiting) => {
            queue = queue.filter((each) => each !== entry)
            this.window.lost(entry.amount)
            settle({ lost: this.state.lost + entry.amount })
        }
        const learn = (reply: CollectionReply) => {
            if (!reply.enabled || !reply.publication) return end("off")
            // Outra versão entrou no ar: o código desta página não é o dela.
            if (publication && publication !== reply.publication) return end("stale")
            publication = reply.publication
            if (reply.batch) pending.set(reply.batch, Date.now())
            let { confirmedAt } = this.state,
                missed = false
            for (const [batch, at] of pending) {
                if (reply.confirmed.includes(batch)) confirmedAt = Date.now()
                else if (reply.lost.includes(batch) || Date.now() - at > CONFIRM_MS) missed = true
                else continue
                pending.delete(batch)
            }
            settle({ phase: "on", confirmedAt, failing: !reply.available || missed })
        }
        /** `null`: vale tentar de novo. */
        const ask = async (init?: RequestInit): Promise<"done" | "refused" | null> => {
            try {
                const response = await fetch(url, { cache: "no-store", ...init })
                if (over) return "done"
                if ([401, 403, 404, 409].includes(response.status)) {
                    end(response.status === 409 ? "stale" : "off")
                    return "done"
                }
                if (response.ok) {
                    learn(((await response.json()) as { data: CollectionReply }).data)
                    return "done"
                }
                return response.status === 429 || response.status >= 500 ? null : "refused"
            } catch {
                return null
            }
        }
        const send = async (entry: Waiting, keepalive: boolean) => {
            entry.busy = true
            const result = await ask({ method: "POST", keepalive, headers: { "Content-Type": "application/json" }, body: JSON.stringify(entry.lot) })
            entry.busy = false
            if (over || !queue.includes(entry)) return
            if (result === "done") {
                queue = queue.filter((each) => each !== entry)
                return settle()
            }
            if (result === "refused" || ++entry.attempts >= ATTEMPTS) return lose(entry)
            settle({ failing: true })
            const retry = setTimeout(() => {
                retries.delete(retry)
                if (!entry.busy && queue.includes(entry)) void send(entry, false)
            }, RETRY_MS * 3 ** (entry.attempts - 1))
            retries.add(retry)
        }
        const pack = () => {
            if (!publication) return
            for (const series of lots(this.window.take(), LOT_BYTES - 512))
                queue.push({ lot: { version: 1, id: crypto.randomUUID(), publication, release: APP_VERSION, series: series as Lot["series"] }, at: Date.now(), attempts: 0, busy: false, amount: amountsOf(series) })
            for (const entry of [...queue]) if (!entry.busy && Date.now() - entry.at > VALID_MS) lose(entry)
            while (queue.length > WAITING) lose(queue[0])
        }
        const flush = (keepalive = false) => {
            pack()
            const ready = queue.filter(({ busy, attempts }) => !busy && (keepalive || !attempts))
            for (const entry of ready) void send(entry, keepalive)
            return ready.length
        }
        const hello = async () => {
            if ((await ask()) !== "done" && !over) settle({ failing: true })
        }
        const timer = setInterval(() => {
            // Sem saber se há coleta, ou só à espera da confirmação, basta perguntar.
            if (!publication || (!flush() && pending.size)) void hello()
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
