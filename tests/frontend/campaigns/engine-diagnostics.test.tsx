/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import { WindowProvider } from "@/core/context/window-context"
import { EngineDiagnosticsButton } from "@/features/campaigns/components/table/EngineDiagnostics"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { mapUsage } from "@/features/campaigns/engine/map-telemetry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import type { Visual } from "@/features/campaigns/tools/schema"
import { EngineFailure, type EngineCore } from "@/features/vtt-engine/contracts"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

const load = vi.fn<() => Promise<EngineCore>>()
let engine: TableEngine, leave: () => void
beforeEach(() => {
    localStorage.clear()
    setEnginePreference("grid", "auto")
    setEnginePreference("measurement", "auto")
    setEnginePreference("map", "auto")
    mapUsage.clear()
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
const resource = (name: "grid" | "measurement" | "map") => within(document.querySelector<HTMLElement>(`[data-engine-resource="${name}"]`)!)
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
    expect(JSON.parse(localStorage.getItem("dndicas:vtt-engine")!)).toEqual({ grid: "auto", measurement: "classic", map: "auto" })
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
