import { expect, it } from "vitest"
import { gestureScope } from "@/features/campaigns/table/gestures"
it("limita por participante, tipo e execução; rejeita atraso e expiração", () => {
    const scope = gestureScope("a", 1),
        g = { memberId: "p", sceneId: "a", version: 1, kind: "drag", sequence: 1, at: 100 }
    expect(scope.accept(g, 100)).toBe(true)
    expect(scope.accept({ ...g, sequence: 2 }, 149)).toBe(false)
    expect(scope.accept({ ...g, sequence: 2 }, 150)).toBe(true)
    expect(scope.accept(g, 200)).toBe(false)
    expect(scope.accept({ ...g, memberId: "q" }, 200)).toBe(true)
    expect(scope.accept({ ...g, kind: "ping" }, 200)).toBe(true)
    expect(scope.accept({ ...g, version: 2 }, 200)).toBe(false)
    expect(scope.accept(g, 2000)).toBe(false)
    scope.destroy()
    expect(scope.accept(g, 300)).toBe(false)
    expect(gestureScope("a", 1).accept(g, 300)).toBe(true)
})
