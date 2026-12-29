import type { Track } from "../engine/resources"
import { spatialIndex } from "../barriers/collision"
import type { Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { View } from "../tokens/schema"
import { touches, type Rect } from "./light-channels"
import { block, LIGHT_LIMIT, lightSurface } from "./light-surface"
import { VEIL } from "./light-mask"
import { ambientBase, lightField, observerField, rgb, sampler } from "./perception"
import { maskRaw } from "./raster"
import { decodeWalls, type SceneSource } from "./scene"
import type { Vision } from "./schema"

/** Pontos por quadro: em uma tela comum, um a cada 4 pixels do mapa enquanto a luz se move. */
const budget = 4 * block * block
/** Camadas da superfície. */
export const LIT = 0,
    COVER = 1,
    NIGHT = 2
const veil = [1, 3, 5].map((i) => parseInt(VEIL.slice(i, i + 2), 16))

type Drawn = Pick<View, "id" | "position" | "rotation">
type Field = {
    signature: string
    tree: ReturnType<typeof spatialIndex>
    /** Troca quando o alcance da fonte muda: identifica os blocos a refazer. */
    version: number
    shape: string
    light?: ReturnType<typeof lightField>
    sight?: ReturnType<typeof observerField>
}
type Options = {
    /** Registra os Canvas na memória da mesa. */
    track?: Track
    grid: Grid
    width: number
    height: number
    /** Tokens na posição em que aparecem neste quadro. */
    items: () => readonly Drawn[]
    /** Fontes anônimas em movimento, por `key`. */
    moved?: () => ReadonlyMap<string, Point> | undefined
}

/** Posição da fonte neste quadro: a mesma do token desenhado, dela ou de quem a conduz. */
export function locate(s: SceneSource, drawn: ReadonlyMap<string, Drawn>, moved?: ReadonlyMap<string, Point>) {
    const anonymous = moved?.get(s.key)
    if (anonymous) return { position: anonymous, rotation: s.rotation }
    const own = s.id ? drawn.get(s.id) : undefined
    if (own) return own
    const lead = s.lead && drawn.get(s.lead.id)
    if (lead) return { position: { x: lead.position.x + s.lead!.offset.x, y: lead.position.y + s.lead!.offset.y }, rotation: s.rotation }
    return s
}

/** Luz, sombra e visão do jogador, calculadas no navegador com a mesma regra do servidor. */
export function playerLight({ grid, width, height, items, moved, track }: Options) {
    const unit = grid.size / grid.distance,
        fields = new Map<string, Field>(),
        drawn = new Map<string, Drawn>()
    let vision: Pick<Vision, "scene" | "walls"> | undefined,
        tree = spatialIndex([]),
        versions = 0,
        tint = "",
        active: Field[] = [],
        eyes: Field[] = [],
        displaced = false,
        base = 0,
        tone = [0, 0, 0]
    const near = (list: Field[], pick: "light" | "sight", rect: Rect) => list.filter((f) => f[pick] && touches(f[pick], rect))
    const viewOf = (observers: Field[], lights: Field[]) => ({
        base,
        tone,
        observers: observers.map((f) => f.sight!),
        lights: lights.map((f) => f.light!),
    })
    /** Fator de luz e cobertura de um recorte: preto e coberto onde o jogador não vê. */
    function pixels(rect: Rect, step: number) {
        const { data, night, width, height } = maskRaw(viewOf(near(eyes, "sight", rect), near(active, "light", rect)), rect, step)
        const cover = new Uint8ClampedArray(data.length)
        for (let i = 3; i < data.length; i += 4) {
            if (data[i]) continue
            cover[i - 3] = veil[0]
            cover[i - 2] = veil[1]
            cover[i - 1] = veil[2]
            cover[i] = data[i] = 255
        }
        return { width, height, layers: [data, cover, night] }
    }
    const surface = lightSurface({
        width,
        height,
        budget,
        limit: LIGHT_LIMIT,
        single: true,
        layers: [{ fill: "#000" }, { fill: VEIL, alpha: true }, { alpha: true }],
        key: (rect) => {
            const seen = near(eyes, "sight", rect)
            if (!seen.length) return ""
            const lights = near(active, "light", rect)
            return `${tint}|${seen.map((f) => f.version).join()}|${lights.map((f) => f.version).join()}`
        },
        render: pixels,
        track,
    })
    /** Troca só as entradas de quem mudou de lugar. */
    function locateDrawn(list: readonly Drawn[]) {
        const update = () => {
            for (const t of list) if (drawn.get(t.id) !== t) drawn.set(t.id, t)
        }
        update()
        if (drawn.size === list.length) return
        drawn.clear()
        update()
    }
    function read() {
        locateDrawn(items())
        const shifts = moved?.(),
            sources = vision?.scene?.sources ?? [],
            keys = new Set(sources.map((s) => s.key))
        for (const key of fields.keys()) if (!keys.has(key)) fields.delete(key)
        displaced = false
        const all = sources.map((s) => {
            const { position, rotation } = locate(s, drawn, shifts),
                signature = JSON.stringify([position.x, position.y, rotation, s.light, s.sight]),
                before = fields.get(s.key)
            // Tolerância: a posição de quem é conduzido vem de uma soma.
            displaced ||= rotation !== s.rotation || Math.hypot(position.x - s.position.x, position.y - s.position.y) > 1e-6
            if (before?.signature === signature && before.tree === tree) return before
            const at = { position, rotation },
                light = s.light && lightField(at, s.light, tree, unit),
                sight = s.sight && observerField({ ...at, sight: s.sight }, tree, unit),
                shape = JSON.stringify([light?.segments(), sight?.segments()])
            // Uma porta distante refaz a geometria, mas não muda o que esta fonte alcança.
            const version = before?.signature === signature && before.shape === shape ? before.version : ++versions
            const next: Field = { signature, tree, version, shape, light, sight }
            fields.set(s.key, next)
            return next
        })
        eyes = all.filter((f) => f.sight)
        active = all.filter(
            ({ light: l }) => l && eyes.some(({ sight: o }) => Math.hypot(o!.origin.x - l.origin.x, o!.origin.y - l.origin.y) <= o!.radius + l.radius),
        )
    }
    return {
        update(next: Pick<Vision, "scene" | "walls"> | undefined) {
            if (next?.walls !== vision?.walls) tree = spatialIndex(decodeWalls(next?.walls ?? []))
            vision = next && { scene: next.scene, walls: next.walls }
            const ambient = vision?.scene?.ambient
            tint = JSON.stringify(ambient)
            base = ambient ? ambientBase(ambient) : 0
            tone = ambient ? rgb(ambient.color) : [0, 0, 0]
        },
        /** Relê as posições desenhadas. Chame uma vez por quadro, antes de `paint` e `sees`. */
        read,
        paint: surface.update,
        pixels,
        sees: (p: Point) => !!sampler(viewOf(eyes, active))(p),
        /** Alguma fonte aparece fora da posição confirmada. Com tudo parado, vale a lista de tokens do servidor. */
        moving: () => displaced,
        release() {
            surface.release()
            fields.clear()
            drawn.clear()
        },
    }
}
