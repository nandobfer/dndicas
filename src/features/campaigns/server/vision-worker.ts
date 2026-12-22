import { createHash } from "node:crypto"
import { isMainThread, parentPort, workerData } from "node:worker_threads"
import sharp from "sharp"
import { cropRaw, hydrate, previewRegion, type Prepared, type RasterImage, type RasterScene, type Rect } from "./vision-raster"

/** Blocos da reconstrução em qualidade total. */
export type TilesTask = { kind: "tiles"; image: string; scene: RasterScene; rects: Rect[]; prepared: (Prepared | undefined)[] }
/** Prévia de luz de uma região, em resolução reduzida e sem compressão. */
export type PreviewTask = { kind: "preview"; image: string; scene: RasterScene; next: RasterScene; rect: Rect; step: number }
/** Compressão de uma região da prévia já rasterizada. */
export type EncodeTask = { kind: "encode"; image: string; data: Uint8Array; width: number; height: number }
export type VisionTask = TilesTask | PreviewTask | EncodeTask
type Timing = { rasterMs: number; encodeMs: number }
export type TilesResult = Timing & { kind: "tiles"; tiles: string[] }
/** Pixels crus da região; `hash` identifica o conteúdo e `data` nulo é um retângulo escuro. */
export type PreviewRegion = { r: Rect; width: number; height: number; hash: string; data: Uint8Array | null }
export type PreviewResult = Timing & { kind: "preview"; region: PreviewRegion | null; pixels: number }
export type EncodeResult = Timing & { kind: "encode"; d: string }
export type VisionResult = TilesResult | PreviewResult | EncodeResult

async function webp(data: Uint8Array, width: number, height: number, quality: number) {
    return (await sharp(data, { raw: { width, height, channels: 4 } }).webp({ quality, effort: 0 }).toBuffer()).toString("base64")
}
/** Executa uma tarefa de rasterização e compressão. Roda no worker ou, como reserva, no processo da sala. */
export async function runVisionTask(task: VisionTask, image: RasterImage): Promise<VisionResult> {
    const timing: Timing = { rasterMs: 0, encodeMs: 0 }
    const measure = <T>(field: keyof Timing, started: number, value: T) => {
        timing[field] += performance.now() - started
        return value
    }
    if (task.kind === "encode") {
        const d = measure("encodeMs", performance.now(), await webp(task.data, task.width, task.height, 72))
        return { kind: "encode", d, ...timing }
    }
    const view = hydrate(task.scene)
    if (task.kind === "tiles") {
        const tiles: string[] = []
        for (const [i, rect] of task.rects.entries()) {
            const part = measure("rasterMs", performance.now(), cropRaw(image, view, rect, 1, undefined, task.prepared[i]))
            const started = performance.now()
            tiles.push(part.any ? measure("encodeMs", started, await webp(part.data, part.width, part.height, 86)) : "")
        }
        return { kind: "tiles", tiles, ...timing }
    }
    const started = performance.now()
    const region = measure("rasterMs", started, previewRegion(image, view, hydrate(task.next), task.rect, task.step))
    const pixels = Math.ceil(task.rect[2] / task.step) * Math.ceil(task.rect[3] / task.step)
    if (!region) return { kind: "preview", region: null, pixels, ...timing }
    const { rect: r, any, data, width, height } = region
    const hash = any ? createHash("sha256").update(data).digest("base64") : ""
    return { kind: "preview", region: { r, width, height, hash, data: any ? data : null }, pixels, ...timing }
}

export type WorkerRequest =
    | { type: "image"; id: string; data: Uint8Array; width: number; height: number }
    | { type: "forget"; id: string }
    | { type: "task"; seq: number; task: VisionTask }
export type WorkerReply =
    | { type: "ready" }
    | { type: "done"; seq: number; result: VisionResult }
    | { type: "failed"; seq: number; message: string }

if (!isMainThread && parentPort && (workerData as { vision?: boolean } | null)?.vision) {
    const port = parentPort,
        images = new Map<string, RasterImage>()
    port.on("message", (m: WorkerRequest) => {
        if (m.type === "image") images.set(m.id, { data: m.data, info: { width: m.width, height: m.height } })
        else if (m.type === "forget") images.delete(m.id)
        else {
            const image = images.get(m.task.image)
            const reply = (r: WorkerReply) => port.postMessage(r)
            if (!image) return reply({ type: "failed", seq: m.seq, message: "imagem ausente" })
            runVisionTask(m.task, image).then(
                (result) => reply({ type: "done", seq: m.seq, result }),
                (error: unknown) => reply({ type: "failed", seq: m.seq, message: error instanceof Error ? error.message : "falha" }),
            )
        }
    })
    // Só agora o módulo e as dependências (sharp) carregaram: a sala pode contar com este worker.
    port.postMessage({ type: "ready" } satisfies WorkerReply)
}
