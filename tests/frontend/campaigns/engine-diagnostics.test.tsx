/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import { WindowProvider } from "@/core/context/window-context"
import { DiagnosticsCollection } from "@/features/campaigns/components/table/DiagnosticsCollection"
import { EngineDiagnosticsButton } from "@/features/campaigns/components/table/EngineDiagnostics"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { Rank } from "@/features/campaigns/engine/resources"
import type { FrameRecord } from "@/features/campaigns/engine/frame-profiler"
import { ENOUGH } from "@/features/campaigns/engine/frame-samples"
import { mapUsage } from "@/features/campaigns/engine/map-telemetry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import type { Visual } from "@/features/campaigns/tools/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { EngineFailure, type EngineCore } from "@/features/vtt-engine/contracts"
import { enginePreferences, setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

const load = vi.fn<() => Promise<EngineCore>>()
let engine: TableEngine, leave: () => void
beforeEach(() => {
    localStorage.clear()
    setEnginePreference("grid", "auto")
    setEnginePreference("measurement", "auto")
    setEnginePreference("collision", "auto")
    setEnginePreference("map", "auto")
    setEnginePreference("light", "auto")
    setEnginePreference("sight", "auto")
    setEnginePreference("fog", "auto")
    setEnginePreference("compose", "auto")
    mapUsage.clear()
    setEnginePreference("movement", "auto")
    load.mockReset().mockImplementation(async () => createWasmCore(fakeExports()))
    engine = new TableEngine(load)
    leave = engine.enter()
})
afterEach(() => leave())

async function open() {
    renderWithQueryClient(
        <WindowProvider>
            <EngineDiagnosticsButton engine={engine} />
        </WindowProvider>,
    )
    const opener = screen.getByRole("button", { name: "Diagnóstico" })
    opener.focus()
    fireEvent.click(opener)
    return { opener, dialog: await screen.findByRole("dialog", { name: "Diagnóstico" }) }
}
const resource = (name: "grid" | "measurement" | "collision" | "map" | "movement" | "light" | "sight" | "fog" | "compose") => within(document.querySelector<HTMLElement>(`[data-engine-resource="${name}"]`)!)
const text = () => document.body.textContent
const measure = () =>
    act(() => {
        engine.begin("ruler")
        engine.aim(initialGrid, { x: 90, y: 10 }, "center", 1)
        const points = [{ x: 0, y: 0 }, { x: 140, y: 0 }],
            visual: Visual = { kind: "measure", points, options: { ...initialOptions, mode: "ruler" } }
        engine.preview(visual)
        engine.paint(visual)
        engine.live(initialGrid, points)
        engine.diagnostics.frame(4)
        engine.end({ grid: initialGrid, points })
    })

it("abrir não carrega nada e mostra os estados vazios", async () => {
    await open()
    expect(load).not.toHaveBeenCalled()
    for (const message of ["Movimente a régua para iniciar a amostra.", "Nenhuma medição realizada.", "Memória indisponível neste navegador.", "Motor não carregado"])
        expect(text()).toContain(message)
    expect(resource("grid").getByText("Nenhuma operação ainda")).toBeTruthy()
})
it("cada recurso tem a própria preferência, guardada no aparelho e separada do motor em uso", async () => {
    await open()
    measure()
    await waitFor(() => expect(text()).toContain("Meridiano 1.2.3"))
    expect(resource("grid").getByText("Clássico (TypeScript)")).toBeTruthy()
    fireEvent.click(resource("measurement").getByText("Clássico"))
    expect(JSON.parse(localStorage.getItem("dndicas:vtt-engine")!)).toEqual({ grid: "auto", measurement: "classic", collision: "auto", map: "auto", movement: "auto", light: "auto", sight: "auto", fog: "auto", compose: "auto" })
    measure()
    expect(resource("grid").getByText("Rust (WASM)")).toBeTruthy()
    expect(resource("measurement").getByText("Clássico (TypeScript)")).toBeTruthy()
    expect(resource("measurement").getByRole("status").textContent).toBe("O motor Rust não é usado neste recurso.")
})
it("escolher Rust carrega na hora; a falha é explicada e só tenta de novo a pedido", async () => {
    load.mockRejectedValueOnce(new EngineFailure("network"))
    await open()
    fireEvent.click(resource("measurement").getByText("Rust"))
    await waitFor(() => expect(resource("measurement").getByText(/Não foi possível carregar o motor Rust\. Usando o motor clássico temporariamente\./)).toBeTruthy())
    measure()
    expect(load).toHaveBeenCalledTimes(1)
    fireEvent.click(resource("measurement").getByRole("button", { name: /Tentar novamente/ }))
    await waitFor(() => expect(resource("measurement").getByText(/Motor Rust disponível/)).toBeTruthy())
    expect(load).toHaveBeenCalledTimes(2)
})
it("mostra a amostra, as medições e a memória; Zerar volta ao começo", async () => {
    await engine.runtime.request()
    await open()
    measure()
    await waitFor(() => expect(document.querySelector('[data-engine-frames="rust"]')?.textContent).toContain("1 quadros"))
    expect(document.querySelector('[data-engine-operations="grid-rust"]')).toBeTruthy()
    expect(text()).toContain("1 de 1 concluídas")
    expect(text()).toContain("0,1 MB (0,1 MB)")
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(text()).toContain("Nenhuma medição realizada."))
    expect(text()).toContain("0 de 0 concluídas")
})
it("os recursos da mesa aparecem à parte do heap, e Zerar mantém o que está em uso", async () => {
    await open()
    const { resources } = engine,
        held = () => document.querySelector("[data-engine-memory]")?.textContent
    act(() => {
        const scope = resources.scope(Rank.seen),
            item = resources.reserve(scope, 1024 * 1024, Rank.seen, 0, vi.fn())
        if (typeof item === "string") throw Error(item)
        resources.settle(item, vi.fn())
        resources.usage.cancelled()
        resources.strain("context")
    })
    await waitFor(() => expect(held()).toContain("Uso de memóriaReduzida"))
    expect(held()).toContain("1,0 MB · 0,0 MB · 0,0 MB")
    expect(held()).toContain("Trabalhos cancelados1")
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(held()).toContain("Trabalhos cancelados0"))
    expect(held()).toContain("1,0 MB · 0,0 MB · 0,0 MB")
})
it("mostra o pico do motor que trabalhou, mesmo que a cena tenha aberto por outro, e o alívio da faixa", async () => {
    await open()
    act(() => {
        const { resources } = engine,
            scope = resources.scope(Rank.seen, "large")
        resources.usage.enter("a", 9_000_000)
        resources.usage.opened()
        const item = resources.reserve(scope, 1024 * 1024, Rank.seen, 0, vi.fn())
        if (typeof item === "string") throw Error(item)
        resources.settle(item, vi.fn())
        scope.close()
    })
    const held = () => document.querySelector("[data-engine-memory]")?.textContent
    await waitFor(() => expect(held()).toContain("Cena grande · Clássico (imagem inteira) (0)pico de 1,0 MB"))
    expect(held()).toContain("Cena grande · liberações (por espaço · por falta de memória · no fim do uso)0 (0,0 MB) · 0 (0,0 MB) · 1 (1,0 MB)")
})
it("a colisão tem preferência, custo por faixa, preparação do índice e divergências próprias", async () => {
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    let wrong = false
    const prefix = (...n: number[]) => (wrong ? n[1] : base.meridiano_collision_prefix(...n))
    load.mockImplementation(async () => createWasmCore({ ...base, meridiano_collision_prefix: prefix } as unknown as WebAssembly.Exports))
    await open()
    expect(resource("collision").getByText("Colisão de tokens")).toBeTruthy()
    const token = { position: { x: 35, y: 35 }, rotation: 0, circle: true, size: { width: 1, height: 1 } },
        drag = (walls: [number, number, number, number][]) => act(() => {
            const view = engine.collision.walls(walls)
            view.begin()
            expect(view.prefix([token], [{ x: 140, y: 0 }], 70)).toBe(0)
            view.end()
        }),
        wall: [number, number, number, number] = [105, -70, 105, 140]
    drag([wall])
    await waitFor(() => expect(resource("collision").getByText(/Motor Rust disponível\. A troca vale a partir do próximo arraste\./)).toBeTruthy())
    drag(Array.from({ length: 60 }, () => wall))
    const rows = (kind: string) => document.querySelector(`[data-engine-operations="collision-${kind}"]`)?.textContent ?? ""
    await waitFor(() => expect(rows("rust")).toContain("51 a 250 obstáculos (1)"))
    expect(rows("classic")).toContain("1 a 50 obstáculos (1)")
    expect(rows("rust")).toContain("Preparação do índice (1)")
    const row = (label: string) => screen.getByText(label).nextElementSibling?.textContent
    expect(row("Conferidas com o clássico · divergências")).toBe("1 · 0")
    // A régua continua sem amostra: as contagens não se misturam.
    expect(text()).toContain("Nenhuma medição realizada.")
    wrong = true
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 5_000)
    drag([wall])
    vi.mocked(performance.now).mockRestore()
    await waitFor(() => expect(row("Conferidas com o clássico · divergências")).toBe("2 · 1"))
    expect(resource("collision").getByText(/O motor Rust respondeu diferente do clássico\./)).toBeTruthy()
    expect(resource("collision").getByText("Clássico (TypeScript)")).toBeTruthy()
    wrong = false
    fireEvent.click(resource("collision").getByRole("button", { name: /Tentar novamente/ }))
    await waitFor(() => expect(resource("collision").getByText(/Motor Rust disponível/)).toBeTruthy())
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(rows("rust")).toBe(""))
})
it("a movimentação tem preferência, contagem de arrastes, tempo até o desenho e limpeza próprias", async () => {
    await open()
    expect(resource("movement").getByText("Movimentação de tokens")).toBeTruthy()
    const token = {
            ...newToken({ kind: "pseudo", name: "t" }, "a", 1, { x: 35, y: 35 }, 1),
            color: "#fff", canMove: true, canFrame: false,
        },
        items = [token],
        view = engine.movement.view("cena"),
        drag = (outcome: "confirmed" | "refused", adjusted = false) => act(() => {
            const cmd = {}
            view.begin()
            view.aim()
            expect(view.carry(items, items, { x: 5, y: 0 })[0].position).toEqual({ x: 40, y: 35 })
            engine.diagnostics.shown()
            view.sent(cmd)
            view.end()
            engine.movementUsage.settle(cmd, outcome, adjusted)
        })
    view.confirm({ items, revision: 1 })
    drag("confirmed")
    await waitFor(() => expect(resource("movement").getByText(/Motor Rust disponível\. A troca vale a partir do próximo arraste\./)).toBeTruthy())
    drag("refused")
    drag("confirmed", true)
    const rows = (kind: string) => document.querySelector(`[data-engine-operations="movement-${kind}"]`)?.textContent ?? ""
    await waitFor(() => expect(rows("rust")).toContain("Confirmados1Recusados1Do ponteiro ao desenho (2)"))
    expect(rows("rust")).toContain("Arrastes iniciados2")
    expect(rows("classic")).toContain("Arrastes iniciados1Confirmados1")
    expect(screen.getByText("Solturas ajustadas pela mesa").nextElementSibling?.textContent).toBe("1")
    // A régua continua sem amostra.
    expect(text()).toContain("Nenhuma medição realizada.")
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(rows("rust")).toBe(""))
})
it("quem só assiste ao arraste de outra pessoa vê o custo da animação, à parte da colisão", async () => {
    await engine.runtime.request()
    await open()
    act(() => void engine.collision.crosses([[105, -70, 105, 140]], [], { x: 0, y: 0 }, { x: 200, y: 0 }))
    const rows = () => document.querySelector('[data-engine-operations="crossing"]')?.textContent ?? ""
    await waitFor(() => expect(rows()).toContain("1 a 50 obstáculos (1)"))
    expect(rows()).toContain("Clássico (TypeScript)")
    expect(rows()).toContain("Preparação do índice (1)")
    expect(document.querySelector('[data-engine-operations^="collision-"]')).toBeNull()
    expect(resource("collision").getByText("Nenhuma operação ainda")).toBeTruthy()
})
it("Esc fecha e devolve o foco ao botão", async () => {
    const { opener, dialog } = await open()
    dialog.focus()
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Diagnóstico" })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(opener))
})
it("a memória acompanha o núcleo com a janela aberta, sem nenhuma medição", async () => {
    await open()
    expect(text()).toContain("Motor não carregado")
    fireEvent.click(screen.getByRole("button", { name: "Carregar o motor Rust agora" }))
    await waitFor(() => expect(text()).toContain("0,1 MB (0,1 MB)"))
    expect(text()).not.toContain("Motor não carregado")
    expect(text()).toContain("Nenhuma medição realizada.")
    // Nova tentativa solta o núcleo anterior enquanto o outro não chega.
    load.mockReturnValueOnce(new Promise(() => {}))
    act(() => void engine.runtime.retry())
    expect(text()).toContain("Motor não carregado")
})
it("medição aberta no Rust e concluída no clássico aparece à parte", async () => {
    load.mockImplementation(async () => createWasmCore(fakeExports({ meridiano_trail_reach: () => 0 })))
    await engine.runtime.request()
    await open()
    measure()
    const row = (label: string) => screen.getByText(label).nextElementSibling?.textContent
    await waitFor(() => expect(row("Iniciadas no Rust e concluídas no clássico")).toBe("1"))
    expect(row("Medições · Rust (WASM)")).toBe("0 de 1 concluídas")
    expect(row("Medições · Clássico (TypeScript)")).toBe("0 de 0 concluídas")
})

it("mostra a preferência e as aberturas de mapas, separadas por lugar e motor", async () => {
    await open()
    expect(text()).toContain("Nenhum mapa aberto desde o início da amostra.")
    expect(resource("map").getByText("O motor Rust carrega ao abrir um mapa grande.")).toBeTruthy()
    fireEvent.click(resource("map").getByText("Clássico"))
    expect(JSON.parse(localStorage.getItem("dndicas:vtt-engine")!)).toMatchObject({ grid: "auto", map: "classic" })
    act(() => {
        const table = mapUsage.open("table", () => "rust")
        table.buffers(2 * 1024 * 1024)
        table.usable()
        table.refined()
        mapUsage.open("preparation", () => "direct").end()
    })
    const row = (name: string) => document.querySelector(`[data-engine-maps="${name}"]`)!.textContent
    expect(row("table-rust")).toMatch(/Mesa · Progressivo · Rust \(WASM\).*1 de 1.*2,0 MB/)
    expect(row("preparation-direct")).toMatch(/Preparação · Clássico \(imagem inteira\).*0 de 1.*Canceladas1/)
    fireEvent.click(screen.getByRole("button", { name: /Zerar amostra/ }))
    expect(document.querySelector("[data-engine-maps]")).toBeNull()
})
it("com o original em falha, o mapa aguarda nova tentativa em vez de parecer que ainda abre", async () => {
    await open()
    let opening!: ReturnType<typeof mapUsage.open>
    const shows = (label: string | null) => ["Abrindo…", "Aguardando nova tentativa"].forEach((other) => expect(!!screen.queryByText(other)).toBe(other === label))
    act(() => void (opening = mapUsage.open("table", () => "rust")))
    shows("Abrindo…")
    act(() => (opening.usable(), opening.interrupted()))
    shows("Aguardando nova tentativa")
    act(() => opening.resumed())
    shows("Abrindo…")
    act(() => opening.interrupted())
    shows("Aguardando nova tentativa")
    act(() => (opening.resumed(), opening.refined()))
    shows(null)
    expect(document.querySelector('[data-engine-maps="table-rust"]')!.textContent).toMatch(/1 de 1.*Falhas · recuperações2 · 0/)
})
it("mostra a iluminação: escolha própria, custo por motor, falha com nova tentativa e reinício", async () => {
    let broken = false
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    load.mockImplementation(async () => createWasmCore({ ...base, meridiano_light_master: (...n: number[]) => (broken ? 0 : base.meridiano_light_master(...n)) } as never))
    await open()
    expect(text()).toContain("Mova uma luz ou abra uma porta no mapa do mestre para iniciar a amostra.")
    expect(resource("light").getByText("O motor Rust carrega na primeira luz acesa no mapa do mestre.")).toBeTruthy()
    const scene = engine.light.open(),
        light = () => act(() => {
            scene.tile([{ origin: { x: 5, y: 5 }, radius: 9, bright: 4, power: 1, color: [1, 1, 1], direction: 0, angle: 360 }], { base: 0, level: 0.42, floor: 0.42, color: [1, 1, 1] }, [0, 0, 16, 16], 1)
            scene.watch!.lit({ ms: 1, reduced: 1, refined: 0, pending: false })
            scene.watch!.drawn(2)
        })
    const rows = (kind: string) => document.querySelector(`[data-engine-light="${kind}"]`)?.textContent ?? ""
    light()
    await waitFor(() => expect(resource("light").getByText(/Motor Rust disponível\. A troca vale a partir da próxima mudança de luz\./)).toBeTruthy())
    await waitFor(() => expect(rows("classic")).toContain("1 fonte (1)"))
    light()
    await waitFor(() => expect(rows("rust")).toContain("Regiões calculadas1"))
    expect(rows("rust")).toContain("Regiões em resolução menor · refinadas1 · 0")
    broken = true
    light()
    expect(resource("light").getByText(/O motor Rust devolveu uma resposta inválida\./)).toBeTruthy()
    expect(resource("grid").queryByRole("button", { name: /Tentar novamente/ })).toBeNull()
    const row = (label: string) => screen.getByText(label).nextElementSibling?.textContent
    expect(row("Falhas na luz · retornos ao clássico")).toBe("1 · 1")
    broken = false
    fireEvent.click(resource("light").getByRole("button", { name: /Tentar novamente/ }))
    await waitFor(() => expect(resource("light").getByText(/Motor Rust disponível/)).toBeTruthy())
    fireEvent.click(resource("light").getByText("Clássico"))
    expect(JSON.parse(localStorage.getItem("dndicas:vtt-engine")!)).toMatchObject({ light: "classic", collision: "auto" })
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(rows("rust")).toBe(""))
    expect(row("Falhas na luz · retornos ao clássico")).toBe("0 · 0")
    scene.release()
})
it("mostra a visão: escolha própria, tipo de visão, custo por motor e falha com nova tentativa", async () => {
    let broken = false
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    load.mockImplementation(async () => createWasmCore({ ...base, meridiano_sight_area: (...n: number[]) => (broken ? 0 : base.meridiano_sight_area(...n)) } as never))
    await open()
    expect(text()).toContain("Mova um token como jogador, ou em Ver como, para iniciar a amostra.")
    expect(resource("sight").getByText("O motor Rust carrega ao abrir o mapa como jogador ou em Ver como.")).toBeTruthy()
    const scene = engine.sight.open(),
        look = () => act(() => {
            scene.area([{ origin: { x: 5, y: 5 }, radius: 9, direction: 0, angle: 360, dark: 4 }], [], [0, 0, 16, 16], 1)
            scene.watch!.seen({ ms: 1, reduced: 1, refined: 0, pending: false, painted: true, shared: true, dark: true })
            scene.watch!.drawn()
        })
    const rows = (kind: string) => document.querySelector(`[data-engine-sight="${kind}"]`)?.textContent ?? "",
        row = (label: string) => screen.getByText(label).nextElementSibling?.textContent
    // Relógio parado: a espera pela carga do motor não pode separar os dois olhares em dois períodos.
    const clock = vi.spyOn(performance, "now").mockReturnValue(1000)
    look()
    await waitFor(() => expect(resource("sight").getByText(/Motor Rust disponível\. A troca vale a partir da próxima mudança na visão\./)).toBeTruthy())
    look()
    await waitFor(() => expect(rows("rust")).toContain("Recortes calculados1"))
    expect([row("Períodos com visão individual"), row("Períodos com visão compartilhada"), row("Com visão no escuro")]).toEqual(["0", "1", "1"])
    clock.mockRestore()
    broken = true
    look()
    expect(resource("sight").getByText(/O motor Rust devolveu uma resposta inválida\./)).toBeTruthy()
    expect(resource("light").queryByRole("button", { name: /Tentar novamente/ })).toBeNull()
    expect(row("Falhas na visão · retornos ao clássico")).toBe("1 · 1")
    broken = false
    fireEvent.click(resource("sight").getByRole("button", { name: /Tentar novamente/ }))
    await waitFor(() => expect(resource("sight").getByText(/Motor Rust disponível/)).toBeTruthy())
    fireEvent.click(resource("sight").getByText("Clássico"))
    expect(JSON.parse(localStorage.getItem("dndicas:vtt-engine")!)).toMatchObject({ sight: "classic", light: "auto" })
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(rows("rust")).toBe(""))
    scene.release()
})
it("mostra a névoa: escolha própria, custo por motor e falha que não derruba a visão", async () => {
    let broken = false
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>
    load.mockImplementation(async () => createWasmCore({ ...base, meridiano_fog_darken: (...n: number[]) => (broken ? 0 : base.meridiano_fog_darken(...n)) } as never))
    await open()
    expect(resource("fog").getByText("O motor Rust carrega ao mostrar a primeira área lembrada.")).toBeTruthy()
    const scene = engine.fog.open(),
        block = () => act(() => void scene.darken(new Uint8ClampedArray(16), new Uint8ClampedArray(16).fill(255), false))
    const rows = (kind: string) => document.querySelector(`[data-engine-fog="${kind}"]`)?.textContent ?? "",
        row = (label: string) => screen.getByText(label).nextElementSibling?.textContent
    block()
    await waitFor(() => expect(resource("fog").getByText(/A troca vale a partir da próxima lembrança composta\./)).toBeTruthy())
    block()
    await waitFor(() => expect(rows("rust")).toContain("Blocos compostos1"))
    expect(rows("classic")).toContain("Blocos compostos1")
    broken = true
    block()
    expect(resource("fog").getByText(/O motor Rust devolveu uma resposta inválida\./)).toBeTruthy()
    expect(resource("sight").queryByRole("button", { name: /Tentar novamente/ })).toBeNull()
    expect(row("Falhas na névoa · retornos ao clássico")).toBe("1 · 1")
    fireEvent.click(resource("fog").getByText("Clássico"))
    expect(JSON.parse(localStorage.getItem("dndicas:vtt-engine")!)).toMatchObject({ fog: "classic", sight: "auto" })
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(rows("rust")).toBe(""))
    scene.release()
})
it("Composição da mesa: vazia no começo, por motor depois, e Zerar limpa", async () => {
    await open()
    expect(text()).toContain("Mova a câmera ou um token para iniciar a amostra.")
    expect(resource("compose").getByText("Nenhuma operação ainda")).toBeTruthy()
    act(() => {
        engine.composeUsage.composed("rust", 2, 5, [{ full: false, regions: 3, area: 200, reused: 150 }])
        engine.composeUsage.interrupt()
    })
    await waitFor(() => expect(document.querySelector('[data-engine-compose="rust"]')?.textContent).toContain("75,0%"))
    expect(document.querySelector('[data-engine-compose="rust"]')?.textContent).toContain("0 · 1")
    expect(document.querySelector('[data-engine-compose="classic"]')).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(document.querySelector('[data-engine-compose="rust"]')).toBeNull())
})
it("Dados e efeitos: vazio no começo, conclusões e custo depois, e Zerar limpa", async () => {
    await open()
    expect(text()).toContain("Role dados enquanto move o mapa para iniciar a amostra.")
    const facts = () => document.querySelector("[data-engine-dice]")?.textContent,
        costs = () => document.querySelector('[data-engine-dice-frames="rust-partial"]')?.textContent
    act(() => {
        engine.diceUsage.begin()("animated")
        engine.diceUsage.begin()("failure")
        engine.dice.frame({ kind: "rust", ms: 2, waited: 17, askedAt: performance.now() - 17, moved: true, full: false })
    })
    await waitFor(() => expect(facts()).toContain("Resultados recebidos2"))
    expect(facts()).toContain("Em 3D até o fim1")
    expect(facts()).toContain("Só o total: falha no 3D1")
    expect(costs()).toContain("Amostra insuficiente")
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(facts()).toContain("Resultados recebidos0"))
    expect(costs()).toBeUndefined()
})
const framed = (light: number, kind: "classic" | "rust", over: Partial<FrameRecord> = {}): FrameRecord => ({
    activity: "tokens",
    complexity: "medium",
    quality: "high",
    scene: 1,
    waited: 2,
    draw: light + 1,
    spent: new Map([["light", light], ["grid", 1]]),
    bridge: kind === "rust" ? new Map([["light", { calls: 2, input: 1, call: 3, output: 1, sent: 2048, received: 4096 }]]) : new Map(),
    kinds: { light: kind },
    interval: 20,
    surfaces: [{ full: false, regions: 1, area: 100, reused: 25 }] as unknown as FrameRecord["surfaces"],
    ...over,
})
const frames = (times: number, ...args: Parameters<typeof framed>) => act(() => void Array.from({ length: times }, () => engine.samples.frame(framed(...args))))
const frameRow = (id: string) => document.querySelector(`[data-frame-row="${id}"]`)?.textContent

it("quadros da mesa: o que foi coletado com o Diagnóstico fechado aparece ao abrir, com a etapa mais cara", async () => {
    frames(ENOUGH, 9, "rust")
    await open()
    expect(frameRow("light-rust")).toContain("Iluminação e sombras · Rust30")
    expect(frameRow("light-rust")).toContain("90,0%")
    expect(frameRow("map-none")).toBeUndefined()
    expect(text()).toContain("Etapa mais caraIluminação e sombras · 90,0% do desenho")
    expect(text()).toContain("Quadros por segundo em movimento50,0")
    expect(text()).toContain("Sem referência comparável.")
    expect(text()).not.toContain("Amostra insuficiente nesta atividade.")
    fireEvent.click(screen.getByRole("button", { name: "Ver chamadas ao WASM" }))
    expect(frameRow("wasm-light-rust")).toContain("2,0 KB · 4,0 KB")
})
it("quadros da mesa: compara os motores só no mesmo contexto e avisa da amostra pequena", async () => {
    frames(ENOUGH, 9, "classic", { scene: 2 })
    frames(ENOUGH, 9, "classic")
    frames(3, 4, "rust")
    await open()
    expect(frameRow("compare-light")).toContain("30 · 3 (insuficiente)")
    expect(frameRow("compare-light")).toContain("9,0 ms · 9,0 ms")
    fireEvent.click(screen.getByRole("combobox", { name: "Atividade e cena" }))
    fireEvent.click(await screen.findByRole("option", { name: /cena 2/ }))
    await waitFor(() => expect(frameRow("compare-light")).toBeUndefined())
    expect(text()).toContain("Sem referência comparável.")
})
it("quadros da mesa: sem atividade, perdas, envio desligado e Zerar", async () => {
    await open()
    const state = () => document.querySelector("[data-frame-collection]")?.textContent
    expect(state()).toContain("Sem atividade no período.")
    expect(state()).toContain("Envio ao Opex desativado aqui. Os dados ficam só neste aparelho.")
    frames(1, 9, "classic")
    act(() => engine.samples.dropped())
    await waitFor(() => expect(state()).toContain("Coleta parcial: 1 quadros fora da amostra."))
    expect(state()).toContain("Amostra insuficiente nesta atividade.")
    fireEvent.click(screen.getByRole("button", { name: "Zerar amostra" }))
    await waitFor(() => expect(state()).toContain("Sem atividade no período."))
    expect(state()).not.toContain("Coleta parcial")
})
it("quadros da mesa: o recebimento só aparece com a confirmação do Opex, e Zerar não o apaga", async () => {
    const reply = { result: null as string | null, enabled: true, publication: "pub", generation: "5b0c8f0e-6a53-4c0e-9d57-0d3f1f1b7a01", period: 0, rates: [1], available: true, now: Date.now(), batch: null as string | null, accepted: 0, discarded: 0, confirmed: [] as string[], lost: [] as string[] },
        send = vi.fn(async () => Response.json({ success: true, data: reply }))
    vi.stubGlobal("fetch", send)
    let stop = () => {}
    try {
        const state = () => document.querySelector("[data-frame-collection]")?.textContent
        await open()
        vi.useFakeTimers()
        const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
        act(() => void (stop = engine.collection.start("c1", { enabled: true, sampleRate: 1, publication: "pub" })))
        await pass(0)
        expect(state()).toContain("Envio ao Opex ativo")
        act(() => engine.collection.window.dropped())
        reply.batch = "e1"
        reply.accepted = 1
        await pass(60_000)
        expect(state()).toContain("Aguardando a confirmação do Opex.")
        expect(state()).not.toContain("Recebimento confirmado")
        reply.batch = null
        reply.confirmed = ["e1"]
        await pass(60_000)
        expect(state()).toContain("Recebimento confirmado pelo Opex")
        act(() => engine.clear())
        expect(state()).toContain("Recebimento confirmado pelo Opex")
        act(() => engine.collection.window.dropped())
        reply.available = false
        await pass(60_000)
        // Nada ficou à espera: a mesa parada não vai tentar de novo.
        expect(state()).toContain("Envio ao Opex indisponível na última tentativa. O próximo sai quando houver novas medições.")

        // Desligado antes do envio, depois um reinício do servidor, e por fim religado: cada desfecho fica na própria linha.
        const confirmed = state()!.match(/Recebimento confirmado pelo Opex às [\d:]+/)![0]
        act(() => engine.collection.window.dropped())
        Object.assign(reply, { available: true, enabled: false, result: "refused", confirmed: [], accepted: 0 })
        await pass(60_000)
        expect(state()).toContain("Envio ao Opex desativado. As novas medições ficam só neste aparelho.")
        expect(state()).toContain("Envio parcial: 1 medições não chegaram.")
        Object.assign(reply, { enabled: true, result: null })
        await pass(60_000)
        expect(state()).not.toContain("Envio ao Opex desativado")
        act(() => engine.collection.window.dropped())
        reply.result = "unknown"
        await pass(60_000)
        act(() => engine.clear())
        expect(state()).toContain("Desfecho indisponível: 1 medições enviadas ficaram sem resposta.")
        expect(state()).toContain("Envio parcial: 1 medições não chegaram.")
        expect(state()).toContain(confirmed)
    } finally {
        act(() => stop())
        vi.useRealTimers()
        vi.unstubAllGlobals()
    }
})
it("quadros da mesa: desligado depois de enviar, não diz que tudo ficou só no aparelho", () => {
    const report = engine.samples.snapshot(),
        off = { phase: "off", waiting: false, confirmedAt: null, lost: 0, unknown: 0, failing: false } as const
    const shown = (change: object) => {
        const status = { ...off, ...change },
            view = render(<DiagnosticsCollection report={report} collection={{ snapshot: () => status, subscribe: () => () => {} }} />),
            text = view.container.textContent
        view.unmount()
        return text
    }
    for (const [change, outcome] of [
        [{ unknown: 5 }, "Desfecho indisponível: 5 medições enviadas ficaram sem resposta."],
        [{ confirmedAt: Date.now() }, "Recebimento confirmado pelo Opex"],
        [{ lost: 5 }, "Envio parcial: 5 medições não chegaram."],
    ] as const) {
        const text = shown(change)
        expect(text).toContain("Envio ao Opex desativado. As novas medições ficam só neste aparelho.")
        expect(text).toContain(outcome)
        expect(text).not.toContain("Os dados ficam só neste aparelho.")
    }
    expect(shown({})).toContain("Os dados ficam só neste aparelho.")
    const retrying = "A mesa tenta de novo sozinha."
    expect(shown({ phase: "on", failing: true, waiting: true })).toContain(retrying)
    expect(shown({ phase: "checking", failing: true })).toContain(retrying)
    expect(shown({ phase: "on", failing: true, lost: 5 })).not.toContain(retrying)
    expect(shown({ phase: "resampled", waiting: true })).toContain("A amostragem da coleta mudou. Recarregue a página quando for conveniente para voltar a enviar os dados.")
})
it("quadros da mesa: só com o vídeo andando, mostra o custo do fundo em vez de dizer que não houve atividade", async () => {
    act(() => engine.samples.ground({ draw: 12, spent: new Map([["map", 12]]), bridge: new Map(), kinds: {} }))
    await open()
    expect(document.querySelector("[data-frame-collection]")?.textContent).toContain("Só o vídeo do mapa foi redesenhado no período.")
    expect(document.querySelector("[data-frame-ground]")?.textContent).toContain("Quadros só do fundo1")
    expect(frameRow("ground-map-none")).toContain("12,0 ms")
})
it("quadros da mesa: a comparação do quadro inteiro separa o que o Rust não planejou e a volta ao Clássico", async () => {
    frames(ENOUGH, 9, "classic", { kinds: { light: "classic", compose: "classic" } })
    frames(ENOUGH, 4, "rust", { kinds: { light: "rust", compose: "rust" } })
    frames(2, 4, "rust")
    frames(1, 4, "rust", { kinds: { light: "recovery", compose: "recovery" } })
    await open()
    const compared = () => document.querySelector("[data-frame-comparison]")?.textContent
    expect(compared()).toContain("Quadro inteiro planejado em Rust, sem a conferência")
    expect(compared()).toContain("Rust escolhido, refeito sem planejar (2)")
    expect(compared()).toContain("Voltou ao Clássico no meio do quadro (1)")
    expect(frameRow("light-recovery")).toContain("Iluminação e sombras · Recuperação pelo Clássico")
})
it("outra janela que troca de motor não muda a escolha desta, nem perde a dela no aparelho", async () => {
    await open()
    fireEvent.click(resource("light").getByText("Rust"))
    localStorage.setItem("dndicas:vtt-engine", JSON.stringify({ light: "classic", fog: "classic" }))
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "dndicas:vtt-engine" })))
    expect(enginePreferences()).toMatchObject({ light: "rust", fog: "auto" })
    fireEvent.click(resource("sight").getByText("Clássico"))
    expect(enginePreferences()).toMatchObject({ light: "rust", fog: "auto", sight: "classic" })
    expect(JSON.parse(localStorage.getItem("dndicas:vtt-engine")!)).toMatchObject({ light: "classic", fog: "classic", sight: "classic" })
})
