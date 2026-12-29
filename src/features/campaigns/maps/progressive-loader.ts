import type { EngineKind, MapPlan, MapRegion, MapView } from "@/features/vtt-engine/contracts"
import type { MapOpening } from "../engine/map-telemetry"
import type { ProgressiveSource } from "./map-source"
import type { Handle, Scope } from "../engine/resources"
import type { Level } from "../engine/resource-budget"
import type { Change } from "./invalidation"
import type { MapFiles } from "./map-file-loader"
import { blockSize, RegionCache } from "./region-cache"
import { confirmTag, tagOf, type RegionStore } from "./region-store"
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
    /** A tela já tem câmera, mas o original ainda não chegou: dá para adiantar a conta. */
    ahead?: (view: MapView, previous: number | null) => void
    files: MapFiles
    /** Motor que planejaria agora. Quando muda, o plano em uso é refeito. */
    engine: () => EngineKind
    opening: MapOpening
    report: (state: MapState, source: ProgressiveSource) => void
    /** Há algo novo para desenhar, sempre só no mapa. */
    invalidate: (change: Change) => void
    /** Dono de tudo o que esta abertura guarda. */
    scope: Scope
    /** Volta rápida: onde ficam as regiões prontas depois de fechar, e o nome desta cena lá. */
    retain?: { store: RegionStore; key: string }
}
/** Pixels de uma imagem decodificada pelo navegador. É uma estimativa: ele não informa o valor. */
const pixels = ({ naturalWidth, naturalHeight }: HTMLImageElement) => naturalWidth * naturalHeight * 4
export type OpenedMap = {
    /** Lê o original de novo, mantendo a miniatura e a câmera. Só vale em `degraded`. */
    retry: () => void
    /**
     * O mapa saiu da tela sem fechar, como numa janela minimizada: as regiões podem ceder o lugar. `whole` solta também o original, que o
     * próximo desenho lê de novo, ou cancela a leitura dele que ainda não terminou. A miniatura fica.
     */
    rest: (whole: boolean) => void
    /** O mapa voltou à tela: lê o original solto por `rest`. Sem nada solto, não faz nada. */
    wake: () => void
    destroy: () => void
}

const ground: Change = { surface: "back" }
/** Quanto esperar para preparar regiões de novo, quando a falha não chegou a reduzir o orçamento. Dobra a cada recusa seguida, até o teto. */
const RETRY_MS = 30_000
const RETRY_MAX_MS = 240_000

/** Abre um mapa. Cada chamada é uma abertura: o que chegar depois de `destroy` é descartado, mesmo que o endereço volte a ser o mesmo. */
export function openMap(file: MapFile, options: Options): OpenedMap {
    return options.progressive ? openProgressive(file, options) : openDirect(file, options)
}

/** Caminho clássico: a imagem inteira, decodificada pelo navegador e desenhada de uma vez. */
function openDirect(file: MapFile, { report, opening, invalidate, scope, files }: Options): OpenedMap {
    const { width, height } = file
    let image: HTMLImageElement | undefined,
        /** Leitura do original: em andamento ou já concluída. Cancelar solta também o que ela trouxe. */
        reading: AbortController | undefined,
        held: Handle | undefined,
        resting = false
    const source: ProgressiveSource = {
        get image() {
            return image
        },
        get detailed() {
            return !!image
        },
        paint(ctx) {
            wake()
            if (!image) return
            ctx.drawImage(image, 0, 0, width, height)
            opening.usable()
            opening.refined()
        },
    }
    function load() {
        const { signal } = (reading = new AbortController())
        void files.read("image", signal).then(
            (original) => {
                if (signal.aborted) return
                image = original
                held = scope.track("image", pixels(original))
                report("ready", source)
                // Na volta à tela, o controle já existe, e o quadro da restauração saiu sem a imagem.
                invalidate(ground)
            },
            () => {
                if (signal.aborted) return
                reading = undefined
                opening.failed()
                report("failed", source)
            },
        )
    }
    function wake() {
        if (!resting) return
        resting = false
        load()
    }
    report("loading", source)
    load()
    return {
        retry: () => {},
        wake,
        rest(whole) {
            if (!whole || !reading) return
            if (!image) scope.resources.usage.cancelled()
            reading.abort()
            reading = image = undefined
            held?.release()
            resting = true
            report("loading", source)
        },
        destroy() {
            if (!image && !resting) scope.resources.usage.cancelled()
            reading?.abort()
            resting = false
            opening.end()
            image = undefined
        },
    }
}

function openProgressive(file: MapFile, { plan, ahead, files, engine, opening, report, invalidate, scope, retain }: Options): OpenedMap {
    const { width, height } = file,
        abort = new AbortController(),
        { signal } = abort
    let state: MapState | undefined,
        preview: HTMLImageElement | undefined,
        original: HTMLImageElement | undefined,
        /** Leitura do original: em andamento ou já concluída. Cancelar solta também o que ela trouxe. */
        reading: AbortController | undefined,
        waiting = !!file.thumbnail,
        broken = false,
        /** Desenha recortes do original, sem preparar regiões. */
        native = typeof createImageBitmap !== "function",
        planned: { key: string; engine: EngineKind; plan: MapPlan } | undefined,
        level: number | null = null,
        cache: RegionCache<ImageBitmap> | undefined,
        /** Identidade do arquivo, dada pelo servidor. Sem ela, nada é guardado ao fechar. */
        tag: string | undefined,
        held: Handle | undefined,
        /** O original foi solto com o mapa fora da tela. */
        resting = false,
        /** Nível do orçamento quando faltou memória para preparar regiões. Até a volta, vale o desenho direto. */
        paused: Level | undefined,
        /** De volta do desenho direto: ele continua valendo até as regiões da tela ficarem prontas. */
        warming = false,
        attempts = 0,
        timer: ReturnType<typeof setTimeout> | undefined
    const { budget } = scope.resources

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
    const viewOf = ({ camera, view }: Frame, density: number): MapView => ({ width, height, ...camera, viewWidth: view.width, viewHeight: view.height, density })
    function planFor(frame: Frame, density: number) {
        const { camera, view } = frame,
            at = viewOf(frame, density)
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
            wake()
            const image = original ?? preview
            if (!image) return
            const density = resolution(frame),
                next = original && planFor(frame, density)
            opening.usable()
            if (!original || !next) {
                ctx.drawImage(image, 0, 0, width, height)
                // Regiões guardadas da última visita, já confirmadas: nítidas antes de o original chegar.
                if (!original) for (const { image: bitmap, region: r } of cache?.others(-1) ?? []) ctx.drawImage(bitmap, r.x, r.y, r.width, r.height)
                if (original) settle()
                else if (ahead && reading) {
                    const at = viewOf(frame, density)
                    if (plannable(at)) ahead(at, level)
                }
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
            // Uma falha na região que esta câmera pede encerra `cache` aqui dentro, e este mesmo quadro já sai do original.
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
                if (preview && !warming) {
                    ctx.drawImage(preview, 0, 0, width, height)
                    for (const { image: bitmap, region } of tiles.others(next.level)) block(bitmap, region)
                } else missing.forEach(crop)
            }
            if (!late || (preview && !warming)) full.forEach(crop)
            for (const r of seen) {
                const bitmap = tiles.get(next.level, r)
                if (bitmap) block(bitmap, r)
            }
            if (!late) {
                warming = false
                settle()
            }
        },
    }
    /** O original pode ter sido recusado: o que veio da última visita não fica no lugar dele. */
    function fall() {
        broken = true
        cache?.close()
        cache = undefined
        if (files.confirms) retain?.store.drop(retain.key)
        if (preview) {
            opening.interrupted()
            say("degraded")
        } else if (!waiting) {
            opening.failed()
            say("failed")
        }
    }
    /** O servidor disse qual é o arquivo, na mesma leitura do original. */
    function confirmed(found: string) {
        if (signal.aborted) return
        if (tag && tag !== found) {
            cache?.close()
            cache = undefined
        }
        tag = found
        if (retain) adopt(retain, found)
    }
    const loadOriginal = () => {
        const own = (reading = new AbortController())
        void files.read("image", own.signal, confirmed).then((image) => {
            if (own.signal.aborted) return
            original = image
            held = scope.track("image", pixels(image))
            // Recorte em pixel fracionário deslocaria o mapa: só prepara regiões se o arquivo tiver o tamanho registrado.
            native ||= image.naturalWidth !== width || image.naturalHeight !== height
            if (native) {
                cache?.close()
                cache = undefined
            } else {
                if (paused === undefined) cache ??= regions()
                if (retain && !tag && !files.confirms) void tagOf(file.image, signal).then((found) => (tag ??= found))
            }
            say("refining")
            invalidate(ground)
        }, () => {
            if (own.signal.aborted) return
            reading = undefined
            fall()
        })
    }
    function wake() {
        if (!resting || signal.aborted) return
        resting = false
        loadOriginal()
    }
    const regions = () =>
        new RegionCache<ImageBitmap>({
            scope,
            load: async (level, r) => {
                const { width: resizeWidth, height: resizeHeight } = blockSize(level, r)
                // Só há pedido depois que o original chega.
                const bitmap = await createImageBitmap(original!, r.x, r.y, r.width, r.height, { resizeWidth, resizeHeight, resizeQuality: "medium" })
                attempts = 0
                return bitmap
            },
            // Sem região nova, o desenho só faz a fila andar.
            done: (r) => invalidate({ surface: "back", boxes: r ? [[r.x, r.y, r.width, r.height]] : [] }),
            failed(lasting) {
                cache = undefined
                if (lasting) native = true
                else {
                    paused = budget.level()
                    // Sem redução, nenhum aviso de recuperação virá do orçamento.
                    if (!paused) timer = setTimeout(prepare, Math.min(RETRY_MAX_MS, RETRY_MS * 2 ** attempts))
                    attempts++
                }
                opening.recovered()
                invalidate(ground)
            },
            held: opening.buffers,
        })
    /** Há memória de novo: refaz a fila para a câmera atual. */
    function prepare() {
        clearTimeout(timer)
        if (signal.aborted || paused === undefined) return
        paused = undefined
        warming = true
        if (original) cache ??= regions()
        invalidate(ground)
    }
    const unwatch = budget.subscribe(() => {
        if (paused === undefined) return
        const level = budget.level()
        if (level < paused) prepare()
        else if (level > paused) {
            // Agora a volta vem do orçamento.
            clearTimeout(timer)
            paused = level
        }
    })
    /** Volta à mesma cena: aproveita as regiões guardadas, se o servidor confirmar o acesso e o arquivo. */
    async function resume(from: NonNullable<Options["retain"]>) {
        const kept = from.store.tag(from.key, file)
        if (!kept) return
        const same = await confirmTag(file.image, kept, signal)
        if (signal.aborted || !scope.current) return
        if (!same) return from.store.drop(from.key)
        tag = kept
        adopt(from, kept)
    }
    function adopt({ store, key }: NonNullable<Options["retain"]>, confirmed: string) {
        const kept = store.tag(key, file)
        if (!kept) return
        if (native || kept !== confirmed || !scope.current) return store.drop(key)
        const found = store.take(key, kept)
        if (!found) return
        cache ??= regions()
        cache.adopt(found.blocks)
        found.done()
        invalidate(ground)
    }
    say("loading")
    loadOriginal()
    if (retain && !files.confirms) void resume(retain)
    if (file.thumbnail)
        void files.read("thumbnail", signal).then(
            (image) => {
                waiting = false
                // Atrasada: o original já está na tela.
                if (signal.aborted || original) return
                preview = image
                scope.track("image", pixels(image))
                if (broken) return fall()
                say("preview")
                invalidate(ground)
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
        rest(whole) {
            cache?.rest()
            if (!whole || !reading) return
            if (!original) scope.resources.usage.cancelled()
            reading.abort()
            reading = original = undefined
            held?.release()
            resting = true
            say(preview ? "preview" : "loading")
        },
        wake,
        destroy() {
            if (signal.aborted) return
            if (!original && !broken && !resting) scope.resources.usage.cancelled()
            say("cancelled")
            abort.abort()
            reading?.abort()
            clearTimeout(timer)
            unwatch()
            opening.end()
            // Mudou a pessoa ou o acesso desde a abertura: nada fica para depois.
            if (cache && retain && tag && !native && scope.current) retain.store.keep(retain.key, tag, file, cache.detach())
            else cache?.close()
            cache = undefined
            preview = original = undefined
        },
    }
}
