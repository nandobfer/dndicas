/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useEffect, useReducer, type ReactNode } from "react"
import type { Snapshot } from "@/features/campaigns/combat/schema"
import type { TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import type { Campaign } from "@/features/campaigns/types"
import { installWindows, removeDesktop } from "../desktop/fake-desktop"

const http = vi.hoisted(() => ({ get: vi.fn() }))
const combat = vi.hoisted(() => ({ value: {} as object }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u", can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false }))
vi.mock("@/features/campaigns/hooks/useCampaignCombat", () => ({ useCampaignCombat: () => combat.value }))
vi.mock("@/features/campaigns/components/preparation/CampaignNpcs", () => ({ CampaignNpcs: ({ only }: { only: string }) => <input aria-label={`Nota de ${only}`} /> }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/components/journal/JournalView", () => ({ JournalView: () => <input aria-label="Busca no diário" /> }))

const campaign = { id: "c", me: { role: "owner", userId: "u" }, members: [] } as unknown as Campaign
const ok = (data: unknown) => ({ data: { success: true, data } })
const fields = { location: "", situation: "", pendingDecision: "", mentions: [] }
const summary = { campaignId: "c", name: "Sal", color: "#aaaaaa", status: "active", canEdit: false, activeQuests: [], state: { ...fields, scene: "Publicada" } }

beforeEach(() => {
    vi.resetModules()
    http.get.mockImplementation(async (path: string) => {
        if (path.endsWith("/summary")) return ok(summary)
        if (path.endsWith("/notes/2")) return ok({ id: "2", title: "Pista", body: "Relato", mentions: [] })
        throw { response: { status: 404 } }
    })
})
afterEach(() => {
    cleanup()
    removeDesktop()
    vi.restoreAllMocks()
})

async function mesa(children: ReactNode) {
    const { DesktopWindows } = await import("@/features/desktop/windows/DesktopWindows")
    await (await import("@/features/desktop/runtime")).connectDesktop()
    return (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <DesktopWindows userId="u" campaignId="c" role="owner">
                {children}
            </DesktopWindows>
        </QueryClientProvider>
    )
}
const detach = async (name: string) => fireEvent.click(await screen.findByRole("button", { name: `Destacar janela: ${name}` }))

it("cada ficha destacada tem a sua janela, e na mesa continua cabendo uma", async () => {
    const { views, calls } = installWindows()
    const { toast } = await import("sonner")
    const { CombatProvider, useCombatMenu } = await import("@/features/campaigns/components/combat/CombatProvider")
    const { DiceContext } = await import("@/features/campaigns/hooks/useCampaignDice")
    const names = ["Goblin", "Lobo", "Ogro"]
    const project = (visible: string[]) => {
        const actors = visible.map((name) => ({ id: `npc:${name}`, key: name, name, kind: "npc", revision: 1, active: false, public: true, edit: false, conditions: [], focus: false, tokens: [name] }))
        combat.value = { snapshot: { encounter: "e", status: "preparing", round: 0, revision: 1, sequence: 1, actors } as unknown as Snapshot, suspended: false, busy: false, send: vi.fn() }
    }
    project(names)
    let menu: ReturnType<typeof useCombatMenu> = () => []
    function Probe() {
        menu = useCombatMenu()
        return null
    }
    const dice = { enabled: true, to: { visibility: "public" }, destination: { suffix: "" }, sheet: vi.fn(), rolling: [] } as unknown as TableDice
    let refresh = () => {}
    function Room() {
        const [, tick] = useReducer((count: number) => count + 1, 0)
        useEffect(() => {
            refresh = tick
        }, [])
        return (
            <DiceContext.Provider value={dice}>
                <CombatProvider campaign={campaign}>
                    <Probe />
                </CombatProvider>
            </DiceContext.Provider>
        )
    }
    const tree = await mesa(<Room />)
    const openSheet = (name: string) => act(async () => menu(name)[0].run!())
    render(tree)
    const field = (index: number, name: string) => views[index]?.document.querySelector<HTMLInputElement>(`[aria-label="Nota de ${name}"]`)

    await openSheet("Goblin")
    await detach("Goblin")
    await waitFor(() => expect(field(0, "Goblin")).toBeTruthy())
    await openSheet("Lobo")
    expect(screen.getByLabelText("Nota de Lobo")).toBeTruthy()
    await openSheet("Ogro")
    expect(toast.info).toHaveBeenCalledWith("Feche a ficha atual antes de abrir outra.")
    await detach("Lobo")
    await waitFor(() => expect(field(1, "Lobo")).toBeTruthy())

    // Pedir a ficha de novo traz a janela dela, sem abrir um segundo editor.
    await openSheet("Goblin")
    expect(calls("control")).toContainEqual({ id: 1, action: "focus" })
    expect(document.querySelector('[aria-label="Nota de Goblin"]')).toBe(field(0, "Goblin"))

    // Quem deixa de poder ver a criatura perde o conteúdo e o título na hora.
    project(["Lobo", "Ogro"])
    await act(async () => refresh())
    expect(field(0, "Goblin")).toBeFalsy()
    expect(views[0].document.title).toBe("Dndicas")
})

it("o Diário vai para outra janela e volta com o que estava escrito", async () => {
    const { views } = installWindows()
    const { CampaignJournalButton } = await import("@/features/campaigns/components/journal/JournalWindow")
    render(await mesa(<CampaignJournalButton campaignId="c" />))
    fireEvent.click(screen.getByTestId("campaign-journal-button"))
    const search = await screen.findByLabelText<HTMLInputElement>("Busca no diário")
    expect(screen.getByTestId("journal-window").contains(search)).toBe(true)
    fireEvent.change(search, { target: { value: "oráculo" } })

    await detach("Diário — Sal")
    await waitFor(() => expect(views[0]?.document.contains(search)).toBe(true))
    await waitFor(() => expect(screen.queryByTestId("journal-window")).toBeNull())
    fireEvent.click(views[0].document.querySelector("[aria-label^='Reintegrar à mesa']")!)
    await waitFor(() => expect(screen.getByTestId("journal-window").contains(search)).toBe(true))
    expect(search.value).toBe("oráculo")
})

it("um item do Diário volta destacado, e o que perdeu a publicação não mostra o conteúdo", async () => {
    const saved = [
        { kind: "journal-item", key: "journal-item:note:2", detached: true, zoom: null },
        { kind: "journal-item", key: "journal-item:note:9", detached: true, zoom: null },
        { kind: "journal-item", key: "journal-item:entry:1:invalido", detached: true, zoom: null },
    ]
    const { views } = installWindows(saved)
    const { WindowProvider } = await import("@/core/context/window-context")
    const { JournalWindowsGuard } = await import("@/features/campaigns/components/search/JournalWindowsGuard")
    render(
        await mesa(
            <WindowProvider>
                <JournalWindowsGuard campaignId="c" />
            </WindowProvider>,
        ),
    )
    await waitFor(() => expect(views).toHaveLength(2))
    const text = (index: number) => views[index].document.body.textContent
    await waitFor(() => expect(text(0)).toContain("Relato"))
    await waitFor(() => expect(text(1)).toContain("Este conteúdo não está mais disponível"))
    expect(views[0].document.title).toBe("Pista")
    expect(views[1].document.title).toBe("Conteúdo indisponível")
})
