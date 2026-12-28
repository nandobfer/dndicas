/** @vitest-environment happy-dom */
import { useEffect } from "react"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import { TableModeBar } from "@/features/campaigns/components/table/TableModeBar"
import { useTableTools, type TableTools } from "@/features/campaigns/hooks/useTableTools"
import { COMPACT_QUERY, SIDE_QUERY } from "@/features/campaigns/hooks/useTableLayout"
import { keyboardInset } from "@/features/campaigns/hooks/useKeyboardInset"
import { offerDock, showDock } from "@/features/campaigns/table/dock"
import { effectsOf, setQuality } from "@/features/campaigns/table/quality"
import type { Campaign } from "@/features/campaigns/types"

const workspace = vi.hoisted(() => ({ mounted: vi.fn(), unmounted: vi.fn(), scene: "s", memories: [] as unknown[] }))
vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({
    useCampaignResource: () => ({ data: { activeScene: { id: workspace.scene, name: "Torre" } } }),
}))
vi.mock("@/features/campaigns/components/tokens/TokenWorkspace", () => ({
    TokenWorkspace: function Workspace(props: { toolMemory?: object }) {
        workspace.memories.push(props.toolMemory)
        useEffect(() => {
            workspace.mounted()
            return workspace.unmounted
        }, [])
        return <canvas aria-label="Mapa" />
    },
}))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/table/realtime/session", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/table/realtime/session")>()),
    useTableSession: () => ({ room: { ready: true, members: new Map([["x", "p"]]), bindSignals: vi.fn() }, hidden: false, hide: vi.fn(), publish: false, toggle: vi.fn() }),
}))

const members = [
    { id: "m", userId: "u", name: "Ana", role: "owner", primaryColor: "#ff0000" },
    { id: "p", userId: "v", name: "Bia", role: "player", primaryColor: "#00ff00" },
]
const campaign = { id: "c", name: "Sal", me: { ...members[0] }, members } as unknown as Campaign
const root = document.documentElement
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))

/** Tela simulada: responde só às consultas de formato da mesa. */
let size = { width: 1366, height: 768 },
    coarse = false
function screenSize(width: number, height: number) {
    size = { width, height }
    act(() => void window.dispatchEvent(new Event("resize")))
}
beforeEach(() => {
    size = { width: 1366, height: 768 }
    coarse = false
    vi.stubGlobal("matchMedia", (query: string) => ({
        matches:
            query === COMPACT_QUERY
                ? size.width < 768 || size.height < 500
                : query === SIDE_QUERY
                  ? size.height < 500 && size.width > size.height
                  : query === "(pointer: coarse)" && coarse,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    }))
})
afterEach(() => {
    cleanup()
    act(() => {
        showDock()
        setQuality("auto")
    })
    localStorage.clear()
    vi.unstubAllGlobals()
    vi.clearAllMocks()
})
const mount = () => renderWithQueryClient(<CampaignTable campaign={campaign} paused={false} presence={null} />)

describe("formato da mesa", () => {
    it("no desktop não há dock, painel nem atributo de tela pequena", () => {
        mount()
        expect(root.hasAttribute("data-table-compact")).toBe(false)
        expect(root.hasAttribute("data-table-large")).toBe(false)
        expect(screen.queryByRole("navigation", { name: "Acesso rápido da mesa" })).toBeNull()
        expect(screen.getByRole("link", { name: "Voltar ao lobby" }).textContent).toBe("Voltar")
    })
    it.each([
        [390, 844, "bottom"],
        [844, 390, "side"],
        [820, 1180, null],
        [1180, 820, null],
    ])("%i×%i usa o formato %s", (width, height, expected) => {
        size = { width, height }
        mount()
        expect(root.getAttribute("data-table-compact")).toBe(expected)
        expect(!!screen.queryByRole("navigation", { name: "Acesso rápido da mesa" })).toBe(!!expected)
    })
    it("girar o aparelho não desmonta a mesa", () => {
        size = { width: 390, height: 844 }
        mount()
        screenSize(844, 390)
        expect(root.getAttribute("data-table-compact")).toBe("side")
        screenSize(820, 1180)
        screenSize(1180, 820)
        expect(workspace.mounted).toHaveBeenCalledTimes(1)
        expect(workspace.unmounted).not.toHaveBeenCalled()
    })
    it("o primeiro toque em tela híbrida liga os alvos grandes, e o mouse não os desliga", () => {
        mount()
        fireEvent.pointerUp(window, { pointerType: "mouse" })
        expect(root.hasAttribute("data-table-large")).toBe(false)
        fireEvent.pointerUp(window, { pointerType: "touch" })
        expect(root.hasAttribute("data-table-large")).toBe(true)
        fireEvent.pointerUp(window, { pointerType: "mouse" })
        expect(root.hasAttribute("data-table-large")).toBe(true)
    })
    it("sair da mesa limpa os atributos da página", () => {
        size = { width: 390, height: 844 }
        coarse = true
        const { unmount } = mount()
        click("Ações da mesa")
        unmount()
        expect([...root.attributes].filter((a) => a.name.startsWith("data-table"))).toEqual([])
    })
})

describe("dock e painéis", () => {
    beforeEach(() => void (size = { width: 390, height: 844 }))
    it("abre um painel por vez, e tocar no mapa ou Esc recolhe", () => {
        mount()
        click("Ações da mesa")
        expect(root.getAttribute("data-table-panel")).toBe("more")
        click("Participantes · 2")
        expect(root.getAttribute("data-table-panel")).toBe("people")
        expect(button("Ações da mesa").getAttribute("aria-expanded")).toBe("false")
        fireEvent.pointerDown(screen.getByLabelText("Mapa"))
        expect(root.hasAttribute("data-table-panel")).toBe(false)
        click("Ações da mesa")
        fireEvent.keyDown(document, { key: "Escape" })
        expect(root.hasAttribute("data-table-panel")).toBe(false)
    })
    it("identifica cada pessoa por nome, cor e presença", () => {
        mount()
        const list = within(screen.getByLabelText("Participantes"))
        expect(list.getByText("Bia").style.color).toBeTruthy()
        expect(list.getByText("Bia").parentElement!.textContent).toBe("BiaNa mesa")
        expect(list.getByText("Ana").parentElement!.textContent).not.toContain("Na mesa")
    })
    it("só oferece o que existe na mesa", () => {
        mount()
        const dock = within(screen.getByRole("navigation", { name: "Acesso rápido da mesa" }))
        const tab = (name: string | RegExp) => dock.getByRole<HTMLButtonElement>("button", { name })
        expect(tab("Combate").disabled).toBe(true)
        let withdraw = () => {}
        act(() => void (withdraw = offerDock("fight", "· 3")))
        expect(tab(/^Combate/).disabled).toBe(false)
        expect(tab(/^Combate/).textContent).toContain("3")
        act(() => withdraw())
        expect(tab("Combate").disabled).toBe(true)
    })
    it("escolher uma ação em Mais fecha o painel e abre a janela na área acima do dock", () => {
        mount()
        click("Ações da mesa")
        click("Preparação")
        expect(root.hasAttribute("data-table-panel")).toBe(false)
        // A medida real (acima do dock, dentro da área segura) vem de `.safe-window-layer` e é conferida no navegador.
        const frame = document.querySelector<HTMLElement>(".safe-window-layer [data-glass-window]")!
        expect(frame.style.maxWidth).toBe("calc(100% - 16px)")
    })
    it("fora da mesa, a mesma janela não assume o formato do dock", () => {
        render(<PreparationWindow title="Fichas" close={vi.fn()}>x</PreparationWindow>)
        expect(document.querySelector<HTMLElement>("[data-glass-window]")!.style.maxWidth).not.toBe("calc(100% - 16px)")
    })
})

it("a memória da ferramenta é a mesma depois da troca de cena", () => {
    const table = () => <CampaignTable campaign={campaign} paused={false} presence={null} />
    const { rerender } = renderWithQueryClient(table())
    const first = workspace.memories.at(-1)
    workspace.mounted.mockClear()
    try {
        workspace.scene = "outra"
        rerender(table())
        expect(workspace.mounted).toHaveBeenCalledOnce()
        expect(first).toBeTruthy()
        expect(workspace.memories.at(-1)).toBe(first)
    } finally {
        workspace.scene = "s"
    }
})

describe("faixa de modo", () => {
    let tools: TableTools
    const actions = vi.fn()
    function Bar({ walls = false }: { walls?: boolean }) {
        const current = useTableTools(true, "#ffffff")
        useEffect(() => void (tools = current))
        return <TableModeBar tools={current} walls={walls} compact draft={false} grid selected={2} disabled={false} actions={actions} />
    }
    it("mostra a ferramenta ativa e deixa a pinça passar entre os botões", () => {
        render(<Bar />)
        expect(screen.getByRole("status").textContent).toBe("Selecionar")
        // O ambiente simulado não faz teste de acerto: a pinça real sobre a faixa é conferida no navegador.
        const bar = screen.getByRole("toolbar", { name: "Modo da mesa" })
        expect(bar.className).toContain("pointer-events-none")
        expect(bar.firstElementChild!.className).toContain("pointer-events-auto")
        act(() => tools.setMode("measure"))
        expect(screen.getByRole("status").textContent).toMatch(/^Medir · /)
        expect(screen.queryByRole("button", { name: "Múltipla" })).toBeNull()
    })
    it("Mover oferece Ações e Livre, sem Múltipla; na preparação é só a câmera", () => {
        const { rerender } = render(<Bar />)
        act(() => tools.setMode("pan"))
        expect(screen.getByRole("status").textContent).toBe("Mover")
        expect(screen.queryByRole("button", { name: "Múltipla" })).toBeNull()
        click("Livre")
        expect(tools.modifiers.free).toBe(true)
        click("Ações · 2")
        expect(actions).toHaveBeenCalledOnce()
        rerender(<TableModeBar tools={tools} walls={false} compact draft grid selected={0} disabled={false} actions={actions} />)
        expect(screen.getByRole("status").textContent).toBe("Mover câmera")
        expect(screen.queryByRole("button", { name: /Ações|Livre/ })).toBeNull()
    })
    it("Livre e Múltipla valem até trocar de ferramenta", () => {
        render(<Bar />)
        click("Livre")
        click("Múltipla")
        expect(tools.modifiers).toEqual({ free: true, multiple: true })
        expect(button("Livre").getAttribute("aria-pressed")).toBe("true")
        act(() => tools.setMode("draw"))
        expect(tools.modifiers).toEqual({ free: false, multiple: false })
    })
    it("Ações abre o mesmo menu do botão direito", () => {
        render(<Bar />)
        click("Ações · 2")
        expect(actions).toHaveBeenCalledWith({ x: expect.any(Number), y: expect.any(Number) })
    })
    it("o traçado ponto a ponto troca a faixa pelos comandos dele", () => {
        render(<Bar />)
        const draft = { points: 1, floating: true, ready: false, add: vi.fn(), undo: vi.fn(), finish: vi.fn(), cancel: vi.fn() }
        act(() => tools.setTouchDraft(draft))
        expect(button("Concluir")).toHaveProperty("disabled", true)
        // Com um dedo no mapa o navegador não gera clique para o outro: o contato já adiciona, uma vez só.
        fireEvent.pointerDown(button("Adicionar ponto"))
        fireEvent.click(button("Adicionar ponto"), { detail: 1 })
        click("Remover último ponto")
        click("Cancelar traçado")
        act(() => tools.setTouchDraft({ ...draft, points: 3, floating: false, ready: true }))
        expect(screen.queryByRole("button", { name: "Adicionar ponto" })).toBeNull()
        click("Concluir")
        for (const run of [draft.add, draft.undo, draft.cancel, draft.finish]) expect(run).toHaveBeenCalledTimes(1)
        act(() => tools.setTouchDraft(undefined))
        expect(screen.queryByRole("button", { name: "Concluir" })).toBeNull()
    })
})

describe("teclado virtual", () => {
    it.each([
        ["fechado", 800, { height: 800, offsetTop: 0, scale: 1 }, 0],
        ["barra do navegador", 800, { height: 744, offsetTop: 0, scale: 1 }, 0],
        ["aberto", 800, { height: 480, offsetTop: 0, scale: 1 }, 320],
        ["aberto com a página deslocada", 800, { height: 480, offsetTop: 100, scale: 1 }, 220],
        ["zoom da página", 800, { height: 400, offsetTop: 0, scale: 2 }, 0],
    ])("%s", (_, height, viewport, expected) => expect(keyboardInset(height, viewport)).toBe(expected))
})

describe("qualidade gráfica", () => {
    it("Automática só reduz em aparelho de toque modesto", () => {
        expect(effectsOf("auto", { coarse: false, memory: 2, cores: 2 })).toEqual(effectsOf("high", { coarse: false }))
        expect(effectsOf("auto", { coarse: true, memory: 8, cores: 8 })).toEqual(effectsOf("high", { coarse: true }))
        expect(effectsOf("auto", { coarse: true, memory: 4, cores: 8 })).toEqual(effectsOf("medium", { coarse: true }))
        expect(effectsOf("high", { coarse: true, memory: 1, cores: 1 }).density).toBeUndefined()
    })
    it("a escolha fica no aparelho e tira os desfoques da mesa", () => {
        mount()
        expect(root.hasAttribute("data-table-lite")).toBe(false)
        act(() => setQuality("low"))
        expect(root.hasAttribute("data-table-lite")).toBe(true)
        expect(localStorage.getItem("dndicas:campaign-table-quality")).toBe("low")
        expect(button("Qualidade gráfica · Baixa")).toBeTruthy()
        expect(workspace.mounted).toHaveBeenCalledTimes(1)
    })
})
