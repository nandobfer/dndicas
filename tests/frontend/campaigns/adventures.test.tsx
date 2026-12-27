/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { CopyContentDto, CopyDto, CopyFilesDto, CopyItemDto, CopyPreviewDto, CopySourceDto, CopyTextDto, PartyDto } from "@/features/campaigns/adventures/types"
import type { CopyRequest } from "@/features/campaigns/adventures/schema"
import { CopiesPanel } from "@/features/campaigns/components/adventures/CopyProgress"
import { CopyWizard } from "@/features/campaigns/components/adventures/CopyWizard"
import { ReplayButton } from "@/features/campaigns/components/adventures/ReplayButton"
import { PartyDialog } from "@/features/campaigns/components/adventures/PartyPanel"
import { ReuseBlock } from "@/features/campaigns/components/adventures/ReuseBlock"
import { CampaignsPage } from "@/features/campaigns/components/CampaignsPage"
import { EMPTY_DEFAULTS } from "@/features/campaigns/format/schema"
import { noChoice, type FormatChoice } from "@/features/campaigns/format/view"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"
import { renderWithQueryClient } from "../test-utils"

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u1" }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, getPusherClient: () => null, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api }))

const ok = (data: unknown) => ({ data: { success: true, data } })
const item = (id: string, type: CopyItemDto["type"], title: string, over: Partial<CopyItemDto> = {}): CopyItemDto => ({ id, type, title, kind: null, parentId: null, order: 0, levels: null, bytes: 0, change: "none", born: false, players: false, ...over })
const items = [
    item("cap", "node", "A ponte", { kind: "chapter", levels: { from: 3, to: 4 } }),
    item("noite", "node", "Noite 1", { kind: "session", parentId: "cap" }),
    item("varn", "entry", "Duque Varn", { kind: "npc" }),
    item("cobra", "entry", "Culto da Cobra", { kind: "faction", born: true }),
]
const content: CopyContentDto = { source: { id: "adv", name: "Ponte partida", kind: "adventure", status: "active", format: "campaign" }, version: "prepared", originalMissing: null, items, level: 3, minutes: 240, format: "campaign", defaults: { sessions: null, minutes: null, players: null, level: null, experience: null }, expected: null, compare: null, origin: null }
const preview: CopyPreviewDto = {
    counts: { chapters: 1, sessions: 1, entries: 1 },
    bytes: 2048,
    free: 5 * 1024 ** 3,
    needed: [],
    recommended: [],
    asText: [],
    reused: [],
    filled: [],
    dropped: [],
    unplaced: [],
    sameNames: [],
    changed: [],
    players: [],
    lost: 0,
    levels: [{ id: "cap", title: "A ponte", from: { from: 3, to: 4 }, to: { from: 3, to: 4 } }],
    issue: null,
    texts: [],
    moreTexts: 0,
}
const copy = (over: Partial<CopyDto> = {}): CopyDto => ({ id: "k1", state: "running", stage: "files", progress: { done: 2, total: 5 }, failure: null, source: { id: "adv", name: "Ponte partida" }, target: { kind: "campaign", id: "nova", name: "Mesa de sexta", format: "campaign" }, counts: { chapters: 1 }, lost: 0, missing: [], without: [], unplaced: 0, replay: false, updatedAt: "2026-12-24T00:00:00.000Z", ...over })
const party: PartyDto = {
    planned: null,
    expected: { size: 4, level: 3, difficulty: "moderate" },
    heroes: [],
    total: 1,
    items: [{ sessionId: "noite", blockId: "luta", title: "Emboscada", session: "Noite 1", revision: 7, target: "moderate", goal: "moderate", enemies: 6, xp: 1200, rating: "high", gap: null, suggestion: { kind: "out", keys: ["g1"], names: [{ name: "Goblin", count: 1 }], xp: 800, rating: "moderate" } }],
}
const noFiles: CopyFilesDto = { missing: [], unknown: false }
const state = { content, preview, files: noFiles, texts: [] as CopyTextDto[], copies: [] as CopyDto[], party, campaigns: [] as Campaign[], sources: null as CopySourceDto[] | null, contents: {} as Record<string, CopyContentDto> }
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const next = async (step: string) => {
    await waitFor(() => expect(button("Continuar")).toBeEnabled())
    fireEvent.click(button("Continuar"))
    await screen.findByRole("heading", { name: step })
}
const posts = (path: string) => api.post.mock.calls.filter(([url]) => url === `/campaigns/adventures/${path}`)
const sent = (path = "copies") => posts(path).at(-1)![1] as CopyRequest

beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    Object.assign(state, { content, preview, files: noFiles, texts: [], copies: [], party, campaigns: [], sources: null, contents: {} })
    api.get.mockImplementation(async (path: string) => {
        if (path.endsWith("/copies")) return ok(state.copies)
        if (path.endsWith("/texts")) return ok({ texts: state.texts, moreTexts: 0 })
        if (path.endsWith("/sources")) return ok(state.sources ?? [state.content.source, { id: "aqui", name: "Ravenloft", kind: "campaign", status: "active", format: "campaign" }])
        if (path.includes("/sources/")) return ok(state.contents[path.split("/").at(-1)!] ?? state.content)
        if (path.includes("/party/")) return ok(state.party)
        return ok(state.campaigns)
    })
    api.post.mockImplementation(async (path: string) => {
        if (path.endsWith("/preview")) return ok(state.preview)
        if (path.endsWith("/files")) return ok(state.files)
        if (path.endsWith("/cancel")) return ok(copy({ state: "canceled" }))
        if (path.includes("/encounters/")) return ok({ revision: 8 })
        return ok(copy())
    })
    api.put.mockImplementation(async () => ok(state.party))
})

describe("janela de cópia", () => {
    it("salva a preparação inteira, com o que nasceu no jogo só se o mestre marcar", async () => {
        const close = vi.fn()
        renderWithQueryClient(<CopyWizard kind="adventure" source={{ id: "camp", name: "Ravenloft" }} close={close} />)
        await next("Conteúdo")
        const born = screen.getByRole("checkbox", { name: /Culto da Cobra/ })
        expect(born).not.toBeChecked()
        fireEvent.click(born)
        await next("Dependências")
        expect(await screen.findByText(/Nada falta/)).toBeTruthy()
        await next("Confirmação")
        expect(screen.getByLabelText(/Nome da aventura/)).toHaveValue("Ravenloft")
        expect(screen.getByText(/^5 GB para materiais$/)).toBeTruthy()
        expect(posts("copies")).toHaveLength(0)
        fireEvent.click(button("Salvar aventura"))
        await waitFor(() => expect(close).toHaveBeenCalled())
        expect(sent()).toMatchObject({ sourceId: "camp", version: "prepared", target: { kind: "adventure", name: "Ravenloft" }, selection: { all: true, entries: ["cobra"], nodes: [] } })
        expect(posts("copies")[0]![2].headers["X-Operation"]).toBeTruthy()
    })

    it("cria a campanha com o grupo previsto e mostra como os níveis ficam", async () => {
        renderWithQueryClient(<CopyWizard kind="campaign" source={{ id: "adv", name: "Ponte partida" }} close={vi.fn()} />)
        await next("Conteúdo")
        await next("Dependências")
        await next("Confirmação")
        expect(button("Criar campanha")).toBeDisabled()
        // O nível da origem é só uma sugestão.
        const level = screen.getByLabelText("Nível dos personagens")
        expect(level).toHaveValue("")
        expect(screen.queryByRole("radiogroup", { name: "Dificuldade desejada" })).toBeNull()
        fireEvent.click(button("Usar nível 3"))
        expect(level).toHaveValue("3")
        expect(screen.queryByText("Níveis dos capítulos")).toBeNull()
        fireEvent.change(level, { target: { value: "25" } })
        expect(screen.queryByText("Níveis dos capítulos")).toBeNull()
        fireEvent.change(level, { target: { value: "5" } })
        expect(screen.getByText("níveis 5 a 6")).toBeTruthy()
        fireEvent.change(screen.getByLabelText("Quantos jogadores"), { target: { value: "4" } })
        fireEvent.click(within(screen.getByRole("radiogroup", { name: "Dificuldade desejada" })).getByRole("radio", { name: "Moderada" }))
        const previews = posts("preview").length
        fireEvent.change(screen.getByLabelText(/Nome da campanha/), { target: { value: "Mesa de sexta" } })
        fireEvent.click(button("Criar campanha"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent().target).toEqual({
            kind: "campaign",
            name: "Mesa de sexta",
            party: { size: 4, level: 5, difficulty: "moderate" },
            format: "campaign",
            // A duração veio da origem.
            defaults: { sessions: null, minutes: 240, players: 4, level: 5, experience: null },
        })
        // Nome e grupo não refazem a conferência.
        expect(posts("preview")).toHaveLength(previews)
    })

    it("deixa em branco o grupo que o mestre ainda não conhece", async () => {
        renderWithQueryClient(<CopyWizard kind="campaign" source={{ id: "adv", name: "Ponte partida" }} close={vi.fn()} />)
        await next("Conteúdo")
        await next("Dependências")
        await next("Confirmação")
        fireEvent.change(screen.getByLabelText(/Nome da campanha/), { target: { value: "Mesa aberta" } })
        fireEvent.click(button("Criar campanha"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent().target).toMatchObject({ party: null, defaults: { players: null, level: null, minutes: 240 } })
    })

    it("traz um capítulo para a campanha aberta, sem oferecê-la como origem", async () => {
        renderWithQueryClient(<CopyWizard kind="existing" target={{ id: "aqui", name: "Ravenloft" }} close={vi.fn()} />)
        const source = await screen.findByRole("combobox", { name: "Aventura ou campanha de origem" })
        fireEvent.click(source)
        expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Ponte partida · Aventura"])
        fireEvent.click(screen.getByRole("option"))
        await next("Conteúdo")
        expect(button("Continuar")).toBeDisabled()
        fireEvent.click(screen.getByRole("checkbox", { name: /A ponte/ }))
        await next("Dependências")
        await next("Confirmação")
        fireEvent.click(button("Trazer para cá"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent()).toMatchObject({ target: { kind: "existing", campaignId: "aqui" }, selection: { all: false, nodes: ["cap"], entries: [] } })
    })

    it("mostra o que vai junto, o recomendado e o que vira texto, e refaz a conta a cada decisão", async () => {
        const ref = { id: "varn", type: "entry" as const, title: "Duque Varn", kind: "npc" }
        state.preview = { ...preview, needed: [ref], recommended: [{ ...ref, id: "cobra", title: "Culto da Cobra" }], asText: [{ ...ref, id: "x", title: "Torre velha" }], sameNames: [{ ...ref, id: "y", title: "Mira" }], changed: [{ ...ref, id: "z", title: "Ponte", lost: false, usesCurrent: false }], lost: 2, dropped: [{ ...ref, id: "m", title: "Salão", type: "scene", kind: null }], unplaced: [{ ...ref, id: "n", title: "Emboscada", type: "encounter", kind: null }], filled: [{ ...ref, id: "o", title: "Noite 1", type: "node", kind: "session" }] }
        renderWithQueryClient(<CopyWizard kind="adventure" source={{ id: "camp", name: "Ravenloft" }} close={vi.fn()} />)
        await next("Conteúdo")
        await next("Dependências")
        for (const title of ["Vai junto", "Recomendado", "Mudou com o jogo", "Ficará como texto", "Não vai sem o mapa", "Fica por preparar", "Vai ser completado", "Nome igual ao de outro registro"]) expect(await screen.findByRole("region", { name: new RegExp(title) })).toBeTruthy()
        expect(screen.getByText(/2 tokens ficaram de fora/)).toBeTruthy()
        const needed = screen.getByRole("checkbox", { name: /Duque Varn/ })
        expect(needed).toBeChecked()
        fireEvent.click(needed)
        await waitFor(() => expect(sent("preview").selection.without).toEqual(["varn"]))
        // Continua à vista, para voltar atrás.
        expect(screen.getByRole("checkbox", { name: /Duque Varn/ })).not.toBeChecked()
        fireEvent.click(screen.getByRole("checkbox", { name: /Culto da Cobra/ }))
        fireEvent.click(screen.getByRole("checkbox", { name: /Ponte/ }))
        await waitFor(() => expect(sent("preview")).toMatchObject({ current: ["z"], selection: { entries: ["cobra"] } }))
    })

    it("o que impede a cópia aparece antes de começar", async () => {
        state.preview = { ...preview, issue: "Não há espaço suficiente na campanha de destino." }
        renderWithQueryClient(<CopyWizard kind="adventure" source={{ id: "camp", name: "Ravenloft" }} close={vi.fn()} />)
        await next("Conteúdo")
        await next("Dependências")
        expect(await screen.findByRole("alert")).toHaveTextContent("Não há espaço suficiente")
        expect(button("Continuar")).toBeDisabled()
    })

    it("sem versão original, explica por quê", async () => {
        state.content = { ...content, originalMissing: "O plano desta campanha ainda não foi confirmado." }
        renderWithQueryClient(<CopyWizard kind="adventure" source={{ id: "camp", name: "Ravenloft" }} close={vi.fn()} />)
        expect(await screen.findByText(/ainda não foi confirmado/)).toBeTruthy()
        expect(screen.getByRole("radio", { name: "Versão original" })).toBeDisabled()
    })

    it("uma falha ao começar mantém a janela, e repetir usa o mesmo pedido", async () => {
        const close = vi.fn()
        renderWithQueryClient(<CopyWizard kind="adventure" source={{ id: "camp", name: "Ravenloft" }} close={close} />)
        await next("Conteúdo")
        await next("Dependências")
        await next("Confirmação")
        api.post.mockRejectedValueOnce(new Error("rede"))
        fireEvent.click(button("Salvar aventura"))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        expect(close).not.toHaveBeenCalled()
        await waitFor(() => expect(button("Salvar aventura")).toBeEnabled())
        fireEvent.click(button("Salvar aventura"))
        await waitFor(() => expect(close).toHaveBeenCalled())
        const [first, second] = posts("copies")
        expect(second![2].headers["X-Operation"]).toBe(first![2].headers["X-Operation"])
    })
})

const text = (over: Partial<CopyTextDto> = {}): CopyTextDto => ({ key: "entry:varn:body", print: "p1", area: "entry", title: "Duque Varn", field: "Texto", reason: "name", name: "Lia", excerpt: "Lia o poupou.", before: null, ...over })

describe("jogar novamente com outro grupo", () => {
    const shot: CopyContentDto = { ...content, source: { id: "camp", name: "Ravenloft", kind: "campaign", status: "active", format: "one_shot" }, format: "one_shot", defaults: { sessions: 1, minutes: null, players: 4, level: 2, experience: "beginner" }, expected: { size: 5, level: 3, difficulty: "high" } }
    const start = async (format: Campaign["format"] = "one_shot") => {
        const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
        renderWithQueryClient(
            <QueryClientProvider client={client}>
                <ReplayButton source={{ id: "camp", name: "Ravenloft", format }} />
            </QueryClientProvider>,
        )
        fireEvent.click(button("Jogar novamente com outro grupo"))
        await screen.findByRole("dialog")
        return client
    }
    beforeEach(() => {
        state.content = shot
    })

    it("em três passos, com o nome, o formato e o previsto da origem já preenchidos", async () => {
        await start()
        expect(within(screen.getByRole("list", { name: "Passos" })).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["1.Versão", "2.O que vai junto", "3.Nova one-shot"])
        await next("O que vai junto")
        await waitFor(() => expect(screen.getByRole("heading", { name: "O que vai junto" })).toHaveFocus())
        await next("Nova one-shot")
        await waitFor(() => expect(screen.getByRole("heading", { name: "Nova one-shot" })).toHaveFocus())
        expect(screen.getByLabelText(/Nome da one-shot/)).toHaveValue("Ravenloft")
        expect(screen.getByLabelText("Quantos jogadores")).toHaveValue("5")
        expect(screen.getByText(/veio de “Ravenloft”/)).toBeTruthy()
        fireEvent.click(button("Criar one-shot"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent()).toMatchObject({
            sourceId: "camp",
            version: "prepared",
            replay: true,
            selection: { all: true },
            target: { kind: "campaign", name: "Ravenloft", format: "one_shot", defaults: { sessions: 1, minutes: 240, players: 5, level: 3, experience: "beginner" }, party: { size: 5, level: 3, difficulty: "high" } },
        })
        expect(sent()).not.toHaveProperty("accepted")
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    })

    it("mudar um campo mantém os outros que vieram da origem", async () => {
        await start()
        await next("O que vai junto")
        await next("Nova one-shot")
        fireEvent.change(screen.getByLabelText("Quantos jogadores"), { target: { value: "3" } })
        fireEvent.click(button("Criar one-shot"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent().target).toMatchObject({ format: "one_shot", defaults: { sessions: 1, minutes: 240, players: 3, level: 3, experience: "beginner" } })
    })

    it("uma aventura antiga, que não diz o formato, pede a escolha antes de criar", async () => {
        // Uma sessão só no previsto não quer dizer one-shot: nada é presumido.
        state.content = { ...shot, source: { ...shot.source, format: null }, format: null }
        renderWithQueryClient(<ReplayButton source={{ id: "camp", name: "Ravenloft", kind: "adventure" }} />)
        expect(screen.queryByText("Cria uma one-shot nova")).toBeNull()
        fireEvent.click(button("Jogar novamente com outro grupo"))
        await next("O que vai junto")
        await next("Nova campanha")
        expect(button("Criar campanha")).toBeDisabled()
        fireEvent.click(screen.getByRole("radio", { name: /One-shot/ }))
        expect(button("Criar one-shot")).toBeEnabled()
        fireEvent.click(button("Criar one-shot"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent().target).toMatchObject({ format: "one_shot" })
    })

    it("mostra o que mudou entre as versões, e da aventura dá para partir da campanha", async () => {
        state.content = { ...shot, compare: { added: ["Capela"], removed: [], changed: ["Salão"], entries: [] }, origin: { id: "primeira", name: "Mesa de terça", version: "prepared" } }
        await start()
        expect(await screen.findByRole("region", { name: /Entraram depois/ })).toHaveTextContent("Capela")
        expect(screen.getByRole("region", { name: /Mudaram no plano/ })).toHaveTextContent("Salão")
        fireEvent.click(button("Partir da campanha"))
        await waitFor(() => expect(api.get.mock.calls.some(([path]) => String(path).includes("/sources/primeira"))).toBe(true))
        fireEvent.click(await screen.findByRole("button", { name: "Voltar para “Ravenloft”" }))
        expect(screen.queryByRole("button", { name: "Voltar para “Ravenloft”" })).toBeNull()
    })

    it("só continua depois de conferir os textos, e envia a decisão de cada um", async () => {
        state.preview = { ...preview, texts: [text(), text({ key: "plan:cap:summary", print: "p2", area: "plan", title: "A ponte", field: "Resumo", reason: "play", name: null, excerpt: "A ponte caiu.", before: "A ponte está inteira." })] }
        await start()
        await waitFor(() => expect(button("Continuar")).toBeEnabled())
        fireEvent.click(button("Continuar"))
        const review = await screen.findByRole("region", { name: /Textos para revisar/ })
        expect(button("Continuar")).toBeDisabled()
        expect(within(review).getByText("Cita Lia")).toBeTruthy()
        // Só o que tem um texto de antes do jogo oferece voltar a ele.
        const [first, second] = within(review).getAllByRole("radiogroup")
        expect(within(first!).getAllByRole("radio")).toHaveLength(2)
        expect(within(second!).getAllByRole("radio")).toHaveLength(3)
        fireEvent.click(within(first!).getByRole("radio", { name: "Deixar de fora" }))
        fireEvent.click(within(second!).getByRole("radio", { name: /antes do jogo/i }))
        fireEvent.click(within(review).getByRole("checkbox", { name: /Conferi os textos/ }))
        await next("Nova one-shot")
        fireEvent.click(button("Criar one-shot"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent().review).toEqual([
            { key: "entry:varn:body", print: "p1", use: "omit" },
            { key: "plan:cap:summary", print: "p2", use: "before" },
        ])
    })

    it("arquivo que não existe mais pede o aceite; armazenamento fora do ar só avisa", async () => {
        state.files = { missing: [{ id: "f1", kind: "map", title: "Cripta" }], unknown: false }
        await start()
        await waitFor(() => expect(button("Continuar")).toBeEnabled())
        fireEvent.click(button("Continuar"))
        expect(await screen.findByText(/“Cripta”/)).toBeTruthy()
        expect(button("Continuar")).toBeDisabled()
        fireEvent.click(screen.getByRole("checkbox", { name: "Continuar sem estes arquivos" }))
        await next("Nova one-shot")
        fireEvent.click(button("Criar one-shot"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent()).toMatchObject({ accepted: ["f1"] })
    })

    it("enquanto os arquivos são conferidos, não dá para continuar", async () => {
        let release: (files: CopyFilesDto) => void = () => {}
        const answer = new Promise<CopyFilesDto>((resolve) => (release = resolve))
        const post = api.post.getMockImplementation()!
        api.post.mockImplementation(async (path: string) => (path.endsWith("/files") ? ok(await answer) : post(path)))
        await start()
        await waitFor(() => expect(button("Continuar")).toBeEnabled())
        fireEvent.click(button("Continuar"))
        await screen.findByRole("heading", { name: "O que vai junto" })
        await waitFor(() => expect(posts("files")).toHaveLength(1))
        // A prévia já chegou; só falta a resposta sobre os arquivos.
        await screen.findByRole("button", { name: "Escolher item por item" })
        await waitFor(() => expect(posts("preview").length).toBeGreaterThan(0))
        expect(button("Continuar")).toBeDisabled()
        release({ missing: [{ id: "f1", kind: "map", title: "Cripta" }], unknown: false })
        fireEvent.click(await screen.findByRole("checkbox", { name: "Continuar sem estes arquivos" }))
        await waitFor(() => expect(button("Continuar")).toBeEnabled())
    })

    it("um arquivo que some já no último passo pede o aceite ali, antes de criar", async () => {
        const client = await start()
        await next("O que vai junto")
        await next("Nova one-shot")
        expect(button("Criar one-shot")).toBeEnabled()
        state.files = { missing: [{ id: "f2", kind: "cover", title: "" }], unknown: false }
        void client.invalidateQueries({ queryKey: ["campaigns", "u1", "adventures", "files"] })
        const accept = await screen.findByRole("checkbox", { name: "Continuar sem estes arquivos" })
        expect(button("Criar one-shot")).toBeDisabled()
        fireEvent.click(accept)
        fireEvent.click(button("Criar one-shot"))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        expect(sent()).toMatchObject({ accepted: ["f2"] })
    })

    it("sem resposta do armazenamento, avisa, repete e não prende o mestre", async () => {
        state.files = { missing: [], unknown: true }
        await start()
        await next("O que vai junto")
        expect(await screen.findByText(/O armazenamento não respondeu/)).toBeTruthy()
        expect(button("Continuar")).toBeEnabled()
        state.files = noFiles
        fireEvent.click(button("Conferir de novo"))
        await waitFor(() => expect(screen.queryByText(/O armazenamento não respondeu/)).toBeNull())
    })

    it("escolher item por item começa com tudo marcado, menos o que nasceu no jogo", async () => {
        await start()
        await next("O que vai junto")
        fireEvent.click(button("Escolher item por item"))
        await screen.findByRole("checkbox", { name: "A ponte" })
        for (const group of screen.getAllByRole("button", { expanded: false }).filter((row) => within(row).queryByRole("checkbox"))) fireEvent.click(group)
        expect(await screen.findByRole("checkbox", { name: /Duque Varn/ })).toBeChecked()
        expect(screen.getByRole("checkbox", { name: /Culto da Cobra/ })).not.toBeChecked()
        fireEvent.click(screen.getByRole("checkbox", { name: /Duque Varn/ }))
        await waitFor(() => expect(sent("preview").selection).toMatchObject({ all: false, entries: [] }))
    })

    it("uma falha ao criar mantém o que foi digitado", async () => {
        await start()
        await next("O que vai junto")
        await next("Nova one-shot")
        fireEvent.change(screen.getByLabelText(/Nome da one-shot/), { target: { value: "Mesa de sexta" } })
        api.post.mockRejectedValueOnce(new Error("rede"))
        fireEvent.click(button("Criar one-shot"))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        expect(screen.getByLabelText(/Nome da one-shot/)).toHaveValue("Mesa de sexta")
        await waitFor(() => expect(button("Criar one-shot")).toBeEnabled())
    })
})

describe("nova mesa a partir de uma aventura (DND-182)", () => {
    const natal: CopyContentDto = { ...content, source: { id: "natal", name: "Natal", kind: "adventure", status: "active", format: "one_shot" }, minutes: 300, format: "one_shot", defaults: { sessions: 1, minutes: 300, players: 3, level: 4, experience: null } }
    const longa: CopyContentDto = { ...content, source: { ...content.source, id: "longa", name: "Longa" }, minutes: 180, defaults: { sessions: 12, minutes: 180, players: 5, level: 1, experience: null } }
    const antiga: CopyContentDto = { ...content, source: { ...content.source, id: "antiga", name: "Antiga", format: null }, format: null, minutes: null, defaults: { ...EMPTY_DEFAULTS, sessions: 1 } }
    beforeEach(() => {
        state.contents = { natal, longa, antiga }
        state.sources = [natal.source, longa.source, antiga.source]
    })
    const open = (start: FormatChoice = noChoice()) => renderWithQueryClient(<CopyWizard kind="campaign" start={start} blank={vi.fn()} close={vi.fn()} />)
    const choose = async (name: string) => {
        fireEvent.click(await screen.findByRole("combobox", { name: "Aventura ou campanha de origem" }))
        fireEvent.click(await screen.findByRole("option", { name: new RegExp(`^${name}`) }))
        await waitFor(() => expect(button("Continuar")).toBeEnabled())
    }
    const format = () => within(screen.getByRole("radiogroup", { name: "Formato" }))
    const finish = async () => {
        await next("Conteúdo")
        await next("Dependências")
        await next("Confirmação")
    }
    const create = async (kind: "campanha" | "one-shot") => {
        fireEvent.change(screen.getByLabelText(new RegExp(`Nome da ${kind}`)), { target: { value: "Mesa de sexta" } })
        fireEvent.click(button(`Criar ${kind}`))
        await waitFor(() => expect(posts("copies")).toHaveLength(1))
        return sent().target
    }

    it("herda o formato e o previsto da one-shot, sem o padrão do formulário por cima", async () => {
        open()
        fireEvent.click(await screen.findByRole("combobox", { name: "Aventura ou campanha de origem" }))
        expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["Natal · Aventura one-shot", "Longa · Aventura", "Antiga · Aventura"])
        fireEvent.click(screen.getAllByRole("option")[0]!)
        expect(await screen.findByText(/Veio de “Natal”/)).toBeTruthy()
        expect(format().getByRole("radio", { checked: true })).toHaveTextContent("One-shot")
        expect(screen.getByRole("heading", { name: "Nova one-shot a partir de uma aventura" })).toBeTruthy()
        await finish()
        expect(await create("one-shot")).toMatchObject({ format: "one_shot", defaults: natal.defaults })
    })

    it("o que o mestre mudou vence a origem, e só isso", async () => {
        open()
        await choose("Natal")
        fireEvent.click(format().getByRole("radio", { name: "Campanha" }))
        expect(screen.getByText(/foi guardada como One-shot. Vale o formato que você escolheu/)).toBeTruthy()
        await finish()
        fireEvent.change(screen.getByLabelText("Quantos jogadores"), { target: { value: "6" } })
        expect(screen.getByText(/O que você não mudou veio de “Natal”/)).toBeTruthy()
        expect(await create("campanha")).toMatchObject({ format: "campaign", defaults: { ...natal.defaults, players: 6 } })
    })

    it("o que já tinha sido escolhido em Começar do zero continua valendo", async () => {
        const { draft } = noChoice()
        open({ draft: { ...draft, format: "campaign", players: "2" }, touched: ["format", "players"] })
        await choose("Natal")
        await finish()
        expect(await create("campanha")).toMatchObject({ format: "campaign", defaults: { ...natal.defaults, players: 2 } })
    })

    it("“Não sei” escolhido em Começar do zero não é trocado pela duração da origem", async () => {
        renderWithQueryClient(<CampaignsPage />)
        fireEvent.click((await screen.findAllByRole("button", { name: "Nova campanha" }))[0]!)
        const dialog = within(await screen.findByRole("dialog"))
        fireEvent.click(dialog.getByRole("button", { name: /Detalhes do jogo/ }))
        const unknown = within(dialog.getByRole("radiogroup", { name: "Quanto dura uma sessão" })).getByRole("radio", { name: "Não sei" })
        // Já vem marcado: escolher de novo é o que diz que o mestre quer assim.
        expect(unknown).toBeChecked()
        fireEvent.click(unknown)
        fireEvent.click(dialog.getByRole("radio", { name: /Usar uma aventura/ }))
        await choose("Natal")
        await finish()
        expect(within(screen.getByRole("radiogroup", { name: "Quanto dura uma sessão" })).getByRole("radio", { checked: true })).toHaveTextContent("Não sei")
        expect(await create("one-shot")).toMatchObject({ format: "one_shot", defaults: { ...natal.defaults, minutes: null } })
    })

    it("trocar a origem troca o que veio dela", async () => {
        open()
        await choose("Natal")
        await choose("Longa")
        await waitFor(() => expect(format().getByRole("radio", { checked: true })).toHaveTextContent("Campanha"))
        await finish()
        expect(await create("campanha")).toMatchObject({ format: "campaign", defaults: longa.defaults })
    })

    it("a que não diz o formato espera a escolha, mesmo com uma sessão prevista", async () => {
        open()
        await choose("Antiga")
        expect(await screen.findByText(/“Antiga” não diz se era/)).toBeTruthy()
        expect(format().queryByRole("radio", { checked: true })).toBeNull()
        await finish()
        fireEvent.change(screen.getByLabelText(/Nome da campanha/), { target: { value: "Mesa de sexta" } })
        expect(button("Criar campanha")).toBeDisabled()
        fireEvent.click(format().getByRole("radio", { name: "One-shot" }))
        expect(await create("one-shot")).toMatchObject({ format: "one_shot", defaults: { sessions: 1 } })
    })
})

describe("andamento", () => {
    it("diz o formato da mesa que está nascendo", async () => {
        state.copies = [copy({ target: { kind: "campaign", id: "nova", name: "Mesa de sexta", format: "one_shot" } })]
        renderWithQueryClient(<CopiesPanel />)
        expect(await screen.findByText("One-shot “Mesa de sexta”, a partir de “Ponte partida”")).toBeTruthy()
    })

    it("mostra a etapa e só para depois de confirmar", async () => {
        state.copies = [copy()]
        renderWithQueryClient(<CopiesPanel />)
        expect(await screen.findByRole("status")).toHaveTextContent("Copiando os arquivos · 2 de 5")
        fireEvent.click(button("Parar"))
        const dialog = await screen.findByRole("alertdialog")
        expect(posts("copies/k1/cancel")).toHaveLength(0)
        state.copies = []
        fireEvent.click(within(dialog).getByRole("button", { name: "Parar a cópia" }))
        await waitFor(() => expect(posts("copies/k1/cancel")).toHaveLength(1))
        await waitFor(() => expect(screen.queryByTestId("copy-progress")).toBeNull())
    })

    it("uma falha explica o motivo e oferece tentar de novo", async () => {
        state.copies = [copy({ state: "failed", failure: { code: "storage", message: "O armazenamento não respondeu." } })]
        renderWithQueryClient(<CopiesPanel />)
        expect(await screen.findByRole("alert")).toHaveTextContent("O armazenamento não respondeu. Nada apareceu no destino.")
        fireEvent.click(button("Tentar de novo"))
        await waitFor(() => expect(posts("copies/k1/retry")).toHaveLength(1))
    })

    it("parada por arquivos que sumiram, diz quais são e oferece seguir sem eles", async () => {
        state.copies = [copy({ state: "failed", failure: { code: "missing", message: "Alguns arquivos não existem mais." }, missing: [{ id: "f1", kind: "map", title: "Cripta" }] })]
        renderWithQueryClient(<CopiesPanel />)
        expect(await screen.findByText(/“Cripta”/)).toBeTruthy()
        for (const name of ["Descartar", "Tentar de novo"]) expect(button(name)).toBeEnabled()
        fireEvent.click(button("Continuar sem estes"))
        await waitFor(() => expect(posts("copies/k1/retry")[0]![1]).toEqual({ accepted: ["f1"] }))
    })

    it("o texto de uma cópia antiga que não dá para conferir diz isso", async () => {
        state.copies = [copy({ replay: true, state: "failed", failure: { code: "review", message: "Há textos por conferir." } })]
        state.texts = [text({ reason: "unknown", name: null })]
        renderWithQueryClient(<CopiesPanel />)
        const review = await screen.findByRole("region", { name: /Textos para revisar/ })
        expect(within(review).getByText("Não dá para saber se mudou com o primeiro grupo")).toBeTruthy()
        expect(within(review).getByText(/vieram de uma cópia antiga/)).toBeTruthy()
    })

    it("parada por textos sem conferir, mostra quais são e segue com a decisão do mestre", async () => {
        state.copies = [copy({ replay: true, state: "failed", failure: { code: "review", message: "Há textos por conferir." } })]
        state.texts = [text({ print: "p9" })]
        renderWithQueryClient(<CopiesPanel />)
        const review = await screen.findByRole("region", { name: /Textos para revisar/ })
        expect(screen.queryByRole("button", { name: "Tentar de novo" })).toBeNull()
        expect(button(/Continuar a cópia/)).toBeDisabled()
        fireEvent.click(within(review).getByRole("radio", { name: "Deixar de fora" }))
        fireEvent.click(within(review).getByRole("checkbox", { name: /Conferi os textos/ }))
        fireEvent.click(button(/Continuar a cópia/))
        await waitFor(() => expect(posts("copies/k1/retry")[0]![1]).toEqual({ review: [{ key: "entry:varn:body", print: "p9", use: "omit" }] }))
    })

    it("a pronta com perdas diz o que ficou por preparar e por mostrar", async () => {
        state.copies = [copy({ state: "ready", counts: { pregens: 2 }, without: [{ id: "f1", kind: "map", title: "Cripta" }], unplaced: 2 })]
        renderWithQueryClient(<CopiesPanel />)
        expect(await screen.findByRole("region", { name: /Foi sem estes arquivos/ })).toHaveTextContent("Cripta")
        expect(screen.getByText(/2 cenas e encontros ficaram por preparar/)).toBeTruthy()
        expect(screen.getByRole("link", { name: "Escolher quais mostrar" }).getAttribute("href")).toContain("nova")
    })

    it("a pronta leva à preparação e, dispensada, não volta", async () => {
        state.copies = [copy({ state: "ready", lost: 1 })]
        const view = renderWithQueryClient(<CopiesPanel />)
        expect((await screen.findByRole("link", { name: /Abrir a preparação/ })).getAttribute("href")).toContain("nova")
        expect(screen.getByText(/1 token ficou de fora/)).toBeTruthy()
        fireEvent.click(button(/Dispensar o aviso/))
        await waitFor(() => expect(screen.queryByTestId("copy-progress")).toBeNull())
        view.unmount()
        renderWithQueryClient(<CopiesPanel />)
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
        expect(screen.queryByTestId("copy-progress")).toBeNull()
    })

    it("numa campanha, mostra só as cópias dela", async () => {
        state.copies = [copy(), copy({ id: "k2", source: { id: "outra", name: "Outra" }, target: { kind: "existing", id: "aqui", name: "Ravenloft", format: null } })]
        renderWithQueryClient(<CopiesPanel campaignId="aqui" />)
        expect(await screen.findAllByTestId("copy-progress")).toHaveLength(1)
        expect(screen.getByText("De “Outra” para “Ravenloft”")).toBeTruthy()
    })
})

describe("ajustar para este grupo", () => {
    it("só muda o encontro quando o mestre aplica, com a revisão que ele viu", async () => {
        renderWithQueryClient(<PartyDialog campaignId="aqui" editable open={vi.fn()} close={vi.fn()} />)
        expect(await screen.findByText(/6 inimigos/)).toBeTruthy()
        expect(api.post).not.toHaveBeenCalled()
        fireEvent.click(button("Aplicar a sugestão em Emboscada"))
        await waitFor(() => expect(api.post).toHaveBeenCalledExactlyOnceWith("/campaigns/aqui/encounters/noite/luta/edit", { type: "adjust", target: "moderate", keys: ["g1"], out: true }, { headers: { "If-Match": "7" } }))
    })

    it("a dificuldade e as criaturas vão num pedido só, e a recusa não tenta de novo", async () => {
        state.party = { ...party, items: [{ ...party.items[0]!, goal: "low" }] }
        api.post.mockRejectedValueOnce(new Error("O encontro mudou em outra janela."))
        renderWithQueryClient(<PartyDialog campaignId="aqui" editable open={vi.fn()} close={vi.fn()} />)
        fireEvent.click(await screen.findByRole("button", { name: "Aplicar a sugestão em Emboscada" }))
        await waitFor(() => expect(toast.error).toHaveBeenCalled())
        expect(api.post).toHaveBeenCalledExactlyOnceWith("/campaigns/aqui/encounters/noite/luta/edit", { type: "adjust", target: "low", keys: ["g1"], out: true }, { headers: { "If-Match": "7" } })
    })

    it("guarda o grupo previsto", async () => {
        renderWithQueryClient(<PartyDialog campaignId="aqui" editable open={vi.fn()} close={vi.fn()} />)
        const size = await screen.findByLabelText("Quantos personagens")
        expect(button("Usar este grupo")).toBeDisabled()
        fireEvent.change(size, { target: { value: "6" } })
        fireEvent.click(button("Usar este grupo"))
        await waitFor(() => expect(api.put).toHaveBeenCalledExactlyOnceWith("/campaigns/adventures/party/aqui", { party: { size: 6, level: 3, difficulty: "moderate" } }))
    })

    it("com fichas de jogadores, valem elas", async () => {
        state.party = { ...party, heroes: [{ name: "Lia", level: 5 }] }
        renderWithQueryClient(<PartyDialog campaignId="aqui" editable open={vi.fn()} close={vi.fn()} />)
        expect(await screen.findByText(/Lia \(nível 5\)/)).toBeTruthy()
        expect(screen.queryByLabelText("Quantos personagens")).toBeNull()
    })
})

describe("onde a biblioteca aparece", () => {
    const me: CampaignMember = { id: "m1", name: "Ana", role: "owner", userId: "u1", avatarUrl: null, primaryColor: "#ffaa00" }
    const campaign: Campaign = { id: "aqui", name: "Ravenloft", system: "dnd", description: "", ownerName: "Ana", members: [me], me, updatedAt: "2026-12-24T00:00:00.000Z", status: "active", coverUrl: null, accessVersion: 1 }
    const adventure: Campaign = { ...campaign, id: "adv", name: "Ponte partida", kind: "adventure", adventure: { levels: { from: 3, to: 6 }, chapters: 2, sessions: 1, created: [{ id: "nova", name: "Mesa de sexta" }], played: false } }

    it("a aventura fica fora das campanhas ativas, com o resumo dela", async () => {
        state.campaigns = [campaign, adventure]
        renderWithQueryClient(<CampaignsPage />)
        expect(await screen.findByText("Ravenloft")).toBeTruthy()
        expect(screen.queryByText("Ponte partida")).toBeNull()
        fireEvent.click(button("Aventuras"))
        expect(await screen.findByText("Ponte partida")).toBeTruthy()
        expect(screen.getByText("Níveis 3 a 6 · 2 capítulos · 1 sessão")).toBeTruthy()
        expect(screen.getByText("Campanhas criadas: Mesa de sexta")).toBeTruthy()
        expect(screen.queryByText("Ravenloft")).toBeNull()
    })

    it("jogar novamente aparece no cartão da concluída e da aventura já jogada, só para o dono", async () => {
        const done: Campaign = { ...campaign, id: "fim", name: "Terminada", concluded: true }
        state.campaigns = [campaign, done, { ...done, id: "outra", name: "De outro mestre", me: { ...me, role: "player" } }]
        renderWithQueryClient(<CampaignsPage />)
        await screen.findByText("Ravenloft")
        const replay = button("Jogar novamente com outro grupo")
        expect(replay.closest("a")).toBeNull()
        fireEvent.click(replay)
        expect(await screen.findByText(/A partir de/)).toHaveTextContent("Terminada")
    })

    it("a aventura já jogada troca “Criar campanha” por “Jogar novamente”", () => {
        renderWithQueryClient(<ReuseBlock campaign={{ ...adventure, adventure: { ...adventure.adventure!, played: true } }} navigation={{ go: vi.fn() } as never} />)
        expect(button("Jogar novamente com outro grupo")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Criar campanha com esta aventura" })).toBeNull()
    })

    const shot: Campaign = { ...adventure, id: "natal", name: "Natal", format: "one_shot", defaults: { sessions: 1, minutes: 300, players: 3, level: 4, experience: null }, adventure: { ...adventure.adventure!, levels: { from: 4, to: 4 }, chapters: 1 } }

    it("o cartão da aventura one-shot diz o formato e o previsto; o das outras fica como era", async () => {
        const planned = { sessions: 1, minutes: 180, players: 6, level: 2, experience: null }
        state.campaigns = [shot, { ...adventure, format: "campaign", defaults: planned }, { ...adventure, id: "antiga", name: "Antiga" }]
        renderWithQueryClient(<CampaignsPage />)
        await waitFor(() => expect(api.get).toHaveBeenCalled())
        fireEvent.click(button("Aventuras"))
        const card = within((await screen.findByText("Natal")).closest("article, li, a, [data-testid]")!.parentElement!)
        expect(card.getByText("Aventura")).toBeTruthy()
        expect(card.getByText("One-shot")).toBeTruthy()
        expect(card.getByText(/5h/)).toHaveTextContent(/3 jogadores/)
        expect(card.getByText("Mesas criadas: Mesa de sexta")).toBeTruthy()
        expect(screen.getAllByText("Aventura")).toHaveLength(3)
        expect(screen.getAllByText("One-shot")).toHaveLength(1)
        expect(screen.queryByText("Campanha")).toBeNull()
        expect(screen.queryByText(/6 jogadores/)).toBeNull()
    })

    it("da aventura one-shot nasce uma one-shot, também quando ela já foi jogada", async () => {
        const navigation = { go: vi.fn() } as never
        const view = renderWithQueryClient(<ReuseBlock campaign={shot} navigation={navigation} />)
        expect(screen.getByText(/Mesas criadas/)).toBeTruthy()
        fireEvent.click(button("Criar one-shot com esta aventura"))
        expect(await screen.findByRole("heading", { name: "Nova one-shot a partir de uma aventura" })).toBeTruthy()
        view.unmount()
        renderWithQueryClient(<ReuseBlock campaign={{ ...shot, adventure: { ...shot.adventure!, played: true } }} navigation={navigation} />)
        expect(button("Jogar novamente com outro grupo")).toHaveAccessibleDescription("Cria uma one-shot nova")
        expect(screen.queryByRole("button", { name: /Criar one-shot/ })).toBeNull()
    })

    it("oferece o que cabe em cada uma", () => {
        const navigation = { go: vi.fn() } as never
        const view = renderWithQueryClient(<ReuseBlock campaign={campaign} navigation={navigation} />)
        expect(button("Salvar como aventura")).toBeTruthy()
        expect(button("Ajustar para este grupo")).toBeTruthy()
        view.unmount()
        renderWithQueryClient(<ReuseBlock campaign={adventure} navigation={navigation} />)
        expect(button("Criar campanha com esta aventura")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Salvar como aventura" })).toBeNull()
        expect(screen.queryByRole("button", { name: "Ajustar para este grupo" })).toBeNull()
        expect(screen.getByRole("link", { name: "Mesa de sexta" }).getAttribute("href")).toBe("/campanhas/nova")
    })
})
