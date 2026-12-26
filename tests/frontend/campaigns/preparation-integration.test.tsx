/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { z } from "zod"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { CampaignPreparation } from "@/features/campaigns/components/preparation/CampaignPreparation"
import type { Campaign } from "@/features/campaigns/types"
import { SheetInput } from "@/features/character-sheets/components/sheet-input"
import { usePatchSheet } from "@/features/character-sheets/api/character-sheets-queries"

const get = vi.hoisted(() => vi.fn())
vi.mock("@/features/monsters/api/npcs-queries", () => ({
    useInfiniteNpcs: () => ({ data: { pages: [{ items: [{ _id: "pet", name: "Alfa", hitPointsFormula: "2d8" }] }] } }),
}))
vi.mock("@/features/monsters/api/monsters-queries", () => ({
    useInfiniteMonsters: () => ({ data: { pages: [{ items: [{ _id: "gob", name: "Goblin", hitPointsFormula: "2d8" }] }] } }),
}))
vi.mock("@/features/dice-roller/components/hp-dice-panel", () => ({ HpDicePanel: () => null }))
// O banco de personagens preparados fica vazio: tem os próprios testes em `pregens.test.tsx`.
vi.mock("@/lib/api", async (original) => ({
    ...(await original<typeof import("@/lib/api")>()),
    api: { get: (url: string, ...rest: unknown[]) => (url.endsWith("/pregens") ? Promise.resolve({ data: { success: true, data: [] } }) : url.endsWith("/pregen-drafts") ? Promise.resolve({ data: { success: true, data: { canEdit: false, ai: { available: false, reason: null }, images: false, defaults: { count: 1, level: 1 }, batches: [], drafts: [], balance: null } } }) : get(url, ...rest)) },
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/campanhas" }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ can: () => false }) }))
vi.mock("@/features/races/api/races-queries", () => ({ useInfiniteRaces: () => ({}) }))
vi.mock("@/features/backgrounds/api/backgrounds-queries", () => ({ useInfiniteBackgrounds: () => ({}) }))
vi.mock("@/features/classes/api/classes-queries", () => ({ useInfiniteClasses: () => ({}), useClass: () => ({}) }))
vi.mock("@/features/feats/hooks/useFeats", () => ({ useFeats: () => ({}) }))
vi.mock("@/features/character-sheets/components/compact-rich-input", () => ({ CompactRichInput: () => null }))
type Selection = { onSelect: (row: object) => void }
vi.mock("@/features/races/components/races-table", () => ({
    RacesTable: ({ onSelect }: Selection) => <button onClick={() => onSelect({ _id: "r", name: "Elfo" })}>Elfo</button>,
}))
vi.mock("@/features/backgrounds/components/backgrounds-table", () => ({
    BackgroundsTable: ({ onSelect }: Selection) => <button onClick={() => onSelect({ _id: "b", name: "Soldado" })}>Soldado</button>,
}))
vi.mock("@/features/classes/components/classes-table", () => ({
    ClassesTable: ({ onSelect }: Selection) => <button onClick={() => onSelect({ _id: "c", name: "Mago" })}>Mago</button>,
}))
vi.mock("@/features/races/components/race-preview", () => ({ RacePreview: () => null }))
vi.mock("@/features/backgrounds/components/background-preview", () => ({ BackgroundPreview: () => null }))
vi.mock("@/features/classes/components/class-preview", () => ({ ClassPreview: () => null }))
vi.mock("@/features/character-sheets/components/sheet-form", () => ({
    SheetForm: function Form({ sheet }: { sheet: typeof card }) {
        const patch = usePatchSheet(sheet._id)
        return (
            <div>
                Ficha aberta: {sheet.name}
                <SheetInput aria-label="Nome" value={sheet.name} onChangeValue={(name) => patch.mutate({ name })} />
                <SheetInput
                    type="number"
                    showControls
                    value={7}
                    onChangeValue={(v) => patch.mutate({ hpCurrent: Number(v) })}
                />
                {patch.isPending && <span>Ajuste pendente</span>}
            </div>
        )
    },
}))
vi.mock("@/features/monsters/components/npc-form-modal", () => ({
    NpcFormModal: ({ isSubmitting }: { isSubmitting: boolean }) => <input placeholder="Nome em edição" disabled={isSubmitting} />,
}))

const me = { id: "m", userId: "u", role: "owner" as const, name: "Ana", primaryColor: "#ffffff", avatarUrl: null }
const campaign: Campaign = {
    id: "a",
    me,
    members: [me],
    name: "Ilha",
    ownerName: "Ana",
    system: "dnd",
    description: "",
    accessVersion: 1,
    status: "active",
    updatedAt: "",
    coverUrl: null,
}
const card = { _id: "x", name: "Lira", memberId: "m", revision: 1, level: 1, canEdit: true }
const ok = (rows: unknown[]) => ({ data: { success: true, data: rows } })
const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ data: card }, { headers: { "X-Revision": "1" } }))
function mount() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
        <QueryClientProvider client={client}>
            <CampaignPreparation campaign={campaign} />
        </QueryClientProvider>,
    )
    return async (kind: string) =>
        act(async () => {
            await client.invalidateQueries({ queryKey: ["campaigns", "u", "a", kind] })
        })
}
beforeEach(() => {
    request.mockClear()
    get.mockReset().mockResolvedValue(ok([card]))
    vi.stubGlobal("fetch", request)
})
afterEach(() => vi.unstubAllGlobals())

it.each(["HTTP", "HTTPS"])("conclui o assistente em %s, grava apenas na campanha e abre a ficha vinculada", async (protocol) => {
    if (protocol === "HTTP") vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) })
    else expect(typeof crypto.randomUUID).toBe("function")
    get.mockResolvedValueOnce(ok([]))
    mount()
    await screen.findByText("Nenhum personagem vinculado.")
    fireEvent.pointerDown(screen.getByText("Adicionar personagem"), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByText("Criar personagem"))
    const name = await screen.findByPlaceholderText("NOME DO PERSONAGEM")
    fireEvent.change(name, { target: { value: "Lira" } })
    fireEvent.blur(name)
    for (const label of ["Raça", "Elfo", "Origem", "Soldado", "Classe", "Mago", "Atributos"]) fireEvent.click(screen.getByText(label))
    fireEvent.click(screen.getByLabelText("Aumentar Força"))
    fireEvent.click(screen.getByText("Salvar"))
    expect(await screen.findByText("Ficha aberta: Lira")).toBeInTheDocument()
    const posts = request.mock.calls.filter(([, init]) => init?.method === "POST")
    expect(posts.map(([url]) => url)).toEqual(["/api/campaigns/a/characters"])
    const body = JSON.parse(String(posts[0][1]?.body))
    expect(z.string().uuid().safeParse(body.operation).success).toBe(true)
    expect(body).toMatchObject({
        sheet: { name: "Lira", raceRef: "r", originRef: "b", classRef: "c", strength: 9 },
    })
    expect(request).toHaveBeenCalledWith("/api/campaigns/a/characters/x", expect.anything())
})

it.each([
    ["Meus NPCs", "Alfa", "userNpc", "pet"],
    ["Catálogo de Monstros", "Goblin", "monster", "gob"],
])("em HTTP passa de %s aos PV e vincula dois exemplares independentes", async (menu, name, sourceKind, sourceId) => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) })
    get.mockResolvedValue(ok([]))
    mount()
    fireEvent.click(screen.getByText("NPCs"))
    await screen.findByText("Nenhum NPC na campanha.")
    const operations = new Set<string>()
    const rows = []
    for (const instanceNumber of [1, 2]) {
        fireEvent.pointerDown(screen.getByText("Adicionar NPC"), { button: 0, ctrlKey: false })
        fireEvent.click(await screen.findByText(menu))
        const picker = await screen.findByRole("dialog", { name: menu })
        fireEvent.click(within(picker).getByText(name))
        const hp = await screen.findByRole("dialog", { name: "Definir PV inicial" })
        expect(picker).not.toBeInTheDocument()
        expect(within(hp).getByText(name)).toBeInTheDocument()
        expect(within(hp).getByText(/Fórmula de PV: 2d8/)).toBeInTheDocument()
        expect(request).toHaveBeenCalledTimes(instanceNumber - 1)
        const row = {
            id: `npc-${instanceNumber}`, instanceNumber, sourceKind, source: { name },
            hpMax: 9, hpCurrent: 9, hpTemp: 0, access: { read: true, edit: true, move: true },
        }
        rows.push(row)
        get.mockResolvedValue(ok([...rows]))
        request.mockResolvedValueOnce(Response.json({ data: row }))
        fireEvent.click(within(hp).getByText("Usar média"))
        await waitFor(() => expect(hp).not.toBeInTheDocument())
        expect(screen.getAllByText("Editar NPC")).toHaveLength(instanceNumber)
        expect(request).toHaveBeenCalledTimes(instanceNumber)
        const [url, init] = request.mock.calls[instanceNumber - 1]
        expect(url).toBe("/api/campaigns/a/npcs")
        expect(init?.method).toBe("POST")
        const body = JSON.parse(String(init?.body))
        expect(body).toMatchObject({ sourceKind, sourceId, method: "average" })
        operations.add(z.string().uuid().parse(body.operation))
    }
    expect(operations.size).toBe(2)
})

it("oferece vincular sem retrato preservando a operação e os PV manuais", async () => {
    get.mockResolvedValue(ok([]))
    mount()
    fireEvent.click(screen.getByText("NPCs"))
    await screen.findByText("Nenhum NPC na campanha.")
    fireEvent.pointerDown(screen.getByText("Adicionar NPC"), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByText("Catálogo de Monstros"))
    fireEvent.click(await screen.findByText("Goblin"))
    const hp = await screen.findByRole("dialog", { name: "Definir PV inicial" })
    const input = await within(hp).findByDisplayValue("9")
    fireEvent.change(input, { target: { value: "23" } })
    fireEvent.blur(input)
    request.mockResolvedValueOnce(Response.json({ code: "PORTRAIT_UNAVAILABLE" }, { status: 502 }))
    fireEvent.click(within(hp).getByText("Definir"))
    fireEvent.click(await screen.findByText("Vincular sem retrato"))
    await waitFor(() => expect(hp).not.toBeInTheDocument())
    expect(request).toHaveBeenCalledTimes(2)
    const [first, second] = request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(first).toMatchObject({ sourceId: "gob", operation: expect.any(String), method: "manual", value: 23 })
    expect(second).toEqual({ ...first, skipPortrait: true })
})

it("Escape com o nome em edição conclui a digitação e aguarda a resposta do PATCH", async () => {
    mount()
    await screen.findByText("Lira")
    fireEvent.click(screen.getByRole("heading", { name: "Lira" }))
    const name = await screen.findByRole("textbox", { name: "Nome" })
    const response = Promise.withResolvers<Response>()
    request.mockReturnValueOnce(response.promise)
    name.focus()
    fireEvent.change(name, { target: { value: "Lira do Norte" } })
    fireEvent.keyDown(name, { key: "Escape" })
    await waitFor(() => expect(request).toHaveBeenCalledWith("/api/campaigns/a/characters/x", expect.objectContaining({
        method: "PATCH", body: JSON.stringify({ name: "Lira do Norte" }),
    })))
    expect(screen.getByLabelText("Nome")).toHaveValue("Lira do Norte")
    response.resolve(Response.json({ data: { ...card, name: "Lira do Norte" } }, { headers: { "X-Revision": "2" } }))
    await waitFor(() => expect(screen.queryByText("Ajuste pendente")).toBeNull())
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(screen.queryByLabelText("Nome")).toBeNull())
})

it("protege o ajuste local de PV ao pressionar Escape antes do debounce", async () => {
    mount()
    await screen.findByText("Lira")
    fireEvent.click(screen.getByRole("heading", { name: "Lira" }))
    const input = await screen.findByRole("spinbutton")
    fireEvent.click(input.nextElementSibling!)
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.getByRole("spinbutton")).toHaveValue(8)
    await waitFor(() =>
        expect(request).toHaveBeenCalledWith("/api/campaigns/a/characters/x", expect.objectContaining({ method: "PATCH", body: '{"hpCurrent":8}' })),
    )
    fireEvent.keyDown(document, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("spinbutton")).toBeNull())
})

it.each(["retomar", "conflito", "revogar", "descartar"])("recebe 503 entre o clique e a emissão do ajuste: %s", async (action) => {
    const refresh = mount()
    await screen.findByText("Lira")
    fireEvent.click(screen.getByRole("heading", { name: "Lira" }))
    const input = await screen.findByRole("spinbutton")
    fireEvent.click(input.nextElementSibling!)
    get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } })
    await refresh("characters")
    await screen.findByText(/Salvamento pausado/)
    await screen.findByText("Ajuste pendente")
    const patches = () => request.mock.calls.filter(([, init]) => init?.method === "PATCH")
    expect(patches()).toHaveLength(0)
    if (action === "descartar") {
        fireEvent.keyDown(document, { key: "Escape" })
        await screen.findByText("Descartar e fechar")
    }
    if (action === "conflito") get.mockResolvedValueOnce(ok([{ ...card, revision: 2 }]))
    if (action === "revogar") get.mockResolvedValueOnce(ok([]))
    await refresh("characters")
    if (action === "retomar") {
        await waitFor(() => expect(patches()).toHaveLength(1))
        const [, init] = patches()[0]
        expect(new Headers(init?.headers).get("If-Match")).toBe("1")
        expect(JSON.parse(String(init?.body))).toEqual({ hpCurrent: 8 })
        await waitFor(() => expect(screen.queryByText("Ajuste pendente")).toBeNull())
        fireEvent.keyDown(document, { key: "Escape" })
    } else if (action === "descartar") {
        await waitFor(() => expect(screen.queryByText(/Salvamento pausado/)).toBeNull())
        fireEvent.click(screen.getByText("Descartar e fechar"))
    } else if (action === "conflito") {
        await screen.findByText(/Outra pessoa alterou/)
        await waitFor(() => expect(screen.queryByText("Ajuste pendente")).toBeNull())
        fireEvent.keyDown(document, { key: "Escape" })
        fireEvent.click(await screen.findByText("Descartar e fechar"))
    }
    await waitFor(() => expect(screen.queryByRole("spinbutton")).toBeNull())
    expect(patches()).toHaveLength(action === "retomar" ? 1 : 0)
})

it("mantém a ficha aberta numa queda de rede e a fecha após desvinculação confirmada", async () => {
    const refresh = mount()
    await screen.findByText("Lira")
    fireEvent.click(screen.getByRole("heading", { name: "Lira" }))
    const input = await screen.findByRole("spinbutton")
    fireEvent.change(input, { target: { value: "12" } })
    get.mockRejectedValueOnce(new Error("offline"))
    await refresh("characters")
    await screen.findByText(/Salvamento pausado/)
    expect(input.closest("[inert]")).not.toBeNull()
    await refresh("characters")
    await waitFor(() => expect(input.closest("[inert]")).toBeNull())
    expect(screen.getByRole("spinbutton")).toHaveValue(12)
    get.mockResolvedValueOnce(ok([]))
    await refresh("characters")
    await waitFor(() => expect(screen.queryByRole("spinbutton")).toBeNull())
})

it("preserva o rascunho durante 503, volta a editar e descarta o conteúdo em 403", async () => {
    const npc = {
        id: "n",
        source: { name: "Lobo" },
        sourceKind: "monster",
        instanceNumber: 1,
        hpCurrent: 7,
        hpMax: 7,
        hpTemp: 0,
        access: { read: true, edit: true, move: true },
    }
    get.mockResolvedValueOnce(ok([])).mockResolvedValue(ok([npc]))
    const refresh = mount()
    fireEvent.click(screen.getByText("NPCs"))
    fireEvent.click(await screen.findByText("Editar NPC"))
    const draft = screen.getByPlaceholderText("Nome em edição")
    fireEvent.change(draft, { target: { value: "Alfa" } })
    get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 503 } })
    await refresh("npcs")
    await screen.findByRole("alert")
    expect(draft).toBeDisabled()
    await refresh("npcs")
    await waitFor(() => expect(draft).toBeEnabled())
    expect(screen.getByDisplayValue("Alfa")).toBe(draft)
    get.mockRejectedValueOnce({ isAxiosError: true, response: { status: 403 } })
    await refresh("npcs")
    await waitFor(() => expect(screen.queryByDisplayValue("Alfa")).toBeNull())
    expect(screen.queryByText("Lobo")).toBeNull()
})
