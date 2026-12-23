import { expect, it, vi } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken, type Token } from "@/features/campaigns/tokens/schema"
import { projectScene } from "@/features/campaigns/server/vision-projection"
import { GLIMPSE_VALIDITY, isRevealed, reveal } from "@/features/campaigns/server/realtime/glimpses"
import { Drags } from "@/features/campaigns/server/realtime/drags"
import { daylight } from "@/features/campaigns/vision/schema"
import { corridor } from "./barrier-fixture"
vi.mock("@/features/campaigns/server/token-access", () => ({}))
vi.mock("@/features/campaigns/server/barrier-scenes", () => ({}))

const torch = { enabled: true, bright: 0.5, dim: 0.5, color: "#ffffff", angle: 360, direction: 0, intensity: 1 }
const hero = newToken({ kind: "character", characterId: "1", name: "Lia" }, "heroi", 3, { x: 35, y: 35 }, 1)
const foe = { ...newToken({ kind: "npc", npcId: "1", name: "Orc" }, "orc", 1, { x: 185, y: 35 }, 2), light: torch },
    ambush = { ...foe, id: "emboscada" }
/** Corredor com a porta fechada entre o personagem e o orc. */
const view = (list: Token[], level: "dark" | "bright" = "bright") =>
    projectScene(
        list,
        (t) => ({
            view: { ...t, color: "#ffffff", canMove: true, canFrame: true },
            key: undefined,
            missing: false,
            public: t.id !== "emboscada",
            asset: undefined,
            responsible: t.id === "heroi" ? "a" : undefined,
        }),
        { ...corridor(false), ambient: { ...daylight, level } },
        initialGrid,
    )("a")

it("percebe pela posição do arraste, sem mudar a percepção confirmada nem revelar o token oculto", () => {
    const confirmed = view([hero, foe, ambush])
    expect([...confirmed.ids]).toEqual(["heroi"])
    const seen = confirmed.during([{ id: "heroi", revision: 3, position: { x: 150, y: 35 } }])!
    expect(seen.revealed().map((t) => t.id)).toEqual(["orc"])
    expect([seen.sees({ x: 185, y: 35 }), seen.sees({ x: 20, y: 35 })]).toEqual([true, false])
    expect([seen.shows("orc", foe.position), seen.shows("emboscada", foe.position)]).toEqual([true, false])
    expect([confirmed.sees({ x: 185, y: 35 }), confirmed.shows("orc", foe.position)]).toEqual([false, false])
    expect(confirmed.revealed()).toEqual([])
})
it("ignora posição de uma revisão que já não é a atual", () => {
    expect(view([hero, foe]).during([{ id: "heroi", revision: 2, position: { x: 150, y: 35 } }])).toBeUndefined()
    expect(view([hero, foe]).during([])).toBeUndefined()
})
it("traz o token arrastado para dentro da visão na posição do arraste, e o próprio personagem aparece até no escuro", () => {
    const confirmed = view([hero, foe])
    expect(confirmed.during([{ id: "orc", revision: 1, position: { x: 60, y: 35 } }])!.revealed()).toMatchObject([{ id: "orc", position: { x: 60, y: 35 } }])
    const dark = view([hero], "dark").during([{ id: "heroi", revision: 3, position: { x: 50, y: 35 } }])!
    expect([dark.sees({ x: 50, y: 35 }), dark.shows("heroi", { x: 50, y: 35 })]).toEqual([false, true])
})
it("dá em cada ponto o mesmo que a perspectiva gravada na posição nova, reaproveitando as fontes paradas", () => {
    const lit = { ...hero, light: torch },
        confirmed = view([lit, foe], "dark")
    for (const x of [45, 75, 110, 150]) {
        const seen = confirmed.during([{ id: "heroi", revision: 3, position: { x, y: 35 } }])!,
            saved = view([{ ...lit, position: { x, y: 35 } }, foe], "dark")
        const row = (v: { sees: (p: { x: number; y: number }) => boolean }) => Array.from({ length: 50 }, (_, i) => v.sees({ x: i * 4, y: 35 }))
        expect(row(seen)).toEqual(row(saved))
        expect(row(seen)).toContain(true)
    }
})
it("guarda um arraste por membro e informa se algum foi encerrado", () => {
    const drags = new Drags(),
        drag = (x: number) => ({ connection: "1", session: "s", moved: [{ id: "heroi", revision: 1, position: { x, y: 0 } }] })
    drags.set("a", drag(1))
    drags.set("a", drag(2))
    drags.set("b", drag(3))
    expect(drags.moves().map((m) => m.position.x)).toEqual([2, 3])
    const { version } = drags
    expect(drags.prune(() => true)).toBe(false)
    expect(drags.version).toBe(version)
    expect(drags.prune((member) => member === "a")).toBe(true)
    expect(drags.moves().map((m) => m.position.x)).toEqual([2])
    expect([drags.end("a"), drags.end("a")]).toEqual([true, false])
})
it("libera a imagem só ao membro, na cena e enquanto o arraste se renova", () => {
    const scope = { campaignId: "c", sceneId: "s" }
    reveal(scope, "a", ["orc"], 1000)
    expect(isRevealed(scope, "a", "orc", 1000 + GLIMPSE_VALIDITY - 1)).toBe(true)
    expect(isRevealed(scope, "a", "orc", 1000 + GLIMPSE_VALIDITY)).toBe(false)
    expect([isRevealed(scope, "b", "orc", 1000), isRevealed({ ...scope, sceneId: "x" }, "a", "orc", 1000), isRevealed(scope, "a", "outro", 1000)]).toEqual([
        false,
        false,
        false,
    ])
    reveal(scope, "a", [], 1000)
    expect(isRevealed(scope, "a", "orc", 1000)).toBe(false)
})
