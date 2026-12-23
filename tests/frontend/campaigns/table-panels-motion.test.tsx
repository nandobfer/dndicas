/** @vitest-environment happy-dom */
// Liga as animações do Framer Motion (em JS) só neste arquivo, para observar o painel em saída. O resto da suíte roda com
// `skipAnimations`.
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { AnimatePresence, MotionGlobalConfig } from "framer-motion"
import { Brush } from "lucide-react"
import { ToolPanel } from "@/features/campaigns/components/window"
import { VisionTools } from "@/features/campaigns/components/vision/VisionTools"
import { TableDiceHistory } from "@/features/campaigns/components/dice/TableDiceHistory"
import { TableModeBar } from "@/features/campaigns/components/table/TableModeBar"
import { COMPACT_QUERY } from "@/features/campaigns/hooks/useTableLayout"
import { markTable, showDock } from "@/features/campaigns/table/dock"
import type { TableTools } from "@/features/campaigns/hooks/useTableTools"
import type { TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import type { Board } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"

const motion = vi.hoisted(() => ({ reduced: false }))
vi.mock("framer-motion", async (original) => ({
    ...(await original<typeof import("framer-motion")>()),
    useReducedMotion: () => motion.reduced,
}))
beforeEach(() => {
    MotionGlobalConfig.skipAnimations = false
})
afterEach(() => {
    cleanup()
    MotionGlobalConfig.skipAnimations = true
    motion.reduced = false
    act(() => {
        showDock()
        markTable(false)
    })
    vi.unstubAllGlobals()
})
const tool = (open: boolean) => (
    <AnimatePresence>
        {open && (
            <ToolPanel key="draw" title="Desenho" Icon={Brush}>
                <button type="button">Linha</button>
            </ToolPanel>
        )}
    </AnimatePresence>
)
const find = (name: string) => document.querySelector(`section[aria-label="${name}"]`)

it("o painel sai com transição, já fora do foco e do clique", async () => {
    const { rerender } = render(tool(true))
    await waitFor(() => expect(find("Desenho")).toHaveStyle({ opacity: "1" }))
    expect(find("Desenho")).not.toHaveAttribute("inert")
    rerender(tool(false))
    expect(find("Desenho")).toHaveAttribute("inert")
    await waitFor(() => expect(find("Desenho")).toBeNull())
})
it("quando a tela que contém o painel some, ele some na hora", () => {
    const { rerender } = render(tool(true))
    rerender(<p>Sem acesso</p>)
    expect(find("Desenho")).toBeNull()
})
it("a iluminação fecha com transição e some na hora sem acesso", async () => {
    const host = document.body.appendChild(document.createElement("div"))
    const ui = (open: boolean) => (
        <VisionTools
            {...{ host, open, save: vi.fn(), observe: vi.fn(), inspect: vi.fn(), add: vi.fn(), show: vi.fn() }}
            campaign={{ members: [] } as unknown as Campaign}
            board={{ items: [], vision: { ambient: { level: "bright", shared: false, color: "#ffffff", intensity: 1 }, missing: [] } } as unknown as Board}
        />
    )
    const { rerender } = render(ui(true))
    const panel = host.querySelector("section")!
    rerender(ui(false))
    expect(panel).toBeInTheDocument()
    expect(panel).toHaveAttribute("inert")
    await waitFor(() => expect(panel).not.toBeInTheDocument())
    rerender(ui(true))
    expect(host.querySelector("section")).toBeTruthy()
    rerender(<p>Sem acesso</p>)
    expect(host.querySelector("section")).toBeNull()
    host.remove()
})
it.each([false, true])("ao carregar mais rolagens, o indicador só gira sem movimento reduzido (reduzido=%s)", (reduced) => {
    motion.reduced = reduced
    const query = { data: { pages: [] }, isPending: false, isError: false, hasNextPage: true, isFetchingNextPage: true, fetchNextPage: vi.fn(), refetch: vi.fn() }
    render(<TableDiceHistory d={{ history: { query, items: [], lost: false }, rolling: [] } as unknown as TableDice} close={vi.fn()} />)
    const more = screen.getByRole("button", { name: /Carregar anteriores/ })
    expect(more.querySelectorAll("svg")).toHaveLength(1)
    expect(more.querySelectorAll(".animate-spin")).toHaveLength(reduced ? 0 : 1)
})

/** Celular com a ferramenta de desenho ativa: a faixa de modo e o painel de opções reais. */
function phone() {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === COMPACT_QUERY, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    act(() => markTable(true))
    const tools = { mode: "draw", drawKind: "line", modifiers: {}, setModifiers: vi.fn() } as unknown as TableTools
    const ui = (active: boolean) => (
        <>
            <AnimatePresence>
                {active && (
                    <ToolPanel key="draw" title="Desenho" Icon={Brush}>
                        <input aria-label="Valor" />
                    </ToolPanel>
                )}
            </AnimatePresence>
            <TableModeBar {...{ tools, walls: false, compact: true, draft: false, grid: true, selected: 0, disabled: false }} />
        </>
    )
    const { rerender } = render(ui(true))
    const options = screen.getByRole("button", { name: "Opções" })
    return { panel: find("Desenho") as HTMLElement, toggle: () => fireEvent.click(options), options, leave: () => rerender(ui(false)) }
}
it("o botão Opções do celular fecha o painel com transição e mantém a ferramenta e o que foi digitado", async () => {
    const { panel, toggle, options } = phone()
    expect(panel).toHaveStyle({ display: "none" })
    expect(panel).toHaveAttribute("inert")
    toggle()
    await waitFor(() => expect(panel).toHaveStyle({ opacity: "1", display: "flex" }))
    expect(panel).not.toHaveAttribute("inert")
    const field = panel.querySelector("input")!
    fireEvent.change(field, { target: { value: "2,5" } })
    toggle()
    // Ainda desenhado, já sem foco nem clique.
    expect(panel).toHaveAttribute("inert")
    expect(panel).toHaveStyle({ display: "flex" })
    expect(options).toHaveAttribute("aria-expanded", "false")
    await waitFor(() => expect(panel).toHaveStyle({ opacity: "0", display: "none" }))
    expect(screen.getByRole("status")).toHaveTextContent("Desenhar")
    toggle()
    await waitFor(() => expect(panel).toHaveStyle({ opacity: "1", display: "flex" }))
    expect(find("Desenho")).toBe(panel)
    expect(field).toHaveValue("2,5")
})
it("trocar de ferramenta com as opções abertas no celular também sai com transição", async () => {
    const { panel, toggle, leave } = phone()
    toggle()
    await waitFor(() => expect(panel).toHaveStyle({ opacity: "1", display: "flex" }))
    leave()
    await new Promise(requestAnimationFrame)
    expect(panel).toBeInTheDocument()
    expect(panel).toHaveStyle({ display: "flex" })
    await waitFor(() => expect(panel).not.toBeInTheDocument())
})
it("com movimento reduzido, o painel do dock abre e fecha sem transição", async () => {
    motion.reduced = true
    const { panel, toggle } = phone(),
        seen = new Set<string>()
    const watch = new MutationObserver(() => seen.add(panel.style.opacity))
    watch.observe(panel, { attributes: true })
    toggle()
    await waitFor(() => expect(panel).toHaveStyle({ opacity: "1", display: "flex" }))
    toggle()
    await waitFor(() => expect(panel).toHaveStyle({ opacity: "0", display: "none" }))
    watch.disconnect()
    expect([...seen].filter((v) => v !== "0" && v !== "1")).toEqual([])
})
