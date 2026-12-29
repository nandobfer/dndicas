import { expect, it, vi } from "vitest"
import { DesktopUsage } from "@/features/desktop/cache-telemetry"

it("sem consultas não há taxa: zero seria um valor medido", () => {
    expect(new DesktopUsage().snapshot()).toMatchObject({ rate: null, reads: null, engine: { native: null, wasm: null }, lost: 0 })
})
it("a taxa conta só o que terminou com o mapa, cada consulta uma vez", () => {
    const usage = new DesktopUsage()
    for (const outcome of ["hit", "hit", "hit", "miss", "cancelled", "refused", "failed"] as const) usage.finished(outcome)
    usage.downloaded(100)
    usage.recovered(300, 4)
    expect(usage.snapshot()).toMatchObject({ rate: 0.75, received: 100, reused: 300, reads: { count: 1, total: 4 } })
})
it("coleta com defeito não chega a quem mede e fica registrada", () => {
    const usage = new DesktopUsage()
    usage.subscribe(
        vi.fn(() => {
            throw new Error("tela")
        }),
    )
    expect(() => usage.finished("hit")).not.toThrow()
    expect(usage.snapshot().lost).toBe(1)
})
it("o relatório só tem números e motivos fixos", () => {
    const usage = new DesktopUsage()
    usage.stop("failure")
    usage.stop("divergence")
    const leaves = (value: unknown): unknown[] => (value && typeof value === "object" ? Object.values(value).flatMap(leaves) : [value])
    expect(leaves(usage.snapshot()).filter((value) => value !== null && typeof value !== "number")).toEqual(["failure"])
})
