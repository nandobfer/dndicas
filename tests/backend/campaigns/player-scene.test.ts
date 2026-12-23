import { expect, it } from "vitest"
import { corridor } from "./barrier-fixture"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken, type Token } from "@/features/campaigns/tokens/schema"
import { decodeWalls, mergeScene, sceneDelta, type SceneView } from "@/features/campaigns/vision/scene"
import { resolveBlockingSegments } from "@/features/campaigns/barriers/geometry"
import type { Light, Sight } from "@/features/campaigns/vision/schema"

const light: Light = { enabled: true, bright: 20, dim: 20, intensity: 0.8, angle: 90, direction: 45, color: "#ffaa00" }
const sight: Sight = { enabled: true, range: 40, dark: 30, angle: 120, direction: 10, shared: true, suspended: false }
const token = (id: string, x: number, extra: Partial<Token> = {}) =>
    ({ ...newToken({ kind: "character", characterId: id, name: `nome-${id}` }, id, 1, { x, y: 35 }, 1), ...extra }) as Token
const hidden = new Set(["tocha", "lampada", "espiao"])
function project(items: Token[], graph = corridor(false, true)) {
    return projectScene(
        items,
        (t) => ({
            view: { ...t, color: "#ffffff", canMove: true, canFrame: true },
            key: undefined,
            asset: undefined,
            public: !hidden.has(t.id),
            missing: t.id === "sumido",
            responsible: t.id === "lia" ? "p" : t.id === "bob" ? "q" : undefined,
        }),
        graph,
        initialGrid,
    )
}
const keyOf = (id: string) => `k${["lia", "bob", "tocha", "lampada"].indexOf(id)}`
const party = () => [
    token("lia", 35, { sight, groupId: "g" }),
    token("bob", 50, { sight }),
    token("tocha", 45, { light, groupId: "g" }),
    token("lampada", 900, { light }),
    token("espiao", 60),
    token("apagada", 60, { light: { ...light, enabled: false } }),
    token("sumido", 60, { light }),
]
it("leva as luzes acesas e os olhos do jogador, sem id nem nome do que está oculto", () => {
    const scene = project(party())("p").scene(keyOf)
    const lamp = { bright: 20, dim: 20, intensity: 0.8, angle: 90, direction: 45, color: "#ffaa00" }
    expect(scene).toEqual({
        ambient: { level: "bright", color: "#ffffff", intensity: 1 },
        sources: [
            { key: "k0", id: "lia", position: { x: 35, y: 35 }, rotation: 0, sight: { range: 40, dark: 30, angle: 120, direction: 10 } },
            { key: "k2", lead: { id: "lia", offset: { x: 10, y: 0 } }, position: { x: 45, y: 35 }, rotation: 0, light: lamp },
            { key: "k3", position: { x: 900, y: 35 }, rotation: 0, light: lamp },
        ],
    })
    expect(JSON.stringify(scene)).not.toMatch(/tocha|lampada|espiao|nome-/)
})
it("na visão compartilhada, leva os olhos de todo o grupo", () => {
    const graph = { ...corridor(), ambient: { level: "dark" as const, color: "#ffffff", intensity: 1, shared: true } }
    const { sources, ambient } = project(party(), graph)("p").scene(keyOf)
    expect(sources.filter((s) => s.sight).map((s) => s.key)).toEqual(["k0", "k1"])
    expect(ambient.level).toBe("dark")
})
it("a ordem do banco não altera a cena", () => {
    const items = party()
    expect(project([...items].reverse())("p").scene(keyOf)).toEqual(project(items)("p").scene(keyOf))
})
it("manda as paredes só com coordenadas, com a porta secreta fechada igual às demais", () => {
    const secret = corridor(false, true),
        walls = project(party(), secret)("p").walls()
    expect(walls.every((w) => w.length === 4 && w.every(Number.isFinite))).toBe(true)
    expect(decodeWalls(walls)).toEqual(resolveBlockingSegments(secret).map(({ a, b }) => ({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } })))
    expect(walls).toEqual(project(party(), { ...secret, doors: secret.doors.map((d) => ({ ...d, secret: false })) })("p").walls())
    expect(walls).not.toEqual(project(party(), corridor(true, true))("p").walls())
})
it("reenvia só o campo que mudou e conserva o outro no navegador", () => {
    const scene: SceneView = { ambient: { level: "dark", color: "#ffffff", intensity: 1 }, sources: [] },
        before = { scene, walls: [[0, 0, 1, 1]] as [number, number, number, number][] }
    expect(sceneDelta(undefined, before)).toEqual(before)
    expect(sceneDelta(before, structuredClone(before))).toEqual({})
    const opened = { scene: structuredClone(scene), walls: [] }
    const delta = sceneDelta(before, opened)
    expect(delta).toEqual({ walls: [] })
    const merged = mergeScene(before, delta)
    expect(merged.scene).toBe(scene)
    expect(merged.walls).toEqual([])
    expect(mergeScene(undefined, {})).toEqual({})
})
