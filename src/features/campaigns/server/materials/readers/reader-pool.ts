import { Worker } from "node:worker_threads"
import { logger } from "@/lib/logger"
import { createSession } from "./session"
import { ReaderError, type ReaderResults, type ReaderTask, type WorkerMessage } from "./types"

/**
 * Leitores em `worker_thread`, um por arquivo e encerrado no fim, para que um arquivo malicioso ou enorme não trave a mesa:
 * cada tarefa tem prazo, o worker tem teto de memória e a queda dele vira falha da leitura. Se o worker não subir, a leitura
 * falha com aviso no log; ela não passa para o processo do Next, onde o prazo não conseguiria interromper nada.
 */
const TIMEOUT = { open: 120000, read: 120000, render: 60000 } as const
const inline = () => process.env.MATERIAL_READER_INLINE === "1"

export interface Reader {
    run<T extends ReaderTask>(task: T): Promise<ReaderResults[T["type"]]>
    close(): Promise<void>
}

export function createReader(signal?: AbortSignal, timeouts: Partial<typeof TIMEOUT> = {}): Reader {
    if (inline()) return createSession()
    const worker = new Worker(new URL("./reader-worker.ts", import.meta.url), { workerData: { materials: true }, resourceLimits: { maxOldGenerationSizeMb: 1024 } })
    worker.unref()
    const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>()
    let seq = 0
    let dead: ReaderError | null = null
    const stop = (error: ReaderError) => {
        if (dead) return
        dead = error
        for (const job of pending.values()) {
            clearTimeout(job.timer)
            job.reject(error)
        }
        pending.clear()
        signal?.removeEventListener("abort", abort)
        void worker.terminate()
    }
    const abort = () => stop(new ReaderError("reader"))
    signal?.addEventListener("abort", abort, { once: true })
    worker.on("message", (message: WorkerMessage) => {
        if (message.type === "ready") return
        const job = pending.get(message.seq)
        if (!job) return
        pending.delete(message.seq)
        clearTimeout(job.timer)
        if (message.type === "done") job.resolve(message.result)
        else job.reject(new ReaderError(message.code))
    })
    worker.on("error", (error) => {
        logger.error({ module: "campaign-materials", reason: (error as { code?: string }).code ?? error.name }, "Leitor de materiais encerrado.")
        stop(new ReaderError((error as { code?: string }).code === "ERR_WORKER_OUT_OF_MEMORY" ? "too-large" : "reader"))
    })
    worker.on("exit", () => stop(new ReaderError("reader")))
    return {
        run: (task) => {
            if (dead) return Promise.reject(dead)
            return new Promise((resolve, reject) => {
                const id = ++seq
                const timer = setTimeout(() => stop(new ReaderError("timeout")), timeouts[task.type] ?? TIMEOUT[task.type])
                pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer })
                worker.postMessage({ seq: id, task })
            })
        },
        close: async () => stop(new ReaderError("reader")),
    }
}
