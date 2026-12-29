/** @vitest-environment happy-dom */
import { it, expect, vi, beforeEach } from "vitest"
import { mountPreview } from "@/features/dice-roller/visual/preview-surface"
import { previewLayout } from "@/features/dice-roller/visual/preview-layout"
import { DICE_TYPES } from "@/features/dice-roller/types"
const pool = vi.hoisted(() => ({ acquireWarmDiceBox: vi.fn(), getSharedDiceBox: vi.fn(), releaseSharedDiceBox: vi.fn() }))
vi.mock("@/features/dice-roller/dice-box-loader", () => pool)
beforeEach(() => vi.resetAllMocks())
function setup() {
    const host = document.createElement("div"),
        dispose = vi.fn(),
        set = vi.fn()
    Object.defineProperties(host, { clientWidth: { value: 800 }, clientHeight: { value: 400 } })
    const create = vi.fn((type: string) => ({
        shape: type === "d100" ? "d10" : type,
        material: [{ dispose }],
        quaternion: { set },
        geometry: {
            groups: [{ materialIndex: type === "d100" || type === "d10" ? 10 : Number(type.slice(1)) + 1, start: 0 }],
            getAttribute: () => ({ array: [0, 0, 1] }),
            computeBoundingSphere: vi.fn(),
            boundingSphere: { radius: 30 },
        },
        rotateOnWorldAxis: vi.fn(),
    }))
    const box = {
        DiceFactory: { create, applyColorSet: vi.fn(), colordata: { name: "base" } },
        scene: { add: vi.fn(), remove: vi.fn() },
        renderer: { render: vi.fn() },
        roll: vi.fn(),
    }
    const lease = { container: document.createElement("div"), box }
    pool.acquireWarmDiceBox.mockReturnValue(lease)
    const models = previewLayout(
        DICE_TYPES.map((die) => ({ die, id: die, pair: false })),
        800,
        400,
    ).flatMap((g) => g.models)
    return { host, lease, box, dispose, create, models, set }
}
it("reutiliza modelos, troca o tema e devolve o motor limpo sem lançar", () => {
    const { host, box, dispose, create, models, set } = setup(),
        surface = mountPreview(host, vi.fn())
    surface.update(models, "#ffffff", true)
    surface.update(models.slice(1), "#ffffff", true)
    expect(create).toHaveBeenCalledTimes(7)
    expect(set).toHaveBeenCalledTimes(7)
    expect(dispose).toHaveBeenCalledOnce()
    surface.update(models.slice(1), "#000000", true)
    expect(create).toHaveBeenCalledTimes(13)
    surface.dispose()
    expect(dispose).toHaveBeenCalledTimes(13)
    expect(box.roll).not.toHaveBeenCalled()
    expect(box.DiceFactory.applyColorSet).toHaveBeenLastCalledWith({ name: "base" })
    expect(pool.acquireWarmDiceBox).toHaveBeenCalledWith(false)
    expect(pool.releaseSharedDiceBox).toHaveBeenCalledOnce()
})
it("descarta contexto perdido e cancela quadros", () => {
    const { host, lease, models } = setup(),
        status = vi.fn(),
        cancel = vi.spyOn(window, "cancelAnimationFrame")
    const preview = mountPreview(host, status)
    preview.update(models, "#ffffff", false)
    cancel.mockClear()
    host.dispatchEvent(new Event("webglcontextlost"))
    expect(status).toHaveBeenLastCalledWith("failed")
    expect(cancel).toHaveBeenCalled()
    expect(pool.releaseSharedDiceBox).toHaveBeenCalledWith(lease, true)
    cancel.mockRestore()
})
it.each([false, true])("motor que chega depois da saída é descartado só por falta de memória (%s)", async (invalid) => {
    const { host, lease } = setup()
    pool.acquireWarmDiceBox.mockReturnValue(null)
    pool.getSharedDiceBox.mockResolvedValue(lease)
    mountPreview(host, vi.fn()).dispose(invalid)
    await Promise.resolve()
    expect(pool.releaseSharedDiceBox).toHaveBeenCalledExactlyOnceWith(lease, invalid)
})
it("informa a memória do Canvas enquanto o tem e, sem memória, descarta o motor", () => {
    const { host, lease, models } = setup(),
        held = vi.fn(),
        surface = mountPreview(host, vi.fn(), held)
    surface.update(models, "#ffffff", true)
    expect(held).toHaveBeenLastCalledWith(4 * 800 * 400)
    surface.dispose(true)
    surface.dispose()
    expect(held).toHaveBeenLastCalledWith(0)
    expect(pool.releaseSharedDiceBox).toHaveBeenCalledExactlyOnceWith(lease, true)
})
