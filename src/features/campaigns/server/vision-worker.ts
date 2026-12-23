import { createHash } from "node:crypto"
import { isMainThread, parentPort, workerData } from "node:worker_threads"
import sharp from "sharp"
import { hydrate, maskRaw, previewRegion, type Prepared, type RasterScene, type Rect } from "./vision-raster"

/** Blocos da reconstrução em qualidade total. */
export type TilesTask = { kind: "tiles"; room: string; scene: RasterScene; rects: Rect[]; prepared: (Prepared | undefined)[] }
/** Prévia de luz de uma região, em resolução reduzida e sem compressão. */
export type PreviewTask = { kind: "preview"; room: string; scene: RasterScene; next: RasterScene; rect: Rect; step: number }
/** Compressão de uma região da prévia já rasterizada. */
export type EncodeTask = { kind: "encode"; room: string; data: Uint8Array; night?: Uint8Array; width: number; height: number }
export type VisionTask = TilesTask | PreviewTask | EncodeTask
type Timing = { rasterMs: number; encodeMs: number }
export type TilesResult = Timing & { kind: "tiles"; tiles: string[] }
/** Máscara crua da região; `hash` identifica o conteúdo e `data` nulo é um retângulo escuro. */
export type PreviewRegion = { r: Rect; width: number; height: number; hash: string; data: Uint8Array | null; night?: Uint8Array }
export type PreviewResult = Timing & { kind: "preview"; region: PreviewRegion | null; pixels: number }
export type EncodeResult = Timing & { kind: "encode"; d: string }
export type VisionResult = TilesResult | PreviewResult | EncodeResult

// A luz é um degradê: com perda, fica umas seis vezes menor. O alfa, que separa o que é visto, sai sempre exato.
async function webp(data: Uint8Array, width: number, height: number) {
    return (await sharp(data, { raw: { width, height, channels: 4 } }).webp({ quality: 92, effort: 2 }).toBuffer()).toString("base64")
}
/** Máscara pronta para envio: `luz` ou `luz.escuro`, cada parte em base64. */
async function encode(data: Uint8Array, night: Uint8Array | undefined, width: number, height: number) {
    const light = await webp(data, width, height)
    return night ? `${light}.${await webp(night, width, height)}` : light
}
/** Executa uma tarefa de rasterização e compressão. Roda no worker ou, como reserva, no processo da sala. */
export async function runVisionTask(task: VisionTask): Promise<VisionResult> {
    const timing: Timing = { rasterMs: 0, encodeMs: 0 }
    const measure = <T>(field: keyof Timing, started: number, value: T) => {
        timing[field] += performance.now() - started
        return value
    }
    if (task.kind === "encode") {
        const d = measure("encodeMs", performance.now(), await encode(task.data, task.night, task.width, task.height))
        return { kind: "encode", d, ...timing }
    }
    const view = hydrate(task.scene)
    if (task.kind === "tiles") {
        const tiles: string[] = []
        for (const [i, rect] of task.rects.entries()) {
            const raster = performance.now()
            const part = measure("rasterMs", raster, maskRaw(view, rect, 1, undefined, task.prepared[i]))
            const started = performance.now()
            tiles.push(part.any ? measure("encodeMs", started, await encode(part.data, part.night, part.width, part.height)) : "")
        }
        return { kind: "tiles", tiles, ...timing }
    }
    const started = performance.now()
    const region = measure("rasterMs", started, previewRegion(view, hydrate(task.next), task.rect, task.step))
    const pixels = Math.ceil(task.rect[2] / task.step) * Math.ceil(task.rect[3] / task.step)
    if (!region) return { kind: "preview", region: null, pixels, ...timing }
    const { rect: r, any, data, night, width, height } = region
    const hash = any
        ? createHash("sha256")
              .update(data)
              .update(night ?? "")
              .digest("base64")
        : ""
    return { kind: "preview", region: { r, width, height, hash, data: any ? data : null, night }, pixels, ...timing }
}

export type WorkerRequest = { type: "task"; seq: number; task: VisionTask }
export type WorkerReply =
    | { type: "ready" }
    | { type: "done"; seq: number; result: VisionResult }
    | { type: "failed"; seq: number; message: string }

if (!isMainThread && parentPort && (workerData as { vision?: boolean } | null)?.vision) {
    const port = parentPort
    port.on("message", (m: WorkerRequest) => {
        const reply = (r: WorkerReply) => port.postMessage(r)
        runVisionTask(m.task).then(
            (result) => reply({ type: "done", seq: m.seq, result }),
            (error: unknown) => reply({ type: "failed", seq: m.seq, message: error instanceof Error ? error.message : "falha" }),
        )
    })
    // Só agora o módulo e as dependências (sharp) carregaram: a sala pode contar com este worker.
    port.postMessage({ type: "ready" } satisfies WorkerReply)
}
