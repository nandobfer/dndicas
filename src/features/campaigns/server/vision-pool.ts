import { Worker } from "node:worker_threads"
import { availableParallelism } from "node:os"
import { logger } from "@/lib/logger"
import type { RasterImage } from "./vision-raster"
import { runVisionTask, type VisionResult, type VisionTask, type WorkerReply, type WorkerRequest } from "./vision-worker"

/** Prévia de luz passa na frente dos blocos da reconstrução. */
export type VisionPriority = "preview" | "tiles"
export type VisionRun<T extends VisionResult = VisionResult> = { result: T; queueMs: number; mode: "worker" | "process" }
type Job = {
    task: VisionTask
    transfer: ArrayBuffer[]
    enqueued: number
    resolve(run: VisionRun): void
    reject(error: Error): void
}
type Slot = { worker: Worker; online: boolean; loaded: string[]; job?: Job & { seq: number; timer: ReturnType<typeof setTimeout> } }
export type VisionPoolOptions = { size?: number; timeoutMs?: number; imagesPerWorker?: number }

/** Tempo máximo de uma tarefa: passado o limite, o worker é encerrado e recriado. */
export const VISION_TASK_TIMEOUT_MS = 20000
/** Snapshots de mapa mantidos por worker; o mais antigo sai e volta a ser enviado se for pedido. */
export const VISION_IMAGES_PER_WORKER = 8
/** Workers padrão: até 2, deixando ao menos um núcleo para o Next. `VISION_POOL_SIZE` sobrescreve (0 = no processo). */
export function defaultVisionPoolSize() {
    const configured = Number(process.env.VISION_POOL_SIZE)
    if (process.env.VISION_POOL_SIZE !== undefined && Number.isInteger(configured) && configured >= 0) return configured
    return Math.max(1, Math.min(2, availableParallelism() - 1))
}

function createPool({ size = defaultVisionPoolSize(), timeoutMs = VISION_TASK_TIMEOUT_MS, imagesPerWorker = VISION_IMAGES_PER_WORKER }: VisionPoolOptions) {
    const images = new Map<string, RasterImage>(),
        ids = new WeakMap<object, string>(),
        previews: Job[] = [],
        tiles: Job[] = [],
        slots: Slot[] = []
    let inline = size <= 0,
        failures = 0,
        started = false,
        seq = 0,
        counter = 0

    function fallback(error: unknown) {
        if (inline) return
        inline = true
        logger.error({ module: "campaign-vision", err: error }, "campaign.vision.worker-unavailable")
        for (const slot of slots.splice(0)) {
            if (slot.job) {
                clearTimeout(slot.job.timer)
                queue(slot.job).unshift(slot.job)
            }
            void slot.worker.terminate()
        }
        for (const job of [...previews.splice(0), ...tiles.splice(0)]) runLocal(job)
    }
    function spawn() {
        let worker: Worker
        try {
            worker = new Worker(new URL("./vision-worker.ts", import.meta.url), { workerData: { vision: true } })
        } catch (error) {
            return fallback(error)
        }
        worker.unref()
        const slot: Slot = { worker, online: false, loaded: [] }
        slots.push(slot)
        worker.on("online", () => {
            slot.online = true
            failures = 0
        })
        worker.on("message", (reply: WorkerReply) => {
            const job = slot.job
            if (!job || job.seq !== reply.seq) return
            clearTimeout(job.timer)
            slot.job = undefined
            if (reply.type === "done") job.resolve({ result: reply.result, queueMs: 0, mode: "worker" })
            else job.reject(Error(reply.message))
            dispatch()
        })
        const lost = (error: unknown) => {
            const index = slots.indexOf(slot)
            if (index < 0) return
            slots.splice(index, 1)
            const job = slot.job
            slot.job = undefined
            if (job) clearTimeout(job.timer)
            void worker.terminate()
            // Um worker que cai antes de subir não chegou a rodar a tarefa: ela volta para a fila. Duas
            // quedas seguidas assim indicam ambiente sem suporte, e a sala segue no processo.
            if (!slot.online) {
                if (job) queue(job).unshift(job)
                if (++failures >= 2) return fallback(error)
            } else job?.reject(error instanceof Error ? error : Error("worker encerrado"))
            spawn()
            dispatch()
        }
        worker.on("error", lost)
        worker.on("exit", (code) => lost(Error(`worker encerrado (${code})`)))
    }
    const queue = (job: Job) => (job.task.kind === "preview" ? previews : tiles)
    function start() {
        if (started || inline) return
        started = true
        for (let i = 0; i < size && !inline; i++) spawn()
    }
    function load(slot: Slot, id: string) {
        const at = slot.loaded.indexOf(id)
        if (at >= 0) {
            slot.loaded.splice(at, 1)
            slot.loaded.push(id)
            return
        }
        const image = images.get(id)!
        const message: WorkerRequest = { type: "image", id, data: image.data, width: image.info.width, height: image.info.height }
        slot.worker.postMessage(message)
        slot.loaded.push(id)
        while (slot.loaded.length > imagesPerWorker) slot.worker.postMessage({ type: "forget", id: slot.loaded.shift()! } satisfies WorkerRequest)
    }
    function dispatch() {
        if (inline) return
        for (const slot of slots) {
            if (slot.job) continue
            const job = previews.shift() ?? tiles.shift()
            if (!job) return
            if (!images.has(job.task.image)) {
                job.reject(Error("imagem liberada"))
                continue
            }
            load(slot, job.task.image)
            const queued = performance.now() - job.enqueued
            const id = ++seq
            const timer = setTimeout(() => {
                if (slot.job?.seq !== id) return
                slot.job = undefined
                job.reject(Error("tempo esgotado na rasterização"))
                const index = slots.indexOf(slot)
                if (index >= 0) slots.splice(index, 1)
                void slot.worker.terminate()
                spawn()
                dispatch()
            }, timeoutMs)
            timer.unref?.()
            slot.job = {
                ...job,
                seq: id,
                timer,
                resolve: (run) => job.resolve({ ...run, queueMs: queued }),
            }
            slot.worker.postMessage({ type: "task", seq: id, task: job.task } satisfies WorkerRequest, job.transfer)
        }
    }
    function runLocal(job: Job) {
        const image = images.get(job.task.image)
        if (!image) return job.reject(Error("imagem liberada"))
        const queueMs = performance.now() - job.enqueued
        runVisionTask(job.task, image).then(
            (result) => job.resolve({ result, queueMs, mode: "process" }),
            (error: unknown) => job.reject(error instanceof Error ? error : Error("falha")),
        )
    }
    return {
        /** Registra o snapshot uma vez, em memória compartilhada entre a sala e os workers. */
        register(image: RasterImage) {
            const known = ids.get(image)
            if (known && images.has(known)) return known
            if (!(image.data.buffer instanceof SharedArrayBuffer)) Object.assign(image, { data: shared(image.data) })
            const id = `${++counter}`
            images.set(id, image)
            ids.set(image, id)
            return id
        },
        release(id: string) {
            if (!images.delete(id)) return
            for (const slot of slots) {
                const at = slot.loaded.indexOf(id)
                if (at < 0) continue
                slot.loaded.splice(at, 1)
                slot.worker.postMessage({ type: "forget", id } satisfies WorkerRequest)
            }
        },
        run<T extends VisionResult>(task: VisionTask, priority: VisionPriority, transfer: ArrayBuffer[] = []) {
            return new Promise<VisionRun<T>>((resolve, reject) => {
                const job: Job = { task, transfer, enqueued: performance.now(), resolve: resolve as Job["resolve"], reject }
                start()
                if (inline) return runLocal(job)
                ;(priority === "preview" ? previews : tiles).push(job)
                if (!slots.length && !inline) spawn()
                dispatch()
            })
        },
        get mode() {
            return inline ? ("process" as const) : ("worker" as const)
        },
        async close() {
            inline = true
            for (const job of [...previews.splice(0), ...tiles.splice(0)]) job.reject(Error("pool encerrado"))
            await Promise.all(
                slots.splice(0).map((slot) => {
                    if (slot.job) {
                        clearTimeout(slot.job.timer)
                        slot.job.reject(Error("pool encerrado"))
                    }
                    return slot.worker.terminate()
                }),
            )
        },
    }
}
/** Copia os pixels uma única vez para memória compartilhada, sem duplicar por worker. */
export function shared(data: Uint8Array) {
    const buffer = new SharedArrayBuffer(data.byteLength),
        view = Buffer.from(buffer)
    view.set(data)
    return view
}
export type VisionPool = ReturnType<typeof createPool>
const global = globalThis as typeof globalThis & { __campaignVisionPool?: VisionPool }
/** Pool único do processo, criado no primeiro uso. */
export function visionPool() {
    return (global.__campaignVisionPool ??= createPool({}))
}
/** Recria o pool com outras opções (testes, ajuste de capacidade). */
export async function configureVisionPool(options: VisionPoolOptions) {
    const previous = global.__campaignVisionPool
    global.__campaignVisionPool = createPool(options)
    await previous?.close()
    return global.__campaignVisionPool
}
