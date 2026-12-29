/** @vitest-environment happy-dom */
import { useState } from "react"
import { act, fireEvent, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import { WindowProvider } from "@/core/context/window-context"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import type { Campaign } from "@/features/campaigns/types"

const m = vi.hoisted(() => ({ floors: undefined as unknown, onTight: (() => {}) as (tight: boolean) => void }))
vi.mock("@/features/campaigns/hooks/useCampaignFloors", async (original) => ({ ...(await original<object>()), useCampaignFloors: () => ({ state: m.floors, busy: false, visit: vi.fn(), send: vi.fn() }) }))
vi.mock("@/features/campaigns/components/call/TableCallOverlay", () => ({
    TableCallOverlay({ onTight }: { onTight: (tight: boolean) => void }) {
        m.onTight = onTight
        return null
    },
}))
vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({
    useCampaignResource: () => ({ data: { activeScene: { id: "s", name: "Torre" } } }),
}))
vi.mock("@/features/campaigns/components/tokens/TokenWorkspace", () => ({ TokenWorkspace: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/table/realtime/session", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/table/realtime/session")>()),
    useTableSession() {
        const [hidden, hide] = useState(false)
        const [publish, toggle] = useState(false)
        return { room: { bindSignals: vi.fn(), ready: true }, hidden, hide, publish, toggle }
    },
}))

it.each(["owner", "player"])("mostra os ícones de ações disponíveis para %s", (role) => {
    const campaign = { id: "c", me: { role }, members: [] } as unknown as Campaign
    renderWithQueryClient(<CampaignTable campaign={campaign} paused={false} presence={null} />)
    // A mesa vai até as quatro bordas: sem margem, folga interna nem canto arredondado.
    expect(document.querySelector('[data-campaign-table]')!.className).toMatch(/^fixed inset-0 (?!.*(rounded|gap-| p-|border))/)
    const button = (name: string) => screen.getByRole("button", { name })
    expect(button("Ocultar cursores").querySelector("svg")).toBeTruthy()
    fireEvent.click(button("Ocultar cursores"))
    expect(button("Mostrar cursores").querySelector("svg")).toBeTruthy()
    if (role === "owner") {
        expect(button("Cenas").querySelector("svg")).toBeTruthy()
        fireEvent.click(button("Compartilhar meu cursor"))
        expect(button("Ocultar meu cursor").querySelector("svg")).toBeTruthy()
    } else {
        expect(screen.queryByText("Cenas")).toBeNull()
        expect(screen.queryByText("Compartilhar meu cursor")).toBeNull()
    }
})

it("os pedidos de travessia saem da mesa para o cabeçalho quando não cabem em volta dos vídeos, e voltam", () => {
    const campaign = { id: "c", me: { id: "m", role: "owner" }, members: [] } as unknown as Campaign
    m.floors = { floors: [{ id: "s", name: "Torre", elevation: 0 }], current: "s", requests: [{ operation: "op", memberId: "p", tokens: ["hero"], from: "s", to: "t" }] }
    renderWithQueryClient(<CampaignTable campaign={campaign} paused={false} presence={null} />)
    const list = () => screen.queryByRole("region", { name: "Pedido de participante" }),
        menu = () => screen.queryByRole("button", { name: "Pedidos de travessia: 1" })
    expect([!!list(), !!menu()]).toEqual([true, false])
    act(() => m.onTight(true))
    expect([!!list(), !!menu()]).toEqual([false, true])
    // Dentro do cabeçalho, fora da área dos vídeos, e com o aviso no ícone da faixa recolhida.
    expect(menu()!.closest("[data-table-actions]")).not.toBeNull()
    expect(document.getElementById("campaign-table-alerts")!.textContent).toContain("Pedidos de travessia: 1")
    act(() => m.onTight(false))
    expect([!!list(), !!menu()]).toEqual([true, false])
    m.floors = undefined
})

it("Som e Preparação trazem a própria janela à frente e mantêm a outra aberta", () => {
    const campaign = { id: "c", me: { id: "m", role: "owner" }, members: [] } as unknown as Campaign
    renderWithQueryClient(<WindowProvider><CampaignTable campaign={campaign} paused={false} presence={null} /></WindowProvider>)
    const layer = (title: RegExp) => screen.getAllByText(title, { selector: "[data-window-title]" }).map((node) => node.closest<HTMLElement>(".safe-window-layer")).find(Boolean)!
    const inFront = () => [/^Som da mesa/, /^Preparação ·/].map((title) => layer(title).className.includes("z-[48]"))
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
    click("Som")
    click("Preparação")
    expect(inFront()).toEqual([false, true])
    click("Som")
    expect(inFront()).toEqual([true, false])
    click("Preparação")
    expect(inFront()).toEqual([false, true])
    // Clicar na janela encoberta também a traz.
    fireEvent.pointerDown(screen.getByText("Volume da mesa · todos ouvem"))
    expect(inFront()).toEqual([true, false])
    // Encoberta, a janela não deixa botão solto sobre o mapa: volta pelo cabeçalho, pela parte visível ou pela barra de título da outra.
    click("Preparação")
    const shortcuts = screen.getAllByRole("button", { name: /^(Mostrar|Restaurar) ·/ })
    expect(shortcuts.map((button) => button.getAttribute("aria-label"))).toEqual(["Mostrar · Som da mesa"])
    expect(layer(/^Preparação ·/).querySelector("[data-window-actions]")!.contains(shortcuts[0]!)).toBe(true)
    fireEvent.click(shortcuts[0]!)
    expect(inFront()).toEqual([true, false])
    // No celular o som cobre a Preparação e o botão dela: a volta fica dentro da própria janela do som.
    const back = () => screen.queryByRole("button", { name: /^Mostrar · Preparação ·/ })
    expect(layer(/^Som da mesa/).contains(back())).toBe(true)
    fireEvent.pointerDown(back()!)
    fireEvent.click(back()!)
    expect(inFront()).toEqual([false, true])
    expect(back()).toBeNull()
    // Minimizada, ela volta pela barra de janelas.
    click("Minimizar janela Preparação · Na mesa: Torre")
    expect(layer(/^Preparação ·/).hidden).toBe(true)
    click("Restaurar janela Preparação · Na mesa: Torre")
    expect(layer(/^Preparação ·/).hidden).toBe(false)
    expect(inFront()).toEqual([false, true])
    click("Minimizar janela Som da mesa")
    expect(layer(/^Preparação ·/).className).toContain("z-[48]")
    click("Restaurar janela Som da mesa")
    expect(inFront()).toEqual([true, false])
    // Sem a Preparação, nada encobre o som.
    click("Preparação")
    fireEvent.click(layer(/^Preparação ·/).querySelector("button:has(.lucide-x)")!)
    expect(layer(/^Som da mesa/).className).toContain("z-[48]")
    expect(screen.queryByRole("button", { name: /^Mostrar ·/ })).toBeNull()
})
