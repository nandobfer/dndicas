/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useEffect, useReducer, useState, type ReactNode } from "react"
import type { Snapshot } from "@/features/campaigns/combat/schema"
import type { TableDice } from "@/features/campaigns/hooks/useCampaignDice"
import type { Campaign } from "@/features/campaigns/types"
import { installWindows, removeDesktop } from "../desktop/fake-desktop"

const http = vi.hoisted(() => ({ get: vi.fn() }))
const combat = vi.hoisted(() => ({ value: {} as object }))
const guards = vi.hoisted(() => ({ use: undefined as typeof import("@/features/desktop/windows/close-guard").useCloseGuard | undefined }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() } }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u", can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false }))
vi.mock("@/features/campaigns/hooks/useCampaignCombat", () => ({ useCampaignCombat: () => combat.value }))
vi.mock("@/features/campaigns/components/preparation/CampaignNpcs", () => ({ CampaignNpcs: ({ only }: { only: string }) => <input aria-label={`Nota de ${only}`} /> }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/components/journal/JournalView", () => {
    /** Com "nota" no texto, há um rascunho por salvar, com a guarda dos editores de verdade. */
    function JournalView() {
        const [text, write] = useState("")
        const [leaving] = guards.use!(text.startsWith("nota"))
        return (
            <>
                <input aria-label="Busca no diário" value={text} onChange={(event) => write(event.target.value)} />
                {leaving && <button onClick={leaving}>Descartar nota</button>}
            </>
        )
    }
    return { JournalView }
})
vi.mock("@/features/character-sheets/api/character-sheets-queries", () => ({ useSheet: () => ({ data: { _id: "1", name: "Ana", canEdit: true, brief: { holder: { motivation: "Vingança" } } }, refetch: vi.fn() }) }))
vi.mock("@/features/campaigns/components/media/ImageSourcePicker", () => ({ ImageSourcePicker: () => null }))
vi.mock("@/features/character-sheets/components/sheet-form", () => ({ SheetForm: () => <input aria-label="Nome da ficha" /> }))

const campaign = { id: "c", name: "Sal", status: "active", me: { role: "owner", userId: "u" }, members: [] } as unknown as Campaign
const ok = (data: unknown) => ({ data: { success: true, data } })
const fields = { location: "", situation: "", pendingDecision: "", mentions: [] }
const summary = { campaignId: "c", name: "Sal", color: "#aaaaaa", status: "active", canEdit: false, activeQuests: [], state: { ...fields, scene: "Publicada" } }

beforeEach(async () => {
    vi.resetModules()
    guards.use = (await import("@/features/desktop/windows/close-guard")).useCloseGuard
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
const close = (id: number) => act(async () => void window.dispatchEvent(new CustomEvent("dndicas-desktop-window", { detail: { type: "close", id } })))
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

it("fechar o Diário destacado com uma nota por salvar pergunta antes", async () => {
    const { views, calls } = installWindows()
    const { CampaignJournalButton } = await import("@/features/campaigns/components/journal/JournalWindow")
    render(await mesa(<CampaignJournalButton campaignId="c" />))
    fireEvent.click(screen.getByTestId("campaign-journal-button"))
    const draft = await screen.findByLabelText<HTMLInputElement>("Busca no diário")
    await detach("Diário — Sal")
    await waitFor(() => expect(views[0]?.document.contains(draft)).toBe(true))
    fireEvent.change(draft, { target: { value: "nota nova" } })
    await close(1)
    expect(views[0].document.contains(draft)).toBe(true)
    expect(calls("control")).not.toContainEqual({ id: 1, action: "close" })
    const discard = [...views[0].document.querySelectorAll("button")].find((button) => button.textContent === "Descartar nota")!
    await act(async () => fireEvent.click(discard))
    expect(document.contains(draft) || views[0].document.contains(draft)).toBe(false)
    expect(calls("control")).toContainEqual({ id: 1, action: "close" })
    expect(calls("save").at(-1)).toMatchObject({ detached: false })
})

it("a ficha destacada espera a cena nova com o rascunho, e descartar não a reabre", async () => {
    const { views, calls } = installWindows()
    const { CombatProvider, useCombatMenu } = await import("@/features/campaigns/components/combat/CombatProvider")
    const { CombatSheets } = await import("@/features/campaigns/components/combat/CombatSheets")
    const { DiceContext } = await import("@/features/campaigns/hooks/useCampaignDice")
    const actor = { id: "character:1", key: "ana", name: "Ana", kind: "character", revision: 1, active: false, public: true, edit: false, conditions: [], focus: false, tokens: ["t"] }
    const project = (loaded: boolean) => {
        combat.value = { snapshot: loaded ? ({ encounter: "e", status: "preparing", round: 0, revision: 1, sequence: 1, actors: [actor] } as unknown as Snapshot) : undefined, suspended: false, busy: false, send: vi.fn() }
    }
    project(true)
    let menu: ReturnType<typeof useCombatMenu> = () => []
    function Probe() {
        menu = useCombatMenu()
        return null
    }
    const dice = { enabled: true, to: { visibility: "public" }, destination: { suffix: "" }, sheet: vi.fn(), rolling: [] } as unknown as TableDice
    let publish: (version: number) => void = () => {}
    function Room() {
        const [version, set] = useState(1)
        useEffect(() => {
            publish = set
        }, [])
        // Como na mesa: publicar troca a chave dos dados e do combate, abaixo do hospedeiro das fichas.
        return (
            <CombatSheets>
                <DiceContext.Provider key={version} value={dice}>
                    <CombatProvider campaign={campaign}>
                        <Probe />
                    </CombatProvider>
                </DiceContext.Provider>
            </CombatSheets>
        )
    }
    render(await mesa(<Room />))
    await act(async () => menu("t")[0].run!())
    await detach("Ana")
    const draft = () => views[0].document.querySelector<HTMLTextAreaElement>("textarea")!
    await waitFor(() => expect(draft()).toBeTruthy())
    const original = draft()
    fireEvent.change(original, { target: { value: "Rascunho da ficha" } })

    // Sem o combate novo, o acesso ainda não foi confirmado: a ficha espera montada, sem conteúdo à vista.
    project(false)
    await act(async () => publish(2))
    expect(draft()).toBe(original)
    expect(original.closest("[hidden]")).toBeTruthy()
    project(true)
    await act(async () => publish(3))
    expect(draft()).toBe(original)
    expect(original.value).toBe("Rascunho da ficha")
    expect(original.closest("[data-window-id]")!.hasAttribute("hidden")).toBe(false)
    expect(views).toHaveLength(1)

    await close(1)
    const confirm = await waitFor(() => {
        const button = [...views[0].document.querySelectorAll("button")].find(({ textContent }) => textContent?.trim() === "Descartar e fechar")
        expect(button).toBeTruthy()
        return button!
    })
    await act(async () => fireEvent.click(confirm))
    await waitFor(() => expect(calls("control")).toContainEqual({ id: 1, action: "close" }))
    expect(calls("save").at(-1)).toMatchObject({ key: "sheet:character:1", detached: false })
    await act(async () => publish(4))
    expect(views).toHaveLength(1)
    expect(draft()).toBeNull()
})

it("um item do Diário volta destacado, e o que perdeu a publicação nem abre janela", async () => {
    const saved = [
        { kind: "journal-item", key: "journal-item:note:2", detached: true, zoom: null },
        { kind: "journal-item", key: "journal-item:note:9", detached: true, zoom: null },
        { kind: "journal-item", key: "journal-item:entry:1:invalido", detached: true, zoom: null },
    ]
    const { views, calls } = installWindows(saved)
    const { WindowProvider } = await import("@/core/context/window-context")
    const { JournalWindowsGuard } = await import("@/features/campaigns/components/search/JournalWindowsGuard")
    render(
        await mesa(
            <WindowProvider>
                <JournalWindowsGuard campaignId="c" />
            </WindowProvider>,
        ),
    )
    await waitFor(() => expect(views).toHaveLength(1))
    const text = (index: number) => views[index].document.body.textContent
    await waitFor(() => expect(text(0)).toContain("Relato"))
    await waitFor(() => expect(views[0].document.title).toBe("Pista"))
    await waitFor(async () => expect((await import("@/features/desktop/windows/coordinator")).windowsState().pending).toEqual([]))
    expect(views).toHaveLength(1)
    expect(calls("prepare").map((asked) => asked?.key)).toEqual(["journal-item:note:2"])
})

it("a visão de jogador só termina quando a do mestre volta inteira, e trocar de cena não é simulação", async () => {
    const { useSimulatedView } = await import("@/features/campaigns/hooks/useSimulatedView")
    const { result, rerender } = renderHook((room: { observing?: string; switching: boolean }) => useSimulatedView(room), { initialProps: { switching: true } })
    expect(result.current).toBe(false)
    rerender({ observing: "jogador", switching: true })
    expect(result.current).toBe(true)
    rerender({ observing: undefined, switching: true })
    expect(result.current).toBe(true)
    rerender({ switching: false })
    expect(result.current).toBe(false)
})
