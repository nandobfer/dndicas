/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { GlobalSearchFAB } from "@/components/ui/global-search-fab"
import { InlineSearch } from "@/components/ui/inline-search"
import { useCampaignRealtime } from "@/features/campaigns/hooks/useCampaignRealtime"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { WindowProvider } from "@/core/context/window-context"
import { renderWithQueryClient } from "../../test-utils"

const env = vi.hoisted(() => ({ path: "", user: "u", play: true, simulation: false, get: vi.fn(), catalog: vi.fn() }))
const bind = vi.hoisted(() => vi.fn())
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => true, acquireChannel: () => ({ bind, unbind: vi.fn() }), releaseChannel: vi.fn() }))
vi.mock("next/navigation", () => ({ usePathname: () => env.path, useRouter: () => ({}), useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: env.user, isSimulating: env.simulation, can: (key: string) => key === "campaigns.play" && env.play }) }))
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), api: { get: env.get } }))
vi.mock("@/core/utils/unified-search-client", () => ({ searchUnifiedEntitiesOnServer: env.catalog }))
vi.mock("@/features/rules/components/entity-renderers", () => ({ renderEntity: (item: { name: string }) => item.name }))
vi.mock("@/features/entity-understanding/components/entity-ai-understand-button", () => ({ EntityAIUnderstandButton: () => null }))

const path = `/campanhas/${"a".repeat(24)}`
const hit = { id: "1", title: "Pista", excerpt: "Um dragão", shared: false }
const result = (items: typeof hit[] = [], hasMore = false) => ({ data: { success: true, data: {
    query: "dragao", entries: { items: [], hasMore: false }, notes: { items, hasMore }, state: null,
} } })
const ui = () => <WindowProvider><GlobalSearchFAB /></WindowProvider>
const type = (value = "dragao") => fireEvent.change(screen.getByRole("textbox"), { target: { value } })
const tab = (name: string) => screen.getByRole("radio", { name })
function mount() {
    const view = renderWithQueryClient(ui())
    fireEvent.click(screen.getByLabelText("Pesquisar"))
    return view
}
beforeEach(() => {
    env.path = path
    env.user = "u"
    env.play = true
    env.simulation = false
    env.get.mockReset().mockResolvedValue(result([hit]))
    env.catalog.mockReset().mockResolvedValue([{ id: "r", type: "Regra", name: "Voo" }])
})

it("abre em Todos, destaca o termo sem acento e preserva o texto e as ações do Catálogo", async () => {
    mount()
    expect(tab("Todos")).toHaveAttribute("aria-checked", "true")
    type()
    expect((await screen.findByText("dragão")).tagName).toBe("MARK")
    await screen.findByText("Voo")
    fireEvent.click(tab("Diário"))
    expect(screen.queryByText("Voo")).toBeNull()
    fireEvent.click(tab("Catálogo"))
    expect(screen.getByRole("textbox")).toHaveValue("dragao")
    expect(screen.queryByText("Pista")).toBeNull()
    fireEvent.click(await screen.findByTitle("Abrir em nova janela"))
    expect(screen.getByLabelText("Minimizar janela Voo")).toBeInTheDocument()
})

it("Ctrl+K, ampliação da lista e resultado só na nota", async () => {
    env.catalog.mockResolvedValue([])
    const next = Promise.withResolvers<ReturnType<typeof result>>()
    env.get.mockResolvedValueOnce(result([hit], true)).mockReturnValueOnce(next.promise)
    renderWithQueryClient(ui())
    fireEvent.keyDown(window, { key: "k", ctrlKey: true })
    expect(tab("Todos")).toHaveAttribute("aria-checked", "true")
    type()
    fireEvent.click(await screen.findByText("Mostrar mais resultados do Diário"))
    await waitFor(() => expect(env.get.mock.calls.at(-1)?.[1].params).toMatchObject({ limit: "8", offset: "8" }))
    expect(screen.getByText("Pista")).toBeInTheDocument()
    next.resolve(result([{ ...hit, id: "2", title: "Outra" }]))
    await screen.findByText("Outra")
    await waitFor(() => expect(env.catalog).toHaveBeenCalled())
})

it("abre a entrada 101 sem mudar o termo", async () => {
    const entries = Array.from({ length: 101 }, (_, i) => ({ ...hit, id: String(i + 1), title: `Pista ${i + 1}`, kind: "npc" }))
    env.get.mockImplementation(async (url: string, options?: { params: { offset: string; limit: string } }) => {
        if (url.endsWith("/summary")) return { data: { success: true, data: { campaignId: path.slice(-24), color: "#aaaaaa" } } }
        if (url.endsWith("/entries/101")) return { data: { success: true, data: { ...entries[100], body: "Última pista", aliases: [], relations: [], tags: [], attachments: [], sources: [], mentions: [], images: [] } } }
        if (!url.endsWith("/search")) return { data: { success: true, data: [] } }
        const start = Number(options?.params.offset), end = start + Number(options?.params.limit)
        return { data: { success: true, data: { ...result().data.data, entries: { items: entries.slice(start, end), hasMore: end < entries.length } } } }
    })
    mount()
    fireEvent.click(tab("Diário"))
    type()
    for (let i = 8; i < 101; i += 8) {
        await screen.findByText(`Pista ${i}`)
        fireEvent.click(screen.getByText("Mostrar mais resultados do Diário"))
    }
    fireEvent.click(await screen.findByText("Pista 101"))
    await screen.findByText("Última pista")
    expect(screen.getByRole("textbox")).toHaveValue("dragao")
    expect(screen.queryByText("Mostrar mais resultados do Diário")).toBeNull()
})

it("aguarda a releitura do Catálogo mesmo com uma página vazia em cache", async () => {
    const next = Promise.withResolvers<unknown[]>()
    env.catalog.mockResolvedValueOnce([]).mockReturnValueOnce(next.promise)
    mount()
    fireEvent.click(tab("Catálogo"))
    type()
    await screen.findByText(/Nenhum resultado para/)
    fireEvent.click(tab("Diário"))
    fireEvent.click(tab("Catálogo"))
    await waitFor(() => expect(env.catalog).toHaveBeenCalledTimes(2))
    expect(screen.queryByText(/Nenhum resultado/)).toBeNull()
    expect(screen.getByText("Buscando…")).toBeInTheDocument()
    next.resolve([{ id: "r", type: "Regra", name: "Voo" }])
    await screen.findByText("Voo")
})

function LiveSearch() {
    useCampaignRealtime(env.user, path.slice(-24))
    return ui()
}

it.each([false, true])("transforma o link revogado em texto no FAB, primeiro GET atrasado=%s", async delayed => {
    bind.mockClear()
    let shared = true
    const first = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const entry = { ...hit, kind: "npc" }
    env.get.mockImplementation(async (url: string) => {
        const ok = (data: unknown) => ({ data: { success: true, data } })
        if (url.endsWith("/summary")) return ok({ campaignId: path.slice(-24), color: "#aaaaaa", canEdit: true })
        if (url.endsWith("/entries/1")) {
            const body = shared ? `[Relato](#diario-nota:${"b".repeat(24)})` : "Relato"
            started.resolve()
            if (shared && delayed) await first.promise
            return ok({ ...entry, body, aliases: [], relations: [], tags: [], attachments: [], sources: [], mentions: [], images: [] })
        }
        if (url.endsWith("/search")) return ok({ ...result().data.data, entries: { items: [entry], hasMore: false } })
        return ok([])
    })
    renderWithQueryClient(<LiveSearch />)
    fireEvent.click(screen.getByLabelText("Pesquisar"))
    type()
    fireEvent.click(await screen.findByTestId("journal-search-hit"))
    await started.promise
    if (!delayed) expect(await screen.findByTestId("journal-internal-link")).toHaveTextContent("Relato")
    shared = false
    act(() => {
        for (const [event, notify] of bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: path.slice(-24), noteRevoked: true })
    })
    await screen.findByText("Relato")
    await waitFor(() => expect(screen.queryByTestId("journal-internal-link")).toBeNull())
    // A resposta nova precisa chegar sem depender da anterior e continuar valendo depois dela.
    await act(async () => first.resolve())
    expect(screen.queryByTestId("journal-internal-link")).toBeNull()
    expect(screen.getByText("Relato")).toBeInTheDocument()
})

it.each([false, true])("descarta busca e nota no evento de revogação com GET pendente, minimizada=%s", async minimized => {
    bind.mockClear()
    const next = Promise.withResolvers<ReturnType<typeof result>>()
    env.get.mockImplementation(async (url: string) => {
        if (url.endsWith("/summary")) return { data: { success: true, data: { campaignId: path.slice(-24), color: "#aaaaaa", canEdit: true } } }
        if (url.endsWith("/notes/1")) return { data: { success: true, data: { ...hit, shared: true, body: "Relato", mentions: [] } } }
        return result([{ ...hit, shared: true }])
    })
    renderWithQueryClient(<LiveSearch />)
    fireEvent.click(screen.getByLabelText("Pesquisar"))
    type()
    fireEvent.click(await screen.findByTestId("journal-search-hit"))
    await screen.findByText("Relato")
    if (minimized) {
        fireEvent.click(screen.getByLabelText("Minimizar janela Pista"))
        await screen.findByLabelText("Restaurar janela Pista")
    }
    expect(screen.getByText("Notas (1)")).toBeInTheDocument()
    env.get.mockClear().mockReturnValue(next.promise)
    act(() => {
        for (const [event, notify] of bind.mock.calls) if (event === CAMPAIGN_EVENTS.journal) notify({ campaignId: path.slice(-24), noteRevoked: true })
    })
    await waitFor(() => {
        expect(env.get.mock.calls.some(([url]) => url.endsWith("/search"))).toBe(true)
        expect(env.get.mock.calls.some(([url]) => url.endsWith("/notes/1"))).toBe(true)
        expect(screen.queryByLabelText(/janela Pista/)).toBeNull()
        expect(screen.queryByText(/Pista|Relato|dragão|Notas \(1\)/)).toBeNull()
    })
})

it.each(["FAB", "Início"])("%s oferece repetir a página do Catálogo que falhou", async mode => {
    env.path = "/spells"
    const page = Array.from({ length: 20 }, (_, i) => ({ id: String(i), type: "Regra", name: `Item ${i}` }))
    env.catalog.mockResolvedValueOnce(page).mockRejectedValueOnce(Error())
    let load: (() => void) | undefined
    vi.stubGlobal("IntersectionObserver", class {
        constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
        observe() { load = () => this.callback([{ isIntersecting: true }]) }
        disconnect() {}
        unobserve() {}
    })
    try {
        if (mode === "FAB") mount()
        else renderWithQueryClient(<WindowProvider><InlineSearch /></WindowProvider>)
        type()
        await screen.findByText("Item 19")
        act(() => load?.())
        await screen.findByText("Catálogo indisponível")
        expect(screen.queryByText("Fim da lista")).toBeNull()
        fireEvent.click(screen.getByText("Tentar de novo"))
        await screen.findByText("Voo")
        expect(screen.getAllByText("Item 19")).toHaveLength(1)
        expect(env.catalog.mock.calls.map(call => call[2])).toEqual([0, 20, 20])
    } finally {
        vi.unstubAllGlobals()
    }
})

it("só mostra o vazio geral após ambas as respostas", async () => {
    const next = Promise.withResolvers<ReturnType<typeof result>>()
    env.get.mockReturnValue(next.promise)
    env.catalog.mockResolvedValue([])
    mount()
    type()
    await waitFor(() => expect(env.catalog).toHaveBeenCalled())
    expect(screen.queryByText(/Nenhum resultado/)).toBeNull()
    next.resolve(result())
    await screen.findByText(/Nenhum resultado para/)
})

it.each(["Diário", "Catálogo"])("isola a falha de %s e permite repetir", async (source) => {
    const failed = source === "Diário" ? env.get : env.catalog
    failed.mockRejectedValueOnce(Error())
    mount()
    type()
    await screen.findByText(`${source} indisponível`)
    await screen.findByText(source === "Diário" ? "Voo" : "Pista")
    fireEvent.click(screen.getByText("Tentar de novo"))
    await screen.findByText(source === "Diário" ? "Pista" : "Voo")
})

it.each(["/spells", "/campanhas-maddox/mesa", "simulação", "permissão"])("somente Catálogo: %s", async (mode) => {
    if (mode.startsWith("/")) env.path = mode
    env.simulation = mode === "simulação"
    env.play = mode !== "permissão"
    mount()
    type()
    await screen.findByText("Voo")
    expect(screen.queryByRole("radiogroup")).toBeNull()
    expect(env.get).not.toHaveBeenCalled()
})

it.each([`/campanhas/${"b".repeat(24)}/preparacao`, "/spells"])("descarta resposta atrasada em %s", async (destination) => {
    const first = Promise.withResolvers<ReturnType<typeof result>>()
    env.get.mockReturnValueOnce(first.promise).mockResolvedValue(result())
    const view = mount()
    type()
    await waitFor(() => expect(env.get).toHaveBeenCalled())
    env.path = destination
    view.rerender(ui())
    expect(screen.queryByRole("textbox")).toBeNull()
    fireEvent.keyDown(window, { key: "k", metaKey: true })
    type()
    await act(async () => first.resolve(result([hit])))
    await screen.findByText("Voo")
    expect(screen.queryByText("Pista")).toBeNull()
})

it("um caractere consulta somente o Catálogo", async () => {
    mount()
    type("v")
    await screen.findByText(/Digite ao menos 2/)
    await screen.findByText("Voo")
    expect(env.get).not.toHaveBeenCalled()
})

it("em Diário não consulta o Catálogo e a falha de ampliação retira os trechos antigos", async () => {
    env.get.mockResolvedValueOnce(result([hit], true)).mockRejectedValueOnce(Error())
    mount()
    fireEvent.click(tab("Diário"))
    type()
    fireEvent.click(await screen.findByText("Mostrar mais resultados do Diário"))
    await screen.findByText("Diário indisponível")
    expect(screen.queryByText("Pista")).toBeNull()
    expect(env.catalog).not.toHaveBeenCalled()
})

it("abre o resultado sem fechar a busca e limpa inclusive a janela ao mudar de conta", async () => {
    env.get.mockImplementation(async (url: string) => {
        if (url.endsWith("/summary")) return { data: { success: true, data: { campaignId: path.slice(-24), color: "#aaaaaa" } } }
        if (url.endsWith("/notes/1")) return { data: { success: true, data: { ...hit, body: "Relato", mentions: [] } } }
        return result([hit])
    })
    const view = mount()
    type()
    fireEvent.click(await screen.findByTestId("journal-search-hit"))
    await screen.findByText("Relato")
    expect(screen.getByRole("textbox")).toHaveValue("dragao")
    env.user = "outro"
    view.rerender(ui())
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByText("Relato")).toBeNull()
})
