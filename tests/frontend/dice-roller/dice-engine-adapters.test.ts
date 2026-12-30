/** @vitest-environment happy-dom */
import { describe, expect, it, vi } from "vitest"
import { adapter, createBox, type Runtime } from "@/features/dice-roller/visual/adapters"
import { compareFaces } from "@/features/dice-roller/visual/benchmark"
import { placeSettled } from "@/features/dice-roller/visual/placement"
import type { DiceRollResponse } from "@/features/dice-roller/types"

const roll: DiceRollResponse = {
    rollId: "percentile", terms: [{ dice: "d100", quantity: 1, results: [10] }],
    total: 10, diceTotal: 10, mode: "normal", modifier: 0, createdAt: "",
}

describe("adaptadores 3D", () => {
    it('reserva espaço inferior sem deslocar o dado que já cabe',()=>{
        const body={position:{x:0,y:-70},boundingRadius:12}
        expect(placeSettled({body},new Set(),{x:200,y:100},.25)).toBe(true)
        expect(body.position.y).toBeGreaterThanOrEqual(-32)
        expect(placeSettled({body},new Set(),{x:200,y:100},.25)).toBe(false)
    })
    it("envia ao Iagows somente opções compatíveis com o contrato fechado do construtor", async () => {
        const initialize = vi.fn()
        const ctor = vi.fn(function () { return { initialize } })
        vi.doMock("@iagows/3d-dice-ts", () => ({ default: ctor }))
        try {
            const host = document.createElement("div")
            host.id = "lab"
            await createBox("iagows", host, false)
            expect(ctor).toHaveBeenCalledWith("#lab", expect.objectContaining({ sounds: false, theme: expect.any(Object) }))
            for (const key of ["enableDiceSelection", "enableDiceDrag", "theme_customColorset"]) {
                expect(ctor.mock.calls[0].at(1)).not.toHaveProperty(key)
            }
            expect(initialize).toHaveBeenCalledOnce()
        } finally {
            vi.doUnmock("@iagows/3d-dice-ts")
        }
    })

    it.each(["iagows", "original"] as const)("%s envia dezenas e unidades, preserva zeros e remove pelos índices", async engine => {
        const remove = vi.fn(async () => {})
        const diceList: NonNullable<Runtime["diceList"]> = []
        const box = { diceList, initialize: vi.fn(), remove, updateConfig: vi.fn(), roll: vi.fn(async () => {
            diceList.push(...[10, 0].map(value => ({ getFaceValue: () => ({value}) })))
        }) }
        const visual = adapter(engine, box)
        const faces = await visual.roll(roll, "#bb0000")
        expect(compareFaces(roll, faces)).toBe(true)
        expect(box.roll.mock.calls[0].at(0)).toBe("1d100+1d10@10,10!!")
        visual.remove(roll.rollId)
        expect(remove).toHaveBeenCalledWith([0, 1])
        expect(roll.total).toBe(10)
    })

    it("corrige a dezena divergente na orientação do corpo e do mesh, sem sortear", async () => {
        const body = { set: vi.fn() }
        const mesh = { set: vi.fn() }
        const diceList: NonNullable<Runtime["diceList"]> = []
        const visual = adapter("lambersond", { diceList, initialize: vi.fn(), detachFromGroups: vi.fn(), async roll(_notation, options) {
            diceList.push({ shape: "d10", quaternion: mesh, body: { quaternion: body },
                geometry: { groups: [{ start: 0, materialIndex: 1 }], getAttribute: () => ({ array: [1, 0, 0] }), dispose: vi.fn() },
                getFaceValue: () => ({ value: body.set.mock.calls.length ? 10 : 90 }),
            }, { getFaceValue: () => ({ value: 10 }) })
            const callbacks = options as { onSpawned(): void }
            callbacks.onSpawned()
        } })
        expect(await visual.roll(roll)).toEqual([10, 10])
        expect(body.set).toHaveBeenCalledWith(0, expect.closeTo(-Math.SQRT1_2), 0, expect.closeTo(Math.SQRT1_2))
        expect(mesh.set.mock.calls).toEqual(body.set.mock.calls)
    })

    it("afasta só o recém-chegado quando grupos independentes param na mesma posição", () => {
        const die = () => ({ body: { position: { x: 0, y: 0 }, boundingRadius: 45 }, position: { x: 0, y: 0 } })
        const first = die(), second = die()
        expect(placeSettled(second, new Set([first]), { x: 240, y: 190 })).toBe(true)
        expect(first).toEqual(die())
        expect(Math.hypot(second.position.x, second.position.y)).toBeGreaterThanOrEqual(90)
        expect(second.position).toEqual(second.body.position)
    })

    it("troca as sombras só quando muda e devolve o motor com elas", () => {
        const box = { initialize: vi.fn(), roll: vi.fn(), enableShadows: vi.fn(), disableShadows: vi.fn() }
        const visual = adapter("lambersond", box, true)
        visual.shadows(true)
        visual.shadows(false)
        visual.shadows(false)
        expect(box.disableShadows).toHaveBeenCalledOnce()
        expect(box.enableShadows).not.toHaveBeenCalled()
        visual.shadows(true)
        expect(box.enableShadows).toHaveBeenCalledOnce()
        // Os outros motores não têm esse ajuste.
        expect(() => adapter("iagows", { initialize: vi.fn(), roll: vi.fn() }).shadows(false)).not.toThrow()
    })
})
