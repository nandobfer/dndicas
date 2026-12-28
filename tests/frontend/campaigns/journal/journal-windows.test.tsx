/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { beforeEach, expect, it, vi } from "vitest"
import { WindowProvider } from "@/core/context/window-context"
import { JournalWindowsGuard } from "@/features/campaigns/components/search/JournalWindowsGuard"
import { useJournalWindows } from "@/features/campaigns/hooks/useJournalWindows"
import { campaignJournalKey } from "@/features/campaigns/hooks/useCampaignJournal"
import { requestOpenPreparation } from "@/features/campaigns/world/open-preparation"

const http = vi.hoisted(() => ({ get: vi.fn(), delete: vi.fn() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u", can: () => true }) }))
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), api: http }))
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false }))

function Desk({ campaignId }: { campaignId: string }) {
    const open = useJournalWindows(campaignId)
    return <>
        {campaignId && <JournalWindowsGuard key={campaignId} campaignId={campaignId} />}
        <button onClick={() => open({ entryId: "1", kind: "npc" })}>Entrada</button>
        <button onClick={() => open({ noteId: "2" })}>Nota</button>
        <button onClick={() => open({ tab: "capitulos" })}>Estado</button>
    </>
}

let client: QueryClient
let denied: boolean, master: boolean
const view = (id: string) => <QueryClientProvider client={client}><WindowProvider><Desk campaignId={id} /></WindowProvider></QueryClientProvider>
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const key = campaignJournalKey("u", "a")
const fields = { location: "", situation: "", pendingDecision: "", mentions: [] }
const entry = { id: "1", title: "Oráculo", kind: "npc", body: "Profecia", aliases: [], relations: [], tags: [], attachments: [], sources: [], mentions: [], images: [] }
const ok = (data: unknown) => ({ data: { success: true, data } })

beforeEach(() => {
    denied = master = false
    client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 300000 } } })
    http.get.mockImplementation(async (path: string) => {
        if (path.endsWith("/summary")) return ok({
            campaignId: "a", color: "#aaaaaa", status: "active", canEdit: master, activeQuests: [],
            state: { ...fields, scene: "Publicada", draft: master ? { ...fields, scene: "Rascunho", dirty: true } : undefined },
        })
        if (denied) throw { response: { status: 404 } }
        if (path.endsWith("/notes/2")) return ok({ id: "2", title: "Pista", body: "Relato", mentions: [], entry })
        if (path.endsWith("/entries/1")) return ok(master ? { ...entry, master: { revision: 1, secretAliases: [], visibility: { mode: "party", memberIds: [] } } } : entry)
        if (path.endsWith("/knowledge")) return ok([])
        throw Error(path)
    })
})

it("ao abrir a Preparação ou posicionar token minimiza só as abertas", async () => {
    render(view("a"))
    click("Nota")
    await screen.findByText("Relato")
    act(() => { requestOpenPreparation({ campaignId: "a", recordId: "1" }) })
    await screen.findByLabelText("Restaurar janela Pista")
    click("Entrada")
    await screen.findByText("Profecia")
    act(() => { window.dispatchEvent(new CustomEvent("campaigns:token-placing", { detail: "a" })) })
    await screen.findByLabelText("Restaurar janela Oráculo")
    expect(screen.getByLabelText("Restaurar janela Pista")).toBeInTheDocument()
})

it("mantém as ações do mestre e fecha a janela ao confirmar a exclusão", async () => {
    master = true
    http.delete.mockImplementation(async () => {
        denied = true
        return ok({ id: "1" })
    })
    render(view("a"))
    click("Entrada")
    await screen.findByText("Profecia")
    expect(screen.getByText("Versões")).toBeInTheDocument()
    click("Excluir")
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Excluir"))
    await waitFor(() => expect(http.delete).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByLabelText(/Fechar janela/)).toBeNull())
})

it("abre a entrada vinculada em outra janela, sem duplicar nem navegar, e relê ao restaurar", async () => {
    const url = location.href
    render(view("a"))
    click("Nota")
    await screen.findByText("Relato")
    fireEvent.click(screen.getByText(/Oráculo/))
    await screen.findByText("Profecia")
    click("Entrada")
    expect(screen.getAllByText("Profecia")).toHaveLength(1)
    click("Minimizar janela Oráculo")
    expect(screen.queryByText("Profecia")).toBeNull()
    fireEvent.click(await screen.findByLabelText("Restaurar janela Oráculo"))
    expect(screen.queryByText("Profecia")).toBeNull()
    await screen.findByText("Profecia")
    click("Fechar janela Oráculo")
    await waitFor(() => expect(screen.queryByText("Profecia")).toBeNull())
    expect(location.href).toBe(url)
    expect(screen.getByText("Relato")).toBeInTheDocument()
})

it.each([true, false])("situação atual com mestre=%s", async (owner) => {
    master = owner
    render(view("a"))
    click("Estado")
    await screen.findByText(owner ? "Rascunho" : "Publicada")
    expect(screen.queryByText(owner ? "Publicada" : "Rascunho")).toBeNull()
})

it("ignora o cache da página se o acesso já caiu", async () => {
    client.setQueryData([...key, "entry", "1"], entry)
    denied = true
    render(view("a"))
    click("Entrada")
    expect(screen.queryByText("Profecia")).toBeNull()
    await screen.findByText("Este conteúdo não está mais disponível")
    expect(screen.queryByText("Oráculo")).toBeNull()
})

it.each([true, false])("remove título e texto após revogação, minimizada=%s", async (minimized) => {
    render(view("a"))
    click("Nota")
    await screen.findByText("Relato")
    if (minimized) {
        click("Minimizar janela Pista")
        await screen.findByLabelText("Restaurar janela Pista")
    }
    denied = true
    await act(async () => { await client.resetQueries({ queryKey: key }) })
    if (minimized) await screen.findByLabelText("Restaurar janela Conteúdo indisponível")
    else await screen.findByText("Este conteúdo não está mais disponível")
    expect(screen.queryByText("Relato")).toBeNull()
    expect(screen.queryByText("Pista")).toBeNull()
})

it.each(["b", ""])("fecha todas ao mudar para '%s'", async (next) => {
    const { rerender } = render(view("a"))
    click("Entrada")
    await screen.findByText("Profecia")
    click("Minimizar janela Oráculo")
    click("Nota")
    await screen.findByText("Relato")
    rerender(view(next))
    expect(screen.queryByText("Relato")).toBeNull()
    expect(screen.queryByLabelText(/Restaurar janela/)).toBeNull()
})
