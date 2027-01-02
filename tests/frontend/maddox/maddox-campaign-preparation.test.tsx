/** @vitest-environment happy-dom */
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { CampaignPreparationCard } from "@/features/maddox/components/campaigns/CampaignPreparationCard"
import { readyToStart, type Preparation } from "@/features/maddox/plan-types"

const mutate = vi.hoisted(() => vi.fn())
vi.mock("@/features/maddox/hooks/useMaddoxCampaigns", () => ({ usePlanCommand: () => ({ mutate, isPending: false }) }))

const card = (plan: Partial<Preparation>) => <CampaignPreparationCard id="mesa" plan={{ state: "queued", ready: false, revision: "r", ...plan }} />

it("mostra a etapa corrente e mantém o início legado", () => {
    expect(readyToStart()).toBe(true)
    expect(readyToStart({ state: "applying", revision: "r", ready: false })).toBe(false)
    const view = render(card({}))
    expect(screen.getByRole("status").getAttribute("aria-busy")).toBe("true")
    view.rerender(card({ state: "running", stage: "outline" }))
    expect(document.querySelector('[aria-current="step"]')).toBeTruthy()
    view.rerender(card({ state: "ready", ready: true }))
    expect(screen.getByText("A aventura está pronta")).toBeTruthy()
})

it("só oferece a retomada autorizada e confirma nova cobrança", () => {
    mutate.mockClear()
    const view = render(card({ state: "failed" }))
    expect(screen.getByRole("alert")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
    view.rerender(card({ state: "failed", retry: true, uncertain: true }))
    fireEvent.click(screen.getByText("Retomar preparação"))
    expect(mutate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText(/Confirmar reenvio/))
    expect(mutate).toHaveBeenCalledWith({ revision: "r", confirmCharge: true })
})

it("envia a preferência vinculada à revisão", () => {
    render(card({ state: "awaiting-preference", question: "Qual tom?" }))
    fireEvent.change(screen.getByLabelText("Qual tom?"), { target: { value: " Leve " } })
    fireEvent.click(screen.getByText("Responder ao Maddox"))
    expect(mutate).toHaveBeenCalledWith({ revision: "r", answer: "Leve" })
})
