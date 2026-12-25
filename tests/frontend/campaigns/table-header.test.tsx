/** @vitest-environment happy-dom */
import { useState } from "react"
import { fireEvent, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import type { Campaign } from "@/features/campaigns/types"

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
    expect(document.querySelector('[data-campaign-table]')?.className).toContain('var(--safe-height)')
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

it("Som e Preparação trazem a própria janela à frente e mantêm a outra aberta", () => {
    const campaign = { id: "c", me: { id: "m", role: "owner" }, members: [] } as unknown as Campaign
    renderWithQueryClient(<CampaignTable campaign={campaign} paused={false} presence={null} />)
    const layer = (title: RegExp) => screen.getByText(title, { selector: "span" }).closest<HTMLElement>(".safe-window-layer")!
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
    // A Preparação pode cobrir o botão do cabeçalho: há um atalho por cima dela, só enquanto o som está atrás.
    expect(screen.queryByRole("button", { name: "Mostrar · Som da mesa" })).toBeNull()
    click("Preparação")
    expect(screen.getByRole("button", { name: "Mostrar · Som da mesa" }).closest(".safe-window-layer")!.className).toContain("z-[49]")
    click("Mostrar · Som da mesa")
    expect(inFront()).toEqual([true, false])
    // No celular o som cobre a Preparação e o botão dela: a volta fica dentro da própria janela do som.
    const back = () => screen.queryByRole("button", { name: /^Mostrar · Preparação ·/ })
    expect(layer(/^Som da mesa/).contains(back())).toBe(true)
    fireEvent.pointerDown(back()!)
    fireEvent.click(back()!)
    expect(inFront()).toEqual([false, true])
    expect(back()).toBeNull()
    // Minimizada, ela também volta por ali.
    fireEvent.click(layer(/^Preparação ·/).querySelector("button:has(.lucide-minus)")!)
    expect(layer(/^Preparação ·/).hidden).toBe(true)
    fireEvent.click(back()!)
    expect(layer(/^Preparação ·/).hidden).toBe(false)
    expect(inFront()).toEqual([false, true])
    click("Mostrar · Som da mesa")
    fireEvent.click(layer(/^Som da mesa/).querySelector("button:has(.lucide-minus)")!)
    expect(layer(/^Preparação ·/).className).toContain("z-[48]")
    click("Restaurar · Som da mesa")
    expect(inFront()).toEqual([true, false])
    // Sem a Preparação, nada encobre o som.
    click("Preparação")
    fireEvent.click(layer(/^Preparação ·/).querySelector("button:has(.lucide-x)")!)
    expect(layer(/^Som da mesa/).className).toContain("z-[48]")
    expect(screen.queryByRole("button", { name: /^Mostrar ·/ })).toBeNull()
})
