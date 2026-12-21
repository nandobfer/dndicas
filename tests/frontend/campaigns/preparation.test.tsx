/** @vitest-environment happy-dom */
import { vi, expect, beforeEach, afterEach, it } from "vitest"
import { screen, fireEvent, waitFor, within, act } from "@testing-library/react"
import { renderWithQueryClient } from "../test-utils"
import { CampaignPreparation } from "@/features/campaigns/components/preparation/CampaignPreparation"
import { NpcControlDialog } from "@/features/campaigns/components/preparation/NpcControlDialog"
import { CampaignNpcs, type Npc } from "@/features/campaigns/components/preparation/CampaignNpcs"
import { pendingImageRequest } from "@/features/campaigns/hooks/useCampaignImageGeneration"
import * as ids from "@/lib/random-id"
import { campaignSheetClient } from "@/features/campaigns/api/campaign-sheet-client"
import { AssistedSheetCreationModal } from "@/features/character-sheets/components/assisted-sheet-creation-modal"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"

const mock = vi.hoisted(() => ({ rows: [] as unknown[], submit: vi.fn(), save: vi.fn(), refetch: vi.fn(), error: false }))
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({
    usePreparation: () => ({ ...mock, query: { isError: mock.error, refetch: mock.refetch } }),
}))
vi.mock("@/features/races/api/races-queries", () => ({ useInfiniteRaces: () => ({}) }))
vi.mock("@/features/backgrounds/api/backgrounds-queries", () => ({ useInfiniteBackgrounds: () => ({}) }))
vi.mock("@/features/classes/api/classes-queries", () => ({ useInfiniteClasses: () => ({}), useClass: () => ({}) }))
vi.mock("@/features/character-sheets/components/compact-rich-input", () => ({ CompactRichInput: () => null }))
vi.mock("@/features/monsters/components/npc-preview", () => ({ NpcPreview: () => <p>Bloco da criatura</p> }))
vi.mock("@/features/monsters/components/npc-form-modal", () => ({
    NpcFormModal: ({ onSave, onClose, portraitPicker }: {
        onSave: (data: object) => void
        onClose: () => void
        portraitPicker?: (name: string, image: string, select: (url: string) => void) => React.ReactNode
    }) => (
        <>
            <button onClick={() => onSave({ name: "Lobo", hitPointsFormula: "2d8" })}>Editor de criatura</button>
            <button onClick={onClose}>Descartar NPC</button>
            {portraitPicker?.("Criatura", "", vi.fn())}
        </>
    ),
}))
let finish: () => void
type AnimatedRoll = { total: number; rollId: string }
vi.mock("@/features/dice-roller/components/hp-dice-panel", () => ({
    HpDicePanel: ({ rollRequest, onRollResolved }: { rollRequest: () => Promise<AnimatedRoll>; onRollResolved: (total: number, result: AnimatedRoll) => void }) => (
        <button
            onClick={async () => {
                const result = await rollRequest()
                finish = () => onRollResolved(result.total, result)
            }}
        >
            Rolar PV
        </button>
    ),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({}), useSearchParams: () => new URLSearchParams(), usePathname: () => "/campanhas" }))
const me: CampaignMember = { id: "m", userId: "a", role: "owner", name: "Ana", primaryColor: "#ffffff", avatarUrl: null },
    player: CampaignMember = { ...me, id: "p", userId: "b", role: "player", name: "Bia" }
const campaign: Campaign = {
    id: "c",
    me,
    members: [me, player],
    name: "Ilha",
    ownerName: "Ana",
    system: "dnd",
    description: "",
    accessVersion: 1,
    status: "active",
    updatedAt: "",
    coverUrl: null,
}
const npc = {
    id: "n",
    hpMax: 9,
    hpCurrent: 7,
    hpTemp: 2,
    sourceKind: "monster",
    source: { name: "Goblin" },
    access: { read: true, edit: true, move: true },
    revision: 2,
    controllerMemberId: "p",
    permissions: { read: true, edit: false, move: true },
    instanceNumber: 1,
} as Npc
vi.mock("@/features/feats/hooks/useFeats", () => ({ useFeats: () => ({}) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ can: () => false }) }))
beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ items: [] })),
    )
    mock.rows = []
    mock.error = false
})
afterEach(() => {
    vi.unstubAllGlobals()
})
it("exibe vários personagens do jogador, arquivamento e erro de consulta", () => {
    mock.rows = ["Fera", "Arwen"].map((name) => ({ _id: name, name, level: 1, memberId: "p" }))
    const view = renderWithQueryClient(<CampaignPreparation campaign={campaign} />)
    expect(screen.getByText("Fera")).toBeInTheDocument()
    expect(screen.getByText("Arwen")).toBeInTheDocument()
    expect(screen.getByText("Bia")).toBeInTheDocument()
    mock.error = true
    view.rerender(<CampaignPreparation campaign={{ ...campaign, status: "archived" }} />)
    expect(screen.queryByText("Adicionar personagem")).toBeNull()
    expect(screen.getByRole("alert")).toBeInTheDocument()
})
it("distingue vazio de NPCs para mestre e jogador, busca sem resultado e erro", async () => {
    const view = renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    expect(screen.getByText("Nenhum NPC na campanha.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Criar o primeiro NPC" })).toBeInTheDocument()
    view.rerender(<CampaignNpcs campaign={{ ...campaign, me: player }} />)
    await waitFor(() => expect(screen.getByText("Nenhum NPC compartilhado.")).toBeInTheDocument())
    expect(screen.queryByRole("button", { name: "Criar o primeiro NPC" })).toBeNull()
    expect(screen.queryByText("Adicionar NPC")).toBeNull()
    mock.rows = [npc]
    view.rerender(<CampaignNpcs campaign={campaign} />)
    fireEvent.change(screen.getByLabelText("Buscar NPCs"), { target: { value: "orc" } })
    fireEvent.click(await screen.findByRole("button", { name: "Limpar busca" }, { timeout: 2000 }))
    await waitFor(() => expect(screen.getByText("Goblin")).toBeInTheDocument())
    expect(screen.getByLabelText("Buscar NPCs")).toHaveValue("")
    mock.rows = []
    mock.error = true
    view.rerender(<CampaignNpcs campaign={campaign} />)
    fireEvent.click(await screen.findByRole("button", { name: /Tentar novamente/ }))
    expect(mock.refetch).toHaveBeenCalled()
})
it("mantém as ações do NPC dentro do card, com controle e retrato no menu", async () => {
    mock.rows = [npc]
    const view = renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    const card = screen.getByRole("region", { name: "Goblin" })
    expect(within(card).getByText("Bia")).toBeInTheDocument()
    expect(within(card).getByRole("button", { name: /Editar NPC/ })).toBeInTheDocument()
    expect(screen.queryByText("Gerenciar controle")).toBeNull()
    fireEvent.pointerDown(within(card).getByRole("button", { name: "Mais ações de Goblin" }), { button: 0, ctrlKey: false })
    expect(await screen.findByRole("menuitem", { name: /Alterar retrato/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole("menuitem", { name: /Gerenciar controle/ }))
    expect(await screen.findByRole("dialog", { name: "Gerenciar controle" })).toBeInTheDocument()
    view.unmount()
    mock.rows = [{ ...npc, access: { read: true, edit: false, move: false } }]
    renderWithQueryClient(<CampaignNpcs campaign={{ ...campaign, me: player }} />)
    expect(screen.getByText("Sem controle de movimento")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Editar NPC/ })).toBeNull()
    expect(screen.queryByRole("button", { name: "Mais ações de Goblin" })).toBeNull()
})
it("mostra vazio de personagens com ação e Alterar retrato dentro do card", () => {
    const view = renderWithQueryClient(<CampaignPreparation campaign={campaign} />)
    expect(screen.getByText("Nenhum personagem vinculado.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Criar o primeiro personagem" })).toBeInTheDocument()
    mock.rows = [{ _id: "Fera", name: "Fera", level: 1, memberId: "p", revision: 1 }]
    view.rerender(<CampaignPreparation campaign={{ ...campaign }} />)
    const footer = screen.getByText("Alterar retrato").closest("[data-sheet-card-footer]") as HTMLElement
    expect(footer).not.toBeNull()
    expect(footer.parentElement!.textContent).toContain("Fera")
})
const uuidV4 = expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i)
it.each(["sucesso tardio", "erro tardio", "geração em andamento"])("descarta a tentativa local ao encerrar o rascunho de NPC: %s", async (outcome) => {
    const post = Promise.withResolvers<Response>()
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith("/generations") && init.method === "POST") return post.promise
        if (url.endsWith("/generations/job")) return Response.json({ data: { status: "running" } })
        const data = url.endsWith("/generator") ? { available: true, remaining: 3 } : { items: [] }
        return Response.json({ data })
    })
    vi.stubGlobal("fetch", fetcher)
    const view = renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    fireEvent.pointerDown(screen.getByText("Adicionar NPC"), { button: 0, ctrlKey: false })
    const create = await screen.findByText("Criar NPC")
    const draftId = ids.randomId()
    const id = vi.spyOn(ids, "randomId").mockReturnValueOnce(draftId)
    try {
        fireEvent.click(create)
    } finally {
        id.mockRestore()
    }
    const pending = () => pendingImageRequest(campaign, { kind: "npcs", draftId, description: "Criatura" })
    fireEvent.click(await screen.findByText("Alterar retrato"))
    fireEvent.click(await screen.findByText("Gerar com IA"))
    fireEvent.click(await screen.findByText("Gerar imagem"))
    await screen.findByText("Preparando…")
    if (outcome === "geração em andamento") {
        post.resolve(Response.json({ data: { id: "job" } }))
        await screen.findByText("Gerando…")
    }
    fireEvent.click(screen.getByText("Cancelar"))
    view.rerender(<CampaignNpcs campaign={{ ...campaign }} />)
    expect(pending()?.description).toBe("Criatura")
    if (outcome === "geração em andamento") view.unmount()
    else fireEvent.click(screen.getByText("Descartar NPC"))
    expect(pending()).toBeUndefined()
    await act(async () => {
        if (outcome === "sucesso tardio") post.resolve(Response.json({ data: { id: "job" } }))
        if (outcome === "erro tardio") post.reject(new Error("Sem conexão"))
    })
    expect(pending()).toBeUndefined()
    expect(fetcher.mock.calls.filter(([, init]) => init.method)).toHaveLength(1)
})
it("retoma a geração no mesmo rascunho de NPC e isola o próximo enquanto a primeira está pendente", async () => {
    const posts: RequestInit[] = []
    const reply = (data: unknown) => Response.json({ data })
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith("/generator")) return reply({ available: true, remaining: 3, references: true })
        if (url.endsWith("/generations")) return reply({ id: `job${posts.push(init)}` })
        if (url.endsWith("/generations/job1")) return reply({ status: "running" })
        if (url.endsWith("/generations/job2")) return reply({ status: "queued" })
        return reply({ items: [{ id: "ref", name: "Floresta", mime: "image/png", size: 100 }] })
    }))
    renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    async function create() {
        fireEvent.pointerDown(screen.getByText("Adicionar NPC"), { button: 0, ctrlKey: false })
        fireEvent.click(await screen.findByText("Criar NPC"))
        fireEvent.click(await screen.findByText("Alterar retrato"))
    }
    await create()
    fireEvent.click(await screen.findByText("Gerar com IA"))
    fireEvent.change(await screen.findByLabelText("Descrição"), { target: { value: "Goblin" } })
    fireEvent.click(await screen.findByRole("checkbox", { name: "Referência" }))
    fireEvent.click(screen.getByText("Gerar imagem"))
    await screen.findByText("Gerando…")
    fireEvent.click(screen.getByText("Cancelar"))
    fireEvent.click(screen.getByText("Alterar retrato"))
    await screen.findByText("Gerando…")
    expect(screen.getByLabelText("Descrição")).toHaveValue("Goblin")
    expect(await screen.findByRole("checkbox", { name: "Referência" })).toBeChecked()
    expect(screen.getByText("Gerar novamente")).toBeDisabled()
    expect(posts).toHaveLength(1)
    fireEvent.click(screen.getByText("Cancelar"))
    fireEvent.click(screen.getByText("Descartar NPC"))
    await create()
    fireEvent.click(await screen.findByText("Gerar com IA"))
    expect(await screen.findByLabelText("Descrição")).toHaveValue("Criatura")
    expect(await screen.findByRole("checkbox", { name: "Referência" })).not.toBeChecked()
    fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Dragão" } })
    fireEvent.click(screen.getByText("Gerar imagem"))
    await screen.findByText("Na fila")
    expect(posts.map((post) => JSON.parse(String(post.body)))).toEqual([
        { kind: "npcs", description: "Goblin", ratio: "1:1", references: ["ref"] },
        { kind: "npcs", description: "Dragão", ratio: "1:1", references: [] },
    ])
    expect(new Headers(posts[0].headers).get("X-Operation")).not.toBe(new Headers(posts[1].headers).get("X-Operation"))
})

it("seleciona a origem pelos cards de Minhas Fichas em HTTP e pede confirmação antes da cópia", async () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) })
    const sheet = { _id: "original", name: "Lira", level: 3 }
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => Response.json({ sheets: [sheet], hasNextPage: false })),
    )
    mock.save.mockResolvedValue({ ...sheet, _id: "copia" })
    renderWithQueryClient(<CampaignPreparation campaign={campaign} />)
    fireEvent.pointerDown(screen.getByText("Adicionar personagem"), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByText("Vincular ficha existente"))
    await screen.findByText("Lira")
    // GlassCard troca o nó estático pelo animado logo após a montagem.
    fireEvent.click(screen.getByRole("heading", { name: "Lira" }))
    expect(screen.getByText(/não modificarão sua ficha original/)).toBeInTheDocument()
    expect(mock.save).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByText("Confirmar vínculo"))
    expect(mock.save).toHaveBeenCalledWith({ body: { sourceSheetId: "original", operation: uuidV4 } })
})
it("preenche o assistente real e cancela antes da persistência", () => {
    const close = vi.fn()
    renderWithQueryClient(<AssistedSheetCreationModal open onOpenChange={close} save={mock.save} />)
    const input = screen.getByPlaceholderText("NOME DO PERSONAGEM")
    fireEvent.change(input, { target: { value: "Fera" } })
    fireEvent.blur(input)
    fireEvent.click(screen.getByText("Cancelar"))
    expect(close).toHaveBeenCalledWith(false)
    expect(mock.save).not.toHaveBeenCalled()
})
it("mostra duplicatas, edita apenas a segunda vida e fecha o editor ao perder a delegação", async () => {
    mock.rows = [npc, { ...npc, id: "b", instanceNumber: 2 }]
    const props = { ...campaign, me: player }
    const view = renderWithQueryClient(<CampaignNpcs campaign={props} />)
    const field = screen.getAllByLabelText("Ajustar vida de Goblin")[1]
    fireEvent.change(field, { target: { value: "-2" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(mock.submit).toHaveBeenCalledWith(expect.objectContaining({ suffix: "/b/hp", body: { delta: -2 } }))
    fireEvent.click(screen.getAllByText("Goblin")[0])
    fireEvent.click(screen.getAllByText("Editar NPC")[0])
    expect(screen.getByText("Editor de criatura")).toBeInTheDocument()
    mock.rows = [{ ...npc, access: { read: true, move: true, edit: false } }]
    view.rerender(<CampaignNpcs campaign={props} />)
    expect(screen.queryByText("Editor de criatura")).toBeNull()
    expect(screen.queryByText("Gerenciar controle")).toBeNull()
    await waitFor(() => expect(screen.getByText("Pode mover o token")).toBeInTheDocument())
    expect(screen.getByText("Bloco da criatura")).toBeInTheDocument()
    mock.rows = []
    view.rerender(<CampaignNpcs campaign={props} />)
    await waitFor(() => expect(screen.queryByText("Bloco da criatura")).toBeNull())
})
it.each(["manual", "cancelar", "rolagem"])("em HTTP só vincula ao concluir a escolha de PV: %s", async (choice) => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) })
    mock.save.mockResolvedValueOnce({ roll: { total: 9, rollId: "animacao" }, rollId: "oficial" }).mockResolvedValue(npc)
    renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    fireEvent.pointerDown(screen.getByText("Adicionar NPC"), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByText("Criar NPC"))
    fireEvent.click(await screen.findByText("Editor de criatura"))
    expect(await screen.findByText("Definir PV inicial")).toBeInTheDocument()
    expect(mock.save).not.toHaveBeenCalled()
    await act(async () => {
        fireEvent.click(await screen.findByText("Rolar PV"))
    })
    const preview = mock.save.mock.calls[0][0].body
    expect(preview).toMatchObject({ preview: true, operation: uuidV4, sourceKind: "custom" })
    if (choice === "manual") {
        const field = screen.getByPlaceholderText("PV")
        fireEvent.change(field, { target: { value: "17" } })
        fireEvent.blur(field)
        fireEvent.click(screen.getByText("Definir"))
    } else if (choice === "cancelar") fireEvent.keyDown(document, { key: "Escape" })
    await act(async () => finish())
    expect(mock.save).toHaveBeenCalledTimes(choice === "cancelar" ? 1 : 2)
    if (choice !== "cancelar") expect(mock.save.mock.calls[1][0].body.operation).toBe(preview.operation)
    if (choice === "manual") expect(mock.save.mock.calls[1][0].body).toMatchObject({ method: "manual", value: 17 })
    if (choice === "rolagem") expect(mock.save.mock.calls[1][0].body).toMatchObject({ method: "roll", rollId: "oficial" })
})
it.each([true, false])("só confirma a segunda rolagem sobreposta (primeira termina antes: %s)", async (firstEndsFirst) => {
    mock.save
        .mockResolvedValueOnce({ roll: { total: firstEndsFirst ? 4 : 11, rollId: "a" }, rollId: "previa-a" })
        .mockResolvedValueOnce({ roll: { total: 11, rollId: "b" }, rollId: "previa-b" })
        .mockResolvedValue(npc)
    renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    fireEvent.pointerDown(screen.getByText("Adicionar NPC"), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByText("Criar NPC"))
    fireEvent.click(await screen.findByText("Editor de criatura"))
    const button = await screen.findByText("Rolar PV")
    await act(async () => { fireEvent.click(button) })
    const first = finish
    await act(async () => { fireEvent.click(button) })
    const second = finish
    if (firstEndsFirst) {
        await act(async () => first())
        expect(mock.save).toHaveBeenCalledTimes(2)
    }
    await act(async () => second())
    if (!firstEndsFirst) await act(async () => first())
    expect(mock.save).toHaveBeenCalledTimes(3)
    expect(mock.save.mock.calls[2][0].body).toMatchObject({ method: "roll", rollId: "previa-b", value: 11 })
})
it("mantém a linha expandida e o rascunho de PV máximos quando a atualização falha com NPCs em cache", async () => {
    mock.rows = [{ ...npc, hpMax: 7 }]
    const view = renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    fireEvent.click(screen.getByText("Goblin"))
    const plus = within(screen.getByRole("group", { name: "PV máximos" })).getAllByRole("button")[1]
    fireEvent.click(plus)
    fireEvent.click(plus)
    const draft = screen.getByRole("group", { name: "PV máximos" }).textContent
    mock.error = true
    view.rerender(<CampaignNpcs campaign={{ ...campaign }} />)
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("Falha ao consultar NPCs")
    expect(screen.getByRole("group", { name: "PV máximos" }).textContent).toBe(draft)
    fireEvent.click(within(alert).getByRole("button", { name: /Tentar novamente/ }))
    expect(mock.refetch).toHaveBeenCalled()
    mock.error = false
    view.rerender(<CampaignNpcs campaign={campaign} />)
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull())
    expect(screen.getByRole("group", { name: "PV máximos" }).textContent).toBe(draft)
})
it("acumula dois cliques antes de salvar os PV máximos e confirma remoção da campanha", async () => {
    mock.rows = [{ ...npc, hpMax: 7 }]
    mock.save.mockResolvedValue(npc)
    renderWithQueryClient(<CampaignNpcs campaign={campaign} />)
    fireEvent.click(screen.getByText("Goblin"))
    const group = within(screen.getByRole("group", { name: "PV máximos" }))
    const plus = group.getAllByRole("button")[1]
    fireEvent.click(plus)
    fireEvent.click(plus)
    expect(mock.submit).not.toHaveBeenCalled()
    fireEvent.click(group.getByText("Salvar máximo"))
    expect(mock.save).toHaveBeenCalledWith({ method: "PATCH", suffix: "/n/hp", body: { hpMax: 9 } })
    fireEvent.click(screen.getByLabelText("Remover Goblin"))
    expect(await screen.findByText("Apenas esta instância será desvinculada da campanha.")).toBeInTheDocument()
    expect(screen.queryByText(/Owlbear/)).toBeNull()
})
it("desmarcar leitura revoga edição e mantém movimento", () => {
    mock.save.mockResolvedValue({})
    renderWithQueryClient(<NpcControlDialog campaign={campaign} npc={npc} pending={false} save={mock.save} close={vi.fn()} />)
    fireEvent.click(screen.getByLabelText("Permitir editar a ficha"))
    fireEvent.click(screen.getByLabelText("Permitir visualizar a ficha"))
    expect(screen.getByLabelText("Permitir editar a ficha")).toBeDisabled()
    fireEvent.click(screen.getByText("Salvar controle"))
    expect(mock.save).toHaveBeenCalledWith({ memberId: "p", permissions: { read: false, edit: false, move: true } })
})
it("serializa edições do mestre, mantém a revisão e recusa novos envios depois de conflito", async () => {
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ data: { name: "A" } }, { headers: { "X-Revision": "2" } }))
        .mockResolvedValueOnce(Response.json({ error: "Reabra a ficha" }, { status: 409 }))
    vi.stubGlobal("fetch", fetch)
    const report = vi.fn(),
        client = campaignSheetClient(campaign, "x", 1, report, vi.fn()),
        patch = () => client.config.transport!("url", { method: "PATCH" })
    const results = await Promise.allSettled([patch(), patch(), patch()])
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "rejected"])
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1][1].headers.get("If-Match")).toBe("2")
    expect(report).toHaveBeenCalledWith("Reabra a ficha")
})
it.each([2, 3])("aguarda o PATCH em voo quando a lista retoma antes dele na revisão %i", async (cardRevision) => {
    const first = Promise.withResolvers<Response>()
    const fetch = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(
        Response.json({ data: { hpCurrent: 9 } }, { headers: { "X-Revision": "3" } }),
    )
    vi.stubGlobal("fetch", fetch)
    const report = vi.fn()
    const client = campaignSheetClient(campaign, "x", 1, report, vi.fn())
    const patch = (hpCurrent: number) => client.config.transport!("url", { method: "PATCH", body: JSON.stringify({ hpCurrent }) })
    const pending = patch(8)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    const results = Promise.allSettled([pending, patch(9)])
    client.pause(true)
    client.pause(false, cardRevision)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(report).not.toHaveBeenCalled()
    first.resolve(Response.json({ data: { hpCurrent: 8 } }, { headers: { "X-Revision": "2" } }))
    const [saved, next] = await results
    expect(saved.status).toBe("fulfilled")
    if (cardRevision === 2) {
        expect(next.status).toBe("fulfilled")
        expect(fetch).toHaveBeenCalledTimes(2)
        expect(fetch.mock.calls[1][1].headers.get("If-Match")).toBe("2")
        expect(fetch.mock.calls[1][1].body).toBe('{"hpCurrent":9}')
        expect(report).not.toHaveBeenCalled()
    } else {
        expect(next.status).toBe("rejected")
        expect(fetch).toHaveBeenCalledTimes(1)
        expect(report).toHaveBeenCalledWith(expect.stringContaining("Outra pessoa"))
    }
})
it("descarta uma resposta atrasada depois de fechar a ficha", async () => {
    const response = Promise.withResolvers<Response>()
    const fetch = vi.fn(() => response.promise)
    vi.stubGlobal("fetch", fetch)
    const client = campaignSheetClient(campaign, "x", 1, vi.fn(), vi.fn())
    const request = client.config.transport!("url")
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    client.stop()
    response.resolve(Response.json({ data: {} }))
    await expect(request).rejects.toThrow("interrompida")
})
