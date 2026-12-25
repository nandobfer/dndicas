/** @vitest-environment happy-dom */
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { CharacterSheetWindow } from "@/features/campaigns/components/combat/CharacterSheetWindow"
import { COARSE_QUERY, COMPACT_QUERY, useTableLayout } from "@/features/campaigns/hooks/useTableLayout"
import type { Campaign } from "@/features/campaigns/types"
import { installLayout, layout, resized } from "../campaigns/sheet-stage"
import { Collected, collected, connectCollector, leavePage } from "./collector"

vi.mock("@/core/auth/server", () => ({ auth: async () => ({ userId: "u" }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ isSignedIn: true, user: null, can: () => false, canAny: () => false }) }))
vi.mock("@/features/campaigns/components/preparation/CampaignSheetEditor", () => ({
    CampaignSheetEditor: ({ frame }: { frame: (sheet: ReactNode) => ReactNode }) => frame(<p>Dados da Ana</p>),
}))

const fit = "campaigns.sheet.fit",
    zoom = "campaigns.sheet.zoom"
const count = () => ({ fit: collected(fit, "ok"), zoom: collected(zoom, "ok") })
let before: ReturnType<typeof count>,
    send: ReturnType<typeof connectCollector>
let phone = false
/** Janela pequena de um computador: a mesma medida do celular, com o mouse como ponteiro principal. */
let short = false
const gained = () => ({ fit: count().fit - before.fit, zoom: count().zoom - before.zoom })
const button = (name: string) => screen.getByRole("button", { name })
const window_ = (key = "1") => (
    <Collected>
        <CharacterSheetWindow key={key} campaign={{ id: "c" } as Campaign} card={{ _id: "x", name: "Ana", revision: 1 }} close={vi.fn()} />
    </Collected>
)

beforeEach(() => {
    phone = short = false
    installLayout()
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: (query === COMPACT_QUERY && (phone || short)) || (query === COARSE_QUERY && phone), addEventListener() {}, removeEventListener() {} }))
    send = connectCollector()
    before = count()
})
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

it("cada abertura conta uma vez, mesmo redimensionando e usando o zoom várias vezes", async () => {
    const view = render(window_())
    resized({ frame: 900 })
    for (let i = 0; i < 3; i++) fireEvent.click(button("Aumentar zoom da ficha"))
    fireEvent.click(button("Ajustar à janela"))
    fireEvent.click(button("Diminuir zoom da ficha"))
    act(leavePage)
    await waitFor(() => expect(gained()).toEqual({ fit: 1, zoom: 1 }))
    view.rerender(window_("2"))
    act(leavePage)
    await waitFor(() => expect(gained()).toEqual({ fit: 2, zoom: 1 }))
})

it("o automático não é zoom manual", async () => {
    render(window_())
    resized({ frame: 1920 })
    fireEvent.click(button("Ajustar à janela"))
    act(leavePage)
    await waitFor(() => expect(gained().fit).toBe(1))
    expect(gained().zoom).toBe(0)
})

it("o lote não leva nome, campanha nem personagem", async () => {
    render(window_())
    fireEvent.click(button("Aumentar zoom da ficha"))
    act(leavePage)
    await waitFor(() => expect(gained().zoom).toBe(1))
    const bodies = send.mock.calls.map(([, init]) => String(init.body)).join("\n")
    expect(bodies).toContain(fit)
    expect(bodies).not.toMatch(/Ana|"c"|"x"/)
})

it("no celular nada é medido", async () => {
    phone = true
    Object.assign(layout, { screen: 390, frame: 374 })
    render(window_())
    fireEvent.click(button("Aumentar zoom da ficha"))
    expect(document.querySelector("[data-sheet-scale]")).toHaveAttribute("data-sheet-scale", "manual")
    act(leavePage)
    expect(send.mock.calls.map(([, init]) => String(init.body)).join("\n")).not.toContain("campaigns.sheet")
    expect(gained()).toEqual({ fit: 0, zoom: 0 })
})

it("janela pequena de computador não é celular: conta", async () => {
    short = true
    Object.assign(layout, { screen: 1280, frame: 1264 })
    render(window_())
    fireEvent.click(button("Aumentar zoom da ficha"))
    act(leavePage)
    await waitFor(() => expect(gained()).toEqual({ fit: 1, zoom: 1 }))
})

it("notebook com tela de toque conta, mesmo depois de um toque no mapa", async () => {
    short = true
    Object.assign(layout, { screen: 1280, frame: 1264 })
    const Table = () => <p>{useTableLayout().large ? "alvos grandes" : "alvos normais"}</p>
    const pointer = (pointerType: string) => fireEvent(screen.getByText(/^alvos/), Object.assign(new Event("pointerup", { bubbles: true }), { pointerType }))
    const view = render(<Table />)
    pointer("touch")
    pointer("mouse")
    expect(screen.getByText("alvos grandes")).toBeInTheDocument()
    view.rerender(<><Table />{window_()}</>)
    fireEvent.click(button("Aumentar zoom da ficha"))
    act(leavePage)
    await waitFor(() => expect(gained()).toEqual({ fit: 1, zoom: 1 }))
})

it("sem o destino, a ficha e o zoom continuam", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("fora do ar")))
    render(window_())
    act(leavePage)
    fireEvent.click(button("Aumentar zoom da ficha"))
    act(leavePage)
    expect(screen.getByText("Dados da Ana")).toBeInTheDocument()
    expect(document.querySelector("[data-sheet-percent]")).toHaveTextContent("72%")
})
