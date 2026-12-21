import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { EventEmitter } from "node:events"
import { configureVisionPool } from "@/features/campaigns/server/vision-pool"
import type { VisionTask, WorkerRequest } from "@/features/campaigns/server/vision-worker"
import { logger } from "@/lib/logger"

type Fake = EventEmitter & { postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; sent(): WorkerRequest[] }
const workers = vi.hoisted(() => [] as Fake[])
vi.mock("node:worker_threads", async () => {
    const { EventEmitter } = await import("node:events")
    class Worker extends EventEmitter {
        postMessage = vi.fn()
        terminate = vi.fn(async () => 0)
        unref() {}
        constructor() {
            super()
            workers.push(this as unknown as Fake)
        }
        sent() {
            return this.postMessage.mock.calls.map(([m]) => m)
        }
    }
    return { Worker, isMainThread: true, parentPort: null, workerData: null }
})
const local = vi.hoisted(() => vi.fn(async () => ({ kind: "tiles", tiles: ["local"], rasterMs: 1, encodeMs: 1 })))
vi.mock("@/features/campaigns/server/vision-worker", () => ({ runVisionTask: local }))
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }))

const image = () => ({ data: new Uint8Array(12), info: { width: 2, height: 2 } })
const scene = { base: 1, tone: [1, 1, 1], observers: [], lights: [] }
const tiles = (id: string): VisionTask => ({ kind: "tiles", image: id, scene, rects: [[0, 0, 2, 2]], prepared: [undefined] })
const preview = (id: string): VisionTask => ({ kind: "preview", image: id, scene, next: scene, rect: [0, 0, 2, 2], step: 2 })
const tasks = (w: Fake) => w.sent().filter((m) => m.type === "task") as Extract<WorkerRequest, { type: "task" }>[]
function reply(w: Fake, kind: "tiles" | "preview" = "tiles") {
    const seq = tasks(w).at(-1)!.seq
    w.emit("message", {
        type: "done",
        seq,
        result: kind === "tiles" ? { kind, tiles: ["ok"], rasterMs: 2, encodeMs: 3 } : { kind, region: null, pixels: 1, rasterMs: 2, encodeMs: 0 },
    })
}
beforeEach(() => {
    workers.length = 0
})
afterEach(async () => {
    await configureVisionPool({ size: 0 })
    vi.useRealTimers()
})

it("põe a prévia de luz na frente dos blocos e registra a imagem uma vez por worker", async () => {
    const pool = await configureVisionPool({ size: 1 })
    const id = pool.register(image())
    expect(pool.register(image())).not.toBe(id)
    const first = pool.run(tiles(id), "tiles")
    const second = pool.run(tiles(id), "tiles")
    const light = pool.run(preview(id), "preview")
    const [w] = workers
    w.emit("message", { type: "ready" })
    expect(tasks(w).map((t) => t.task.kind)).toEqual(["tiles"])
    reply(w)
    expect((await first).result).toMatchObject({ tiles: ["ok"] })
    expect(tasks(w).map((t) => t.task.kind)).toEqual(["tiles", "preview"])
    reply(w, "preview")
    expect(await light).toMatchObject({ mode: "worker" })
    reply(w)
    await second
    expect(w.sent().filter((m) => m.type === "image")).toHaveLength(1)
    const loaded = w.sent().find((m) => m.type === "image") as Extract<WorkerRequest, { type: "image" }>
    expect(loaded.data.buffer).toBeInstanceOf(SharedArrayBuffer)
    pool.release(id)
    expect(w.sent().at(-1)).toEqual({ type: "forget", id })
    await expect(pool.run(tiles(id), "tiles")).rejects.toThrow("imagem liberada")
})

it("encerra o worker que estoura o tempo, rejeita a tarefa e segue com um novo", async () => {
    vi.useFakeTimers()
    const pool = await configureVisionPool({ size: 1, timeoutMs: 50 })
    const id = pool.register(image())
    const stuck = pool.run(tiles(id), "tiles")
    workers[0].emit("message", { type: "ready" })
    const failed = expect(stuck).rejects.toThrow("tempo esgotado")
    await vi.advanceTimersByTimeAsync(60)
    await failed
    expect(workers[0].terminate).toHaveBeenCalled()
    expect(workers).toHaveLength(2)
    const next = pool.run(tiles(id), "tiles")
    workers[1].emit("message", { type: "ready" })
    reply(workers[1])
    expect((await next).result).toMatchObject({ tiles: ["ok"] })
    // O snapshot é reenviado ao worker novo.
    expect(workers[1].sent().filter((m) => m.type === "image")).toHaveLength(1)
})

it("rejeita a tarefa de um worker que cai em execução e recria o worker", async () => {
    const pool = await configureVisionPool({ size: 1 })
    const id = pool.register(image())
    const job = pool.run(tiles(id), "tiles")
    workers[0].emit("message", { type: "ready" })
    workers[0].emit("error", Error("falhou"))
    await expect(job).rejects.toThrow("falhou")
    expect(workers).toHaveLength(2)
    expect(pool.mode).toBe("worker")
})

it("sem worker disponível, avisa uma vez e roda no processo sem perder a tarefa", async () => {
    const pool = await configureVisionPool({ size: 1 })
    const id = pool.register(image())
    const job = pool.run(tiles(id), "tiles")
    workers[0].emit("error", Error("módulo ausente"))
    workers[1].emit("error", Error("módulo ausente"))
    expect(await job).toMatchObject({ mode: "process", result: { tiles: ["local"] } })
    expect(pool.mode).toBe("process")
    expect(logger.error).toHaveBeenCalledOnce()
    await pool.run(tiles(id), "tiles")
    expect(workers).toHaveLength(2)
})

it("worker que sobe mas falha ao carregar o módulo não recebe a tarefa: cai para o processo", async () => {
    const pool = await configureVisionPool({ size: 1 })
    const id = pool.register(image())
    const job = pool.run(tiles(id), "tiles")
    for (const i of [0, 1]) {
        // A thread sobe (`online`), mas a importação de uma dependência falha antes do `ready`.
        workers[i].emit("online")
        workers[i].emit("error", Error("Cannot find module 'sharp'"))
    }
    expect(await job).toMatchObject({ mode: "process", result: { tiles: ["local"] } })
    expect(pool.mode).toBe("process")
})

it("worker que nunca confirma o módulo conta como falha de carga, sem rejeitar a tarefa", async () => {
    vi.useFakeTimers()
    const pool = await configureVisionPool({ size: 1, timeoutMs: 50 })
    const id = pool.register(image())
    const job = pool.run(tiles(id), "tiles")
    await vi.advanceTimersByTimeAsync(60)
    await vi.advanceTimersByTimeAsync(60)
    expect(await job).toMatchObject({ mode: "process" })
})

it("ao fechar uma sala, descarta as tarefas dela e não trava a fila de outra sala", async () => {
    const pool = await configureVisionPool({ size: 2 })
    const closed = pool.register(image()),
        open = pool.register(image())
    const running = [pool.run(tiles(closed), "tiles"), pool.run(tiles(closed), "tiles")]
    const queued = Array.from({ length: 5 }, () => pool.run(tiles(closed), "tiles"))
    const other = pool.run(tiles(open), "tiles")
    for (const w of workers) w.emit("message", { type: "ready" })
    pool.release(closed)
    for (const job of queued) await expect(job).rejects.toThrow("imagem liberada")
    // Os dois workers terminam as tarefas da sala fechada e o próximo lote é o da outra sala.
    for (const w of workers) reply(w)
    await Promise.all(running)
    const w = workers.find((x) => tasks(x).at(-1)?.task.image === open)!
    reply(w)
    expect((await other).result).toMatchObject({ tiles: ["ok"] })
})

it("com tamanho zero roda tudo no processo", async () => {
    const pool = await configureVisionPool({ size: 0 })
    const id = pool.register(image())
    expect(await pool.run(preview(id), "preview")).toMatchObject({ mode: "process" })
    expect(workers).toHaveLength(0)
    expect(local).toHaveBeenCalledOnce()
})
