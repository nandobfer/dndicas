import { expect, it } from "vitest"
import { gestureScope } from "@/features/campaigns/table/gestures"
it("cancelar preserva a última sequência e o intervalo mínimo até o próximo gesto", () => {
    const scope = gestureScope("a", 1)
    const g = { memberId: "p", sceneId: "a", version: 1, kind: "drag", sequence: 7, at: 100 }
    expect(scope.accept(g, 100)).toBe(true)
    expect(scope.cancel("p", "drag")).toBe(true)
    expect(scope.cancel("p", "drag")).toBe(false)
    expect(scope.accept({ ...g, sequence: 8 }, 149)).toBe(false)
    expect(scope.accept(g, 150)).toBe(false)
    expect(scope.accept({ ...g, sequence: 8, at: 99 }, 150)).toBe(false)
    expect(scope.accept({ ...g, sequence: 8, at: 160 }, 160)).toBe(true)
    scope.cancel("p", "drag")
    expect(scope.accept({ ...g, at: 1660 }, 1660)).toBe(true)
})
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
