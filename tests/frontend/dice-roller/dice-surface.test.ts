/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest"
import { mountDiceSurface, VISUAL_TIMEOUT_MS, type Lease } from "@/features/dice-roller/visual/dice-surface"
import type { Runtime } from "@/features/dice-roller/visual/adapters"
import type { DiceRollResponse } from "@/features/dice-roller/types"

function result(id: string, value: number): DiceRollResponse {
    return { rollId: id, terms: [{ dice: "d20", quantity: 1, results: [value] }], mode: "normal", diceTotal: value, modifier: 0, total: value, createdAt: "" }
}
const blue = result("blue", 19)
const red = result("red", 1)

function setup(acquire?: () => Promise<Lease>,table=false) {
    const host = document.createElement("div")
    const canvas = document.createElement("canvas")
    host.appendChild(canvas)
    const events = { table,error: vi.fn(), settled: vi.fn(), started: vi.fn(), ready: vi.fn() }
    const release = vi.fn()
    const pending: (() => void)[] = []
    const diceList: { getFaceValue: () => { value: number } }[] = []
    const roll = vi.fn((notation: string, options?: { onSpawned?: () => void }) => {
        const value = parseInt(notation.split("@")[1])
        diceList.push({ getFaceValue: () => ({ value }) })
        options?.onSpawned?.()
        return new Promise<void>(resolve => pending.push(resolve))
    })
    const setDimensions = vi.fn()
    const box: Runtime = { initialize: async () => {}, diceList, setDimensions, roll, detachFromGroups: vi.fn(), clearDice: () => { diceList.length = 0 },
        removeDie(die) { diceList.splice(diceList.findIndex(item => item === die), 1) } }
    const surface = mountDiceSurface(host, "lambersond", acquire ?? (() => ({ box, release })), events)
    return { box, host, canvas, surface, events, release, roll, pending, setDimensions, diceList, values: () => diceList.map(d => d.getFaceValue().value) }
}

afterEach(() => vi.useRealTimers())

describe("superfície de dados", () => {
    it.each([
        { table: true, quantity: 1, scale: 1.55 },
        // 440 × 275 / 40 dados físicos = 55 × 55 px por dado.
        { table: true, quantity: 20, scale: 0.5 },
        { table: false, quantity: 20, scale: 1 },
    ])("dimensiona mundo e câmera no palco compacto (mesa=$table, quantidade=$quantity)", async ({ table, quantity, scale }) => {
        const { box, host, surface, setDimensions, pending } = setup(undefined, table)
        Object.defineProperties(host, { clientWidth: { value: 440 }, clientHeight: { value: 275 } })
        box.container = host
        const makeCamera = () => ({ position: { z: 800 }, far: 2400, fov: 20, updateProjectionMatrix: vi.fn() })
        let camera = makeCamera()
        setDimensions.mockImplementation(() => { box.camera = camera = makeCamera() })
        surface.resize()
        surface.roll(quantity === 1 ? blue : {
            ...blue, terms: [{ dice: "d100", quantity, results: Array(quantity).fill(19) }],
            diceTotal: 19 * quantity, total: 19 * quantity,
        })
        await vi.waitFor(() => expect(pending).toHaveLength(1))
        expect(setDimensions).toHaveBeenLastCalledWith({ x: 440 / scale, y: 275 / scale })
        expect(camera.fov).toBe(table ? 4 : 20)
        const halfHeight = camera.position.z * Math.tan(camera.fov * Math.PI / 360)
        expect(halfHeight).toBeCloseTo(800 * Math.tan(Math.PI / 18))
        expect(camera.far).toBeCloseTo(3 * camera.position.z)
        expect(camera.updateProjectionMatrix).toHaveBeenCalledTimes(table ? 1 : 0)
        pending[0]()
        surface.dispose()
    })
    it('aplica temas independentes por autor na mesa',async()=>{
        const {surface,roll,pending}=setup(undefined,true)
        surface.roll(blue,{color:'#60a5fa'});surface.roll(red,{color:'#340011'})
        await vi.waitFor(()=>expect(pending).toHaveLength(2))
        expect(roll.mock.calls.map(c=>c[1])).toMatchObject([{theme:{theme_customColorset:{background:'#60a5fa',foreground:'#000000'}}},{theme:{theme_customColorset:{background:'#340011',foreground:'#ffffff'}}}])
        pending.forEach(done=>done());surface.dispose()
    })
    it("mantém dois grupos, resolve fora de ordem, deduplica e retira só o grupo escolhido", async () => {
        const { surface, events, pending, roll, values, release } = setup()
        surface.roll(blue, { color: "#0000ff" })
        surface.roll({ ...blue })
        surface.roll(red, { color: "#ff0000" })
        await vi.waitFor(() => expect(pending).toHaveLength(2))
        expect(roll.mock.calls.map(call => call[1])).toMatchObject(["#0000ff", "#ff0000"].map(background => ({ theme: { theme_customColorset: { background } } })))
        expect(values()).toEqual([19, 1])
        pending[1]()
        await vi.waitFor(() => expect(events.settled).toHaveBeenCalledWith(red, expect.any(Number), [1]))
        surface.remove("red")
        expect(values()).toEqual([19])
        pending[0]()
        await vi.waitFor(() => expect(events.settled).toHaveBeenLastCalledWith(blue, expect.any(Number), [19]))
        surface.dispose()
        expect(release).toHaveBeenCalledWith(false)
    })

    it("redimensiona o próprio palco, ignora tamanho zero e expira cada grupo separadamente", async () => {
        vi.useFakeTimers()
        const { host, surface, setDimensions, values, pending } = setup()
        const size = (width: number) => {
            Object.defineProperty(host, "clientWidth", { value: width, configurable: true })
            Object.defineProperty(host, "clientHeight", { value: 240, configurable: true })
            surface.resize()
        }
        size(0); size(240)
        surface.roll(blue, { dwellMs: 100 })
        surface.roll(red)
        await vi.advanceTimersByTimeAsync(0)
        size(450)
        pending.forEach(finish => finish())
        await vi.advanceTimersByTimeAsync(101)
        size(320)
        expect(setDimensions).toHaveBeenCalledTimes(3)
        expect(setDimensions.mock.calls.map(([s]) => s.x)).toEqual([240, 240, 320])
        expect(values()).toEqual([1])
        surface.dispose()
    })

    it("retira o primeiro dado se o segundo falhar antes de onSpawned e preserva os outros grupos", async () => {
        const { surface, roll, diceList, pending, events, values, release } = setup()
        surface.roll(blue)
        await vi.waitFor(() => expect(pending).toHaveLength(1))
        pending[0]()
        await vi.waitFor(() => expect(events.settled).toHaveBeenCalledTimes(1))

        const pair: DiceRollResponse = { ...result("pair", 9), terms: [{ dice: "d6", quantity: 2, results: [3, 6] }] }
        roll.mockImplementationOnce(async () => {
            diceList.push({ getFaceValue: () => ({ value: 3 }) })
            throw new Error("Falha na textura do segundo dado")
        })
        surface.roll(pair)
        surface.roll(red)
        await vi.waitFor(() => expect(pending).toHaveLength(2))
        expect(events.settled).toHaveBeenNthCalledWith(2, pair, expect.any(Number), undefined)
        expect(values()).toEqual([19, 1])
        pending[1]()
        await vi.waitFor(() => expect(events.settled).toHaveBeenLastCalledWith(red, expect.any(Number), [1]))
        surface.remove("red")
        expect(values()).toEqual([19])
        expect(release).not.toHaveBeenCalled()
        surface.dispose()
    })

    it("expira só o vermelho, mantém o azul em exibição e deixa o verde concluir", async () => {
        vi.useFakeTimers()
        const { surface, release, events, pending, values } = setup()
        const green = result("green", 8)
        surface.roll(blue, { dwellMs: VISUAL_TIMEOUT_MS + 500 })
        surface.roll(red)
        await vi.advanceTimersByTimeAsync(0)
        pending[0]()
        await vi.advanceTimersByTimeAsync(VISUAL_TIMEOUT_MS - 100)
        surface.roll(green)
        await vi.advanceTimersByTimeAsync(100)
        expect(values()).toEqual([19, 8])
        expect(release).not.toHaveBeenCalled()
        expect(events.error).not.toHaveBeenCalled()
        expect(events.settled).toHaveBeenNthCalledWith(2, red, expect.any(Number), undefined)
        pending[1]()
        pending[2]()
        await vi.advanceTimersByTimeAsync(500)
        expect(events.settled).toHaveBeenCalledTimes(3)
        expect(events.settled).toHaveBeenLastCalledWith(green, expect.any(Number), [8])
        expect(values()).toEqual([8])
        surface.dispose()
        expect(release).toHaveBeenCalledWith(false)
    })

    it("finaliza uma vez na perda do contexto e ignora a conclusão tardia", async () => {
        vi.useFakeTimers()
        const { canvas, surface, release, events, pending } = setup()
        surface.roll(blue)
        await vi.advanceTimersByTimeAsync(0)
        canvas.dispatchEvent(new Event("webglcontextlost"))
        expect(events.settled).toHaveBeenCalledWith(blue, expect.any(Number), undefined)
        expect(release).toHaveBeenCalledWith(true)
        pending[0]()
        await vi.advanceTimersByTimeAsync(VISUAL_TIMEOUT_MS)
        expect(events.settled).toHaveBeenCalledTimes(1)
        expect(events.error).toHaveBeenCalledTimes(1)
        surface.dispose()
    })

    it("preserva o resultado na falha de inicialização", async () => {
        const { surface, events } = setup(async () => { throw new Error("WebGL") })
        surface.roll(red)
        await vi.waitFor(() => expect(events.settled).toHaveBeenCalledWith(red, 0, undefined))
        surface.dispose()
    })

    it("recupera o palco no próximo resultado oficial sem reanimar o anterior", async () => {
        const roll = vi.fn(async () => [])
        const acquire = vi.fn<() => Promise<Lease>>()
            .mockRejectedValueOnce(new Error("WebGL"))
            .mockResolvedValueOnce({ box: { initialize: vi.fn(), roll }, release: vi.fn() })
        const { surface, events } = setup(acquire)
        surface.roll(blue)
        await vi.waitFor(() => expect(events.settled).toHaveBeenCalledTimes(1))
        surface.roll(red)
        await vi.waitFor(() => expect(events.settled).toHaveBeenCalledTimes(2))
        expect(roll).toHaveBeenCalledExactlyOnceWith("1d20@1!!")
        expect(events.error).toHaveBeenCalledOnce()
        surface.dispose()
    })

    it("solta a instância que ficou pronta só depois da desmontagem", async () => {
        const release = vi.fn()
        const {surface, events} = setup(async () => ({ box: { initialize: vi.fn(), roll: vi.fn() }, release }))
        surface.roll(red)
        surface.dispose()
        await vi.waitFor(() => expect(release).toHaveBeenCalledWith(true))
        expect(events.settled).not.toHaveBeenCalled()
    })

    it("limpa durante a animação e permite repetir o mesmo resultado sem aceitar o callback anterior", async () => {
        const {surface, pending, events} = setup()
        surface.roll(blue)
        await vi.waitFor(() => expect(pending).toHaveLength(1))
        surface.clear()
        surface.roll(blue)
        await vi.waitFor(() => expect(pending).toHaveLength(2))
        pending[0]()
        pending[1]()
        await vi.waitFor(() => expect(events.settled).toHaveBeenCalledTimes(1))
        surface.dispose()
    })
})
