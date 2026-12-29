import { expect, it } from "vitest"
import { activityOf, complexityOf, engineOf, type Marked } from "@/features/campaigns/engine/frame-context"

const still = { x: 0, y: 0, zoom: 1 },
    moved = { ...still, x: 4 },
    closer = { x: 9, y: 9, zoom: 2 },
    named = (now = still, ...marks: Marked[]) => activityOf(false, still, now, new Set(marks))

it("dá ao quadro o nome do gesto", () => {
    expect(named()).toBe("other")
    expect(named(moved)).toBe("camera")
    // Aproximar também desloca a câmera: é um gesto só.
    expect(named(closer)).toBe("zoom")
    expect(named(still, "tokens")).toBe("tokens")
    expect(activityOf(false, undefined, moved, new Set())).toBe("other")
    expect(activityOf(true, still, moved, new Set<Marked>(["tokens"]))).toBe("opening")
})
it("luz e exploração só dão nome ao quadro sem gesto", () => {
    expect(named(still, "tokens", "light", "exploration")).toBe("tokens")
    expect(named(moved, "light")).toBe("camera")
    expect(named(still, "light")).toBe("light")
    expect(named(still, "light", "exploration")).toBe("exploration")
})
it("dois gestos ao mesmo tempo não são amostra de nenhum", () => {
    expect(named(moved, "tokens")).toBe("simultaneous")
    expect(named(still, "tokens", "drawing")).toBe("simultaneous")
})
it("a complexidade é a da maior grandeza", () => {
    const small = { pixels: 1, tokens: 1, walls: 0 }
    expect(complexityOf(small, 1)).toBe("small")
    expect(complexityOf({ ...small, tokens: 21 }, 1)).toBe("medium")
    expect(complexityOf({ ...small, tokens: 81 }, 1)).toBe("large")
    expect(complexityOf({ ...small, walls: 100000 }, 1)).toBe("large")
    expect(complexityOf(small, 1e9)).toBe("large")
})
it("vale o motor que respondeu na etapa, e etapa sem motor não ganha um", () => {
    const kinds = { light: "classic", compose: "rust" } as const
    expect(engineOf("light", kinds)).toBe("classic")
    expect(engineOf("plan", kinds)).toBe("rust")
    expect(engineOf("sight", kinds)).toBe("none")
    expect(engineOf("checks", kinds)).toBe("none")
})
