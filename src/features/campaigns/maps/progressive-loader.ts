import type { EngineKind, MapPlan, MapRegion, MapView } from "@/features/vtt-engine/contracts"
import type { MapOpening } from "../engine/map-telemetry"
import type { ProgressiveSource } from "./map-source"
import { deviceBudget, blockSize, RegionCache, type Budget } from "./region-cache"
import { plannable } from "./regions"
import { resolution, type Frame } from "./renderer"
import type { Dimensions } from "./schema"

/**
 * `loading`: nada a mostrar. `preview`: a miniatura já vale como mapa. `refining`: o original chegou e a tela está sendo preparada.
 * `ready`: a tela já apareceu na qualidade certa. `degraded`: ficou a miniatura, porque o original falhou. `failed`: nada abriu.
 * `cancelled`: encerrado por troca de mapa ou desmontagem; nada mais é avisado depois dele.
 */
export type MapState = "loading" | "preview" | "refining" | "ready" | "degraded" | "failed" | "cancelled"
/** Etapas em que o original está disponível inteiro. */
export const isWhole = (state: MapState) => state === "refining" || state === "ready"

export type MapFile = Dimensions & { image: string; thumbnail?: string }
type Options = {
    /** Sem ele, o caminho clássico: espera o original e o desenha direto. */
    progressive: boolean
    plan: (view: MapView, previous: number | null) => MapPlan
    /** Motor que planejaria agora. Quando muda, o plano em uso é refeito. */
    engine: () => EngineKind
    opening: MapOpening
    report: (state: MapState, source: ProgressiveSource) => void
    /** Há algo novo para desenhar. */
    invalidate: () => void
    budget?: Budget
}
export type OpenedMap = {
    /** Lê o original de novo, mantendo a miniatura e a câmera. Só vale em `degraded`. */
    retry: () => void
    destroy: () => void
}

/** Decodificação do próprio navegador, com a orientação EXIF aplicada. Cancelar solta o arquivo e os pixels. */
async function read(url: string, signal: AbortSignal) {
    const img = new Image()
    signal.addEventListener("abort", () => img.removeAttribute("src"), { once: true })
    img.src = url
    await img.decode()
    return img
}

/** Abre um mapa. Cada chamada é uma abertura: o que chegar depois de `destroy` é descartado, mesmo que o endereço volte a ser o mesmo. */
export function openMap(file: MapFile, options: Options): OpenedMap {
    return options.progressive ? openProgressive(file, options) : openDirect(file, options)
}

/** Caminho clássico: a imagem inteira, decodificada pelo navegador e desenhada de uma vez. */
function openDirect(file: MapFile, { report, opening }: Options): OpenedMap {
    const abort = new AbortController(),
        { signal } = abort,
        { width, height } = file
    let image: HTMLImageElement | undefined
    const source: ProgressiveSource = {
        get image() {
            return image
        },
        get detailed() {
            return !!image
        },
        paint(ctx) {
            if (!image) return
            ctx.drawImage(image, 0, 0, width, height)
            opening.usable()
            opening.refined()
        },
    }
    report("loading", source)
    void read(file.image, signal).then(
        (original) => {
            if (signal.aborted) return
            image = original
            report("ready", source)
        },
        () => {
            if (signal.aborted) return
            opening.failed()
            report("failed", source)
        },
    )
    return {
        retry: () => {},
        destroy() {
            abort.abort()
            opening.end()
            image = undefined
        },
    }
}

function openProgressive(file: MapFile, { plan, engine, opening, report, invalidate, budget }: Options): OpenedMap {
    const { width, height } = file,
        abort = new AbortController(),
        { signal } = abort
    let state: MapState | undefined,
        preview: HTMLImageElement | undefined,
        original: HTMLImageElement | undefined,
        waiting = !!file.thumbnail,
        broken = false,
        /** Desenha recortes do original, sem preparar regiões. */
        native = typeof createImageBitmap !== "function",
        planned: { key: string; engine: EngineKind; plan: MapPlan } | undefined,
        level: number | null = null,
        cache: RegionCache<ImageBitmap> | undefined

    const say = (next: MapState) => {
        if (signal.aborted || state === next) return
        state = next
        report(next, source)
    }
    /** Depois da primeira vez, a câmera refina em silêncio: a tela não volta a dizer que está carregando. */
    const settle = () => {
        opening.refined()
        say("ready")
    }
    function planFor({ camera, view, ...frame }: Frame, density: number) {
        const at: MapView = { width, height, ...camera, viewWidth: view.width, viewHeight: view.height, density }
        if (!plannable(at)) return
        const key = [camera.x, camera.y, camera.zoom, view.width, view.height, density, frame.map.width].join()
        if (planned?.key !== key || planned.engine !== engine()) {
            const next = plan(at, level)
            // Lido depois: se o Rust falhou nesta conta, quem respondeu foi o TypeScript.
            planned = { key, engine: engine(), plan: next }
        }
        level = planned.plan.level
        return planned.plan
    }
    const source: ProgressiveSource = {
        get image() {
            return original ?? preview
        },
        get detailed() {
            return !!original
        },
        paint(ctx, frame) {
            const image = original ?? preview
            if (!image) return
            const density = resolution(frame),
                next = original && planFor(frame, density)
            opening.usable()
            if (!original || !next) {
                ctx.drawImage(image, 0, 0, width, height)
                if (original) settle()
                return
            }
            const { x, y, zoom } = frame.camera
            const seen = next.regions.slice(0, next.visible)
            // As bordas caem em pixels inteiros do Canvas e são as mesmas para os dois vizinhos: não há fresta nem emenda clara.
            const edge = (at: number, offset: number) => (Math.round((at * zoom + offset) * density) - offset * density) / (zoom * density)
            const to = (r: Pick<MapRegion, "x" | "y" | "width" | "height">) => {
                const left = edge(r.x, x),
                    top = edge(r.y, y)
                return [left, top, edge(r.x + r.width, x) - left, edge(r.y + r.height, y) - top] as const
            }
            const kx = (original.naturalWidth || width) / width,
                ky = (original.naturalHeight || height) / height
            const crop = (r: Pick<MapRegion, "x" | "y" | "width" | "height">) => {
                const at = to(r)
                if (at[2] > 0 && at[3] > 0) ctx.drawImage(image, r.x * kx, r.y * ky, r.width * kx, r.height * ky, ...at)
            }
            const block = (bitmap: ImageBitmap, r: MapRegion) => {
                const at = to(r)
                if (at[2] > 0 && at[3] > 0) ctx.drawImage(bitmap, ...at)
            }
            // No tamanho original não há região a preparar: as pedidas em outro zoom deixam de valer.
            // Uma falha na região que esta câmera pede liga `native` aqui dentro, e este mesmo quadro já sai do original.
            if (next.level) cache?.want(next.level, next.regions, next.visible)
            else cache?.want(0, [], 0)
            if (native || !cache || !next.level) {
                if (seen.length) {
                    const left = Math.min(...seen.map((r) => r.x)),
                        top = Math.min(...seen.map((r) => r.y))
                    crop({ x: left, y: top, width: Math.max(...seen.map((r) => r.x + r.width)) - left, height: Math.max(...seen.map((r) => r.y + r.height)) - top })
                }
                return settle()
            }
            const tiles = cache
            const missing = seen.filter((r) => !tiles.get(next.level, r)),
                full = missing.filter((r) => tiles.full(next.level, r)),
                late = missing.length > full.length
            if (late) {
                // Até a região chegar, vale o que já existe: a miniatura e, por cima, os blocos de outro zoom.
                if (preview) {
                    ctx.drawImage(preview, 0, 0, width, height)
                    for (const { image: bitmap, region } of tiles.others(next.level)) block(bitmap, region)
                } else missing.forEach(crop)
            }
            if (!late || preview) full.forEach(crop)
            for (const r of seen) {
                const bitmap = tiles.get(next.level, r)
                if (bitmap) block(bitmap, r)
            }
            if (!late) settle()
        },
    }
    function fall() {
        broken = true
        if (preview) {
            opening.interrupted()
            say("degraded")
        } else if (!waiting) {
            opening.failed()
            say("failed")
        }
    }
    const loadOriginal = () =>
        void read(file.image, signal).then((image) => {
            if (signal.aborted) return
            original = image
            // Recorte em pixel fracionário deslocaria o mapa: só prepara regiões se o arquivo tiver o tamanho registrado.
            native ||= image.naturalWidth !== width || image.naturalHeight !== height
            if (!native)
                cache = new RegionCache({
                    ...(budget ?? deviceBudget()),
                    load: async (level, r) => {
                        const { width: resizeWidth, height: resizeHeight } = blockSize(level, r)
                        return createImageBitmap(image, r.x, r.y, r.width, r.height, { resizeWidth, resizeHeight, resizeQuality: "medium" })
                    },
                    done: invalidate,
                    failed() {
                        native = true
                        opening.recovered()
                        invalidate()
                    },
                    held: opening.buffers,
                })
            say("refining")
            invalidate()
        }, () => !signal.aborted && fall())
    say("loading")
    loadOriginal()
    if (file.thumbnail)
        void read(file.thumbnail, signal).then(
            (image) => {
                waiting = false
                // Atrasada: o original já está na tela.
                if (signal.aborted || original) return
                preview = image
                if (broken) return fall()
                say("preview")
                invalidate()
            },
            () => {
                waiting = false
                if (!signal.aborted && broken) fall()
            },
        )
    return {
        retry() {
            if (state !== "degraded") return
            broken = false
            opening.resumed()
            say("preview")
            loadOriginal()
        },
        destroy() {
            say("cancelled")
            abort.abort()
            opening.end()
            cache?.close()
            cache = undefined
            preview = original = undefined
        },
    }
}
