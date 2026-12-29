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

    describe("motor sob demanda", () => {
        const idleMs = 1000
        function lazy(acquire?: () => Promise<Lease>) {
            const shadows = { enableShadows: vi.fn(), disableShadows: vi.fn() },
                events = { table: true, idleMs, error: vi.fn(), settled: vi.fn(), removed: vi.fn(), held: vi.fn() },
                release = vi.fn(),
                pending: (() => void)[] = [],
                diceList: { getFaceValue: () => { value: number } }[] = [],
                applyColorSet = vi.fn(),
                box: Runtime = {
                    ...shadows, diceList, initialize: async () => {}, detachFromGroups: vi.fn(), clearDice: () => { diceList.length = 0 },
                    DiceFactory: { colordata: { name: "base" }, applyColorSet },
                    removeDie(die) { diceList.splice(diceList.findIndex(item => item === die), 1) },
                    roll(notation, options) {
                        diceList.push({ getFaceValue: () => ({ value: parseInt(notation.split("@")[1]) }) })
                        ;(options as { onSpawned(): void }).onSpawned()
                        return new Promise<void>(resolve => pending.push(resolve))
                    },
                },
                get = vi.fn(acquire ?? (async () => ({ box, release })))
            return { surface: mountDiceSurface(document.createElement("div"), "lambersond", get, events), get, events, release, pending, diceList, applyColorSet, ...shadows }
        }
        const flush = () => vi.advanceTimersByTimeAsync(0)

        it("só pega o motor na primeira rolagem e o devolve limpo depois do repouso", async () => {
            vi.useFakeTimers()
            const { surface, get, events, release, pending, applyColorSet } = lazy()
            await vi.advanceTimersByTimeAsync(idleMs * 5)
            expect(get).not.toHaveBeenCalled()
            surface.roll(blue, { dwellMs: 100 })
            await flush()
            pending[0]()
            await vi.advanceTimersByTimeAsync(100)
            expect(events.removed).toHaveBeenCalledWith("blue")
            // Uma rolagem em sequência aproveita o mesmo motor.
            await vi.advanceTimersByTimeAsync(idleMs - 1)
            surface.roll(red, { dwellMs: 100 })
            await flush()
            pending[1]()
            await vi.advanceTimersByTimeAsync(100 + idleMs)
            expect(get).toHaveBeenCalledOnce()
            expect(release).toHaveBeenCalledExactlyOnceWith(false)
            expect(applyColorSet).toHaveBeenLastCalledWith({ name: "base" })
            expect(events.held).toHaveBeenLastCalledWith(0)
            expect(vi.getTimerCount()).toBe(0)
            surface.roll(result("green", 8))
            expect(get).toHaveBeenCalledTimes(2)
            surface.dispose()
        })
        it("o econômico tira as sombras sem mexer no que está no ar, e o motor volta com elas", async () => {
            vi.useFakeTimers()
            const { surface, pending, release, enableShadows, disableShadows } = lazy()
            surface.roll(blue, { dwellMs: 100 })
            await flush()
            surface.roll(red, { dwellMs: 100, economic: true })
            await flush()
            expect(disableShadows).not.toHaveBeenCalled()
            pending.forEach(done => done())
            await flush()
            surface.roll(result("green", 8), { dwellMs: 100, economic: true })
            await flush()
            expect(disableShadows).toHaveBeenCalledOnce()
            pending[2]()
            await vi.advanceTimersByTimeAsync(100 + idleMs)
            expect(enableShadows).toHaveBeenCalledOnce()
            expect(release).toHaveBeenCalledWith(false)
            surface.dispose()
        })
        it("sem memória, descarta o motor parado e poupa o que está no ar", async () => {
            vi.useFakeTimers()
            const { surface, pending, release, events } = lazy()
            surface.roll(blue, { dwellMs: 5000 })
            await flush()
            expect(surface.rest()).toBe(false)
            pending[0]()
            await flush()
            expect(surface.rest()).toBe(true)
            expect(surface.rest()).toBe(false)
            expect(release).toHaveBeenCalledExactlyOnceWith(true)
            expect(events.removed).toHaveBeenCalledWith("blue")
            expect(events.settled).toHaveBeenCalledOnce()
            surface.dispose()
        })
        it("concluir revela tudo uma vez e ignora o fim tardio da animação", async () => {
            vi.useFakeTimers()
            const { surface, pending, release, events, diceList } = lazy()
            surface.roll(blue, { dwellMs: 100 })
            surface.roll(red, { dwellMs: 100 })
            await flush()
            surface.conclude()
            expect(events.settled.mock.calls.map(([roll, , faces]) => [roll.rollId, faces])).toEqual([["blue", undefined], ["red", undefined]])
            expect(diceList).toHaveLength(0)
            pending.forEach(done => done())
            await vi.advanceTimersByTimeAsync(VISUAL_TIMEOUT_MS)
            expect(events.settled).toHaveBeenCalledTimes(2)
            expect(events.error).not.toHaveBeenCalled()
            expect(release).toHaveBeenCalledExactlyOnceWith(true)
            surface.dispose()
        })
        it("com o motor a caminho, avisa os dados só quando aparecem", async () => {
            vi.useFakeTimers()
            let arrive!: (lease: Lease) => void
            const { surface, events, pending } = lazy(() => new Promise(resolve => (arrive = resolve))),
                appeared = vi.fn(),
                diceList: { getFaceValue: () => { value: number } }[] = []
            Object.assign(events, { appeared })
            surface.roll(blue)
            await vi.advanceTimersByTimeAsync(3000)
            expect(appeared).not.toHaveBeenCalled()
            arrive({ release: vi.fn(), box: { diceList, initialize: async () => {}, detachFromGroups: vi.fn(), roll: (_, options) => {
                diceList.push({ getFaceValue: () => ({ value: 7 }) })
                ;(options as { onSpawned(): void }).onSpawned()
                return new Promise<void>(resolve => pending.push(resolve))
            } } })
            await flush()
            expect(appeared).toHaveBeenCalledExactlyOnceWith("blue")
            surface.dispose()
        })
        it("concluir com o motor a caminho descarta o que chegar depois", async () => {
            vi.useFakeTimers()
            let arrive!: (lease: Lease) => void
            const { surface, events } = lazy(() => new Promise(resolve => (arrive = resolve))),
                release = vi.fn(),
                roll = vi.fn()
            surface.roll(blue, { dwellMs: 100 })
            expect(surface.rest()).toBe(false)
            surface.conclude()
            expect(events.settled).toHaveBeenCalledOnce()
            arrive({ release, box: { initialize: async () => {}, roll } })
            await flush()
            expect(release).toHaveBeenCalledExactlyOnceWith(true)
            expect(roll).not.toHaveBeenCalled()
            surface.dispose()
        })
    })
})
