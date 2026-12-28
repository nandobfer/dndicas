/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { GlobalSearchFAB } from "@/components/ui/global-search-fab"
import { WindowProvider } from "@/core/context/window-context"
import { renderWithQueryClient } from "../../test-utils"

const env = vi.hoisted(() => ({ path: "", user: "u", play: true, simulation: false, get: vi.fn(), catalog: vi.fn() }))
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
    await waitFor(() => expect(env.get.mock.calls.at(-1)?.[1].params.limit).toBe("16"))
    expect(screen.getByText("Pista")).toBeInTheDocument()
    next.resolve(result([hit, { ...hit, id: "2", title: "Outra" }]))
    await screen.findByText("Outra")
    await waitFor(() => expect(env.catalog).toHaveBeenCalled())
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
