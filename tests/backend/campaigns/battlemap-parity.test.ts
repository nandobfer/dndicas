import { describe, expect, it } from "vitest"
import { compilePlan, append } from "@/features/campaigns/battlemaps/geometry"
import { checkMovement, intendedPath } from "@/features/campaigns/server/barrier-commands"
import { projectBarriers } from "@/features/campaigns/server/barrier-scenes"
import { MOVE_BLOCKED } from "@/features/campaigns/barriers/blocked"
import { resolveBlockingSegments, wallsOf } from "@/features/campaigns/barriers/geometry"
import { validateBarrierGraph } from "@/features/campaigns/barriers/graph"
import { emptyGraph, type Graph } from "@/features/campaigns/barriers/schema"
import type { BarrierRow } from "@/features/campaigns/models/barriers"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { daylight } from "@/features/campaigns/vision/schema"
import { perception, type Source } from "@/features/campaigns/vision/perception"

// DND-117: paredes de origem autom\u00e1tica (planta do battlemap) seguem as mesmas regras de colis\u00e3o e vis\u00e3o que as
// desenhadas \u00e0 m\u00e3o. Duas salas 4 \u00d7 4 lado a lado, com uma porta entre elas em x = 4 c\u00e9lulas (280 px).
type Kind = "door" | "locked" | "secret"
function generated(kind: Kind = "door") {
    return compilePlan(
        {
            rooms: [
                { x: 0, y: 0, w: 4, h: 4, name: "Sala A" },
                { x: 4, y: 0, w: 4, h: 4, name: "Sala B" },
            ],
            openings: [
                { x: 4, y: 1, axis: "y", width: 2, kind },
                { x: 0, y: 1, axis: "y", width: 1, kind: "entry" },
            ],
            lights: [],
        } as Parameters<typeof compilePlan>[0],
        initialGrid,
        8,
        4,
    )
}
/** O mesmo grafo tra\u00e7ado pelo editor: segmento a segmento, com novos IDs, v\u00e3os e estados copiados. */
function manual(g: Graph) {
    const out = emptyGraph()
    out.enabled = g.enabled
    for (const [id, s] of wallsOf(g)) {
        const doors = g.doors.filter((o) => o.wall === id)
        append(
            out,
            s,
            doors.map((o) => [o.start, o.end]),
        )
        doors.forEach(({ open, locked, secret }, n) => Object.assign(out.doors[out.doors.length - doors.length + n], { open, locked, secret }))
    }
    return out
}
const open = (g: Graph) => ({ ...g, doors: g.doors.map((o) => ({ ...o, open: true, locked: false })) })
const token = newToken({ kind: "pseudo", name: "Lobo" }, "a".repeat(24), 1, { x: 245, y: 140 }, 1)
function move(g: Graph, to: { x: number; y: number }, raw?: { x: number; y: number }, from = token.position) {
    const before = { ...token, position: from },
        changes = [{ id: token.id, before, after: { ...before, position: to } }]
    const row: BarrierRow = { campaignId: "c", sceneId: "s", live: g, stamp: "s" }
    try {
        checkMovement(row, changes, initialGrid.size, "s", intendedPath(changes, raw ?? to))
        return "ok"
    } catch (e) {
        return (e as { code?: string }).code ?? "erro"
    }
}
const hero: Source = { ...newToken({ kind: "character", name: "Lia", characterId: "1" }, "a", 1, { x: 105, y: 105 }, 0), responsible: "a", public: true }
const roomB = { x: 455, y: 245 }
const sees = (g: Graph) => perception([hero], resolveBlockingSegments(g), initialGrid, { ...daylight, shared: false }, "a").sees(roomB)

describe.each(["gerado", "manual"] as const)("grafo %s", (origin) => {
    const build = (kind: Kind = "door") => (origin === "gerado" ? generated(kind) : manual(generated(kind)))
    it("\u00e9 v\u00e1lido e tem a porta fechada entre as salas", () => {
        const g = build()
        expect(validateBarrierGraph(g)).toBe(true)
        expect(g.doors.filter((o) => !o.open)).toHaveLength(1)
    })
    it("bloqueia a porta fechada, inclusive em arraste r\u00e1pido e com o ponto bruto al\u00e9m da parede, e libera a aberta", () => {
        const g = build()
        expect(move(g, { x: 315, y: 140 })).toBe(MOVE_BLOCKED)
        expect(move(g, { x: 525, y: 140 })).toBe(MOVE_BLOCKED)
        expect(move(g, { x: 210, y: 140 }, { x: 330, y: 140 })).toBe(MOVE_BLOCKED)
        expect(move(open(g), { x: 315, y: 140 })).toBe("ok")
        // Fora do v\u00e3o, a parede continua s\u00f3lida mesmo com a porta aberta.
        expect(move(open(g), { x: 315, y: 245 }, undefined, { x: 245, y: 245 })).toBe(MOVE_BLOCKED)
        expect(move(g, { x: 175, y: 140 })).toBe("ok")
    })
    it("esconde a segunda sala com a porta fechada e a revela aberta", () => {
        const g = build()
        expect(sees(g)).toBe(false)
        expect(sees(open(g))).toBe(true)
    })
    it.each(["locked", "secret"] as const)("porta %s bloqueia passagem e vis\u00e3o", (kind) => {
        const g = build(kind)
        expect(move(g, { x: 315, y: 140 })).toBe(MOVE_BLOCKED)
        expect(sees(g)).toBe(false)
        const player = projectBarriers({ ...g, enabled: true }, "s", false)
        expect(player.graph).toBeUndefined()
        expect(player.doors).toHaveLength(kind === "secret" ? 0 : 1)
        // Com a interação de portas desligada o jogador não recebe porta nenhuma (DND-119).
        expect(projectBarriers({ ...g, enabled: false }, "s", false).doors).toHaveLength(0)
    })
})
it("produz os mesmos segmentos s\u00f3lidos no grafo gerado e no manual", () => {
    const key = (g: Graph) =>
        resolveBlockingSegments(g)
            .map(({ a, b }) => [a, b].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).sort().join("-"))
            .sort()
    expect(key(manual(generated()))).toEqual(key(generated()))
})
