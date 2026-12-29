import type { Control } from "../components/maps/MapViewport"
import type { View } from "../tokens/schema"
import type { Graph, Segment } from "../barriers/schema"
import { projectPointToSegment, resolveSightSegments } from "../barriers/geometry"
import type { Lamp, LightTone } from "@/features/vtt-engine/contracts"
import { classicLight, type LightScene } from "../engine/light"
import type { FogScene } from "../engine/fog"
import type { SightScene } from "../engine/sight"
import type { Shape } from "../drawings/schema"
import type { Visual } from "../tools/schema"
import { cssColor, masterFloor, masterTone } from "./master-light"
import { touches, type Rect } from "./light-channels"
import { lampOf } from "./perception"
import { litLamp } from "./scene"
import { block, LIGHT_LIMIT, lightSurface, type Area, type Layer } from "./light-surface"
import { COVER, LIT, NIGHT, playerLight } from "./player-light"
import type { Grid } from "../maps/schema"
import { daylight, type Ambient, type Vision } from "./schema"
import type { TableSession } from "../table/realtime/session"
import { drawMap } from "../maps/map-source"
import { memoryLayer } from "../exploration/renderer"
import { context, shade, VEIL } from "./light-mask"

/** Pontos de luz do mestre calculados por quadro. */
const budget = 2 * block * block

type Source = { view: View; key: string; lamp: Lamp; /** Troca quando o alcance da fonte muda: identifica os blocos a refazer. */ version: number }
const segmentKey = ({ a, b }: Segment) => `${a.x},${a.y},${b.x},${b.y}`

/**
 * Luz do mestre: calculada por blocos do mapa e aplicada de uma vez com `multiply`, como na máscara do jogador (`shade`). A conta é do
 * motor da mesa; as posições são as desenhadas neste mesmo quadro.
 */
function masterLight(control: Control, first: Graph, grid: Grid, width: number, height: number, items: () => readonly View[], light: LightScene) {
    const unit = grid.size / grid.distance,
        sources = new Map<string, Source>(),
        layer: Layer = {}
    let graph: Graph | undefined,
        ambient: Ambient | undefined,
        tone: LightTone,
        neutral = false,
        shadow = "",
        segments = new Map<string, Segment>(),
        versions = 0,
        active: Source[] = [],
        lamps: Lamp[] = []
    const near = (rect: Rect) => active.filter(({ lamp }) => touches(lamp, rect))
    const surface = lightSurface({
        width,
        height,
        budget,
        limit: LIGHT_LIMIT,
        layers: [layer],
        key: (rect) =>
            near(rect)
                .map(({ version }) => version)
                .join("|"),
        render: (rect, step) => {
            const { data, width, height } = light.tile(lamps, tone, rect, step)
            return { width, height, layers: [data] }
        },
        track: control.track,
    })
    /** Troca paredes, portas e ambiente na mesma superfície: só as fontes que alcançam um trecho alterado refazem os blocos delas. */
    function update(next: Graph) {
        if (next === graph) return
        graph = next
        const now = next.ambient ?? daylight
        if (JSON.stringify(now) !== JSON.stringify(ambient)) {
            ambient = now
            tone = masterTone(now)
            const floor = masterFloor(now)
            neutral = floor.every((channel) => channel === 1)
            layer.fill = shadow = cssColor(floor)
            surface.release()
        }
        const walls = resolveSightSegments(next),
            keyed = new Map(walls.map((s) => [segmentKey(s), s])),
            changed = [...[...keyed].filter(([key]) => !segments.has(key)), ...[...segments].filter(([key]) => !keyed.has(key))].map(([, s]) => s)
        segments = keyed
        if (changed.length) {
            light.walls(walls)
            for (const source of sources.values()) {
                const { origin, radius } = source.lamp
                if (changed.some((s) => projectPointToSegment(origin, s).distance <= radius)) source.version = ++versions
            }
        }
        control.invalidate()
    }
    update(first)
    function read() {
        const ids = new Set<string>()
        const next = items().flatMap((t) => {
            const own = litLamp(t)
            if (!own) return []
            ids.add(t.id)
            let source = sources.get(t.id)
            // O mesmo objeto é o mesmo token no mesmo lugar.
            const key = source?.view === t ? source.key : JSON.stringify([t.position, t.rotation, own])
            if (source?.key === key) source.view = t
            else sources.set(t.id, (source = { view: t, key, lamp: lampOf(t, own, unit), version: ++versions }))
            return [source]
        })
        for (const id of sources.keys()) if (!ids.has(id)) sources.delete(id)
        return next
    }
    const off = control.register("vision", (ctx, frame) => {
        active = read()
        lamps = active.map(({ lamp }) => lamp)
        ctx.globalCompositeOperation = "multiply"
        if (!active.length) {
            surface.release()
            light.rest()
            ctx.fillStyle = shadow
            if (!neutral) ctx.fillRect(0, 0, width, height)
            return
        }
        const began = performance.now(),
            { era } = light
        let area = surface.update(frame)
        if (light.era !== era) {
            // O motor respondeu errado: nada do que ele pintou fica na tela.
            surface.release()
            area = surface.update(frame)
        }
        if (!area) return
        ctx.drawImage(area.canvases[0]!, ...area.from, ...area.rect)
        const { reduced, refined, pending } = area
        light.watch?.lit({ ms: performance.now() - began, reduced, refined, pending })
        if (pending) control.invalidate()
    })
    const unrested = control.onRest?.(surface.release)
    const undrawn = light.watch && control.onDraw?.(light.watch.drawn)
    return {
        update: (_?: Vision, next?: Graph) => void (next && update(next)),
        destroy() {
            off()
            undrawn?.()
            unrested?.()
            surface.release()
            light.release()
        },
    }
}
/** Luz, visão e cobertura do jogador, calculadas a cada quadro na posição em que os tokens aparecem. */
function mountPlayer(control: Control, grid: Grid, width: number, height: number, items: () => readonly View[], room: TableSession | null, { sight, fog, gesturing }: PlayerOptions) {
    const engine = sight?.open(),
        watch = engine?.watch
    const light = playerLight({ grid, width, height, items, moved: () => room?.movedSources(), track: control.track, sight: engine })
    const memory = room ? memoryLayer(room, control.invalidate, { width, height }, control.still, control.track, fog?.open()) : undefined
    /** Lembranças já pintadas na cobertura, por bloco. */
    const painted = new Map<string, HTMLCanvasElement>()
    let area: Area | undefined,
        vision: Vision | undefined
    const off = control.register("terrain", (ctx, frame) => {
        const source = control.source()
        // Só o fundo do vídeo andou: vale a visão do último quadro inteiro, com os tokens onde estão.
        if (frame.ground && area && source) {
            drawMap(ctx, source, frame)
            shade(ctx, area.canvases[LIT]!, area.canvases[NIGHT], area.from, area.rect)
            return
        }
        const shown = !!area
        area = undefined
        if (!source || !vision?.scene) {
            // Sem cena, a mesa inteira é coberta neste quadro.
            if (!vision?.scene) watch?.seen({ ms: 0, reduced: 0, refined: 0, pending: false, painted: shown, shared: false, dark: false })
            return
        }
        const began = performance.now()
        try {
            light.read()
            area = light.paint(frame)
        } catch (error) {
            // Nem o clássico respondeu: a mesa fica coberta até um quadro válido.
            light.rest()
            console.error("Falha ao calcular a visão", error)
        }
        if (!area) return
        const { reduced, refined, pending } = area
        watch?.seen({ ms: performance.now() - began, reduced, refined, pending, painted: area.painted.length > 0, shared: vision.shared, dark: light.dark() })
        if (area.moved) painted.clear()
        for (const key of area.painted) painted.delete(key)
        drawMap(ctx, source, frame)
        shade(ctx, area.canvases[LIT]!, area.canvases[NIGHT], area.from, area.rect)
        if (area.pending) control.invalidate()
    })
    // A cobertura deve continuar ocultando entidades inclusive sobre lembranças.
    // Pinte a lembrança só nos pixels opacos da máscara, antes de sobrepor à mesa.
    const end = control.register("mask", (ctx, frame) => {
        const canvas = area?.canvases[COVER]
        if (!area || !canvas) {
            ctx.fillStyle = VEIL
            ctx.fillRect(0, 0, width, height)
            return
        }
        if (memory) {
            const cover = context(canvas),
                { scale, corner } = area
            cover.save()
            cover.setTransform(1 / scale, 0, 0, 1 / scale, -corner[0] / scale, -corner[1] / scale)
            cover.globalCompositeOperation = "source-atop"
            memory.draw(cover, frame, painted)
            cover.restore()
        }
        ctx.drawImage(canvas, ...area.from, ...area.rect)
    })
    const unrested = control.onRest?.(() => {
        area = undefined
        light.rest()
    })
    const undrawn = watch && control.onDraw?.(watch.drawn)
    /** Há um arraste em curso ou à espera de confirmação, ainda que tudo esteja na posição confirmada: vale a percepção do quadro. */
    const moving = () => light.moving() || !!gesturing?.() || !!room?.frames().length
    return {
        update(next?: Vision) {
            vision = next
            light.update(next)
            memory?.update(next?.memory, room?.observing)
            control.invalidate()
        },
        /**
         * O token saiu da visão neste quadro. Quem só foi revelado pelo arraste (`provisional`) não consta da lista da sala.
         * O personagem do próprio jogador aparece mesmo no escuro, como na regra do servidor.
         */
        conceals: (t: View, provisional: boolean) => !!vision?.scene && (provisional || moving()) && !(t.kind === "character" && t.self) && !light.sees(t.position),
        expects(shapes: readonly Shape[]) {
            if (vision?.scene && moving()) light.gather(shapes)
        },
        hides(what: Shape | Visual, provisional: boolean) {
            if (!vision?.scene || !(provisional || moving())) return false
            const hidden = !light.shows(what)
            if (light.unsettled()) control.invalidate()
            return hidden
        },
        destroy() {
            undrawn?.()
            off()
            end()
            unrested?.()
            memory?.destroy()
            light.release()
        },
    }
}
type PlayerOptions = {
    /** Motor da visão do jogador. Sem ele, vale o TypeScript direto. */
    sight?: { open: () => SightScene }
    /** Motor das lembranças. Sem ele, vale o TypeScript direto. */
    fog?: { open: () => FogScene }
    /** A própria pessoa arrasta algo ou espera a confirmação. */
    gesturing?: () => boolean
}
export type MountedVision = {
    destroy: () => void
    /** `graph` atualiza a luz do mestre sem remontar. */
    update: (vision?: Vision, graph?: Graph) => void
    conceals?: (t: View, provisional: boolean) => boolean
    /** Os desenhos deste quadro, antes de `hides`: vizinhos são conferidos juntos. */
    expects?: (shapes: readonly Shape[]) => void
    /** Como `conceals`, para um desenho ou para a prévia de uma ferramenta alheia. */
    hides?: (what: Shape | Visual, provisional: boolean) => boolean
}
export function mountVision(
    control: Control,
    graph: Graph | undefined,
    grid: Grid,
    width: number,
    height: number,
    items: () => readonly View[],
    room: TableSession | null,
    /** Motor da luz do mestre. Sem ele, vale o TypeScript direto. */
    light?: { open: () => LightScene },
    player: PlayerOptions = {},
): MountedVision {
    if (graph) return masterLight(control, graph, grid, width, height, items, light?.open() ?? classicLight())
    return mountPlayer(control, grid, width, height, items, room, player)
}
