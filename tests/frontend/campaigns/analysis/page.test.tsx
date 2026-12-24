/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { AnalysisPage, SessionAnalysisCard } from "@/features/campaigns/components/analysis/AnalysisPage"
import type { AnalysisItem, SessionAnalysis } from "@/features/campaigns/analysis/types"
import type { Campaign } from "@/features/campaigns/types"

const state = vi.hoisted(() => ({ query: {} as Record<string, unknown>, send: vi.fn(), fact: vi.fn(), analyze: vi.fn(), campaign: {} as unknown }))
vi.mock("@/features/campaigns/hooks/useSessionAnalysis", () => ({ useSessionAnalysis: () => state.query, useAnalysisImage: () => ({ pending: false, send: vi.fn() }), useAnalysisCommand: () => ({ pending: false, send: state.send }), useAnalysisReview: () => ({ pending: false, send: vi.fn(), conflict: null }), useBatchApply: () => ({ isPending: false, mutate: vi.fn() }), useFact: () => ({ isPending: false, mutateAsync: state.fact }) }))
vi.mock("@/features/campaigns/hooks/useSessionClosing", async (original) => ({ ...(await original<object>()), useClosingActions: () => ({ isPending: false, mutate: state.analyze }) }))
vi.mock("@/features/campaigns/hooks/useCampaignDivergences", () => ({ useCampaignDivergences: () => ({ data: undefined, isError: false }) }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({ useCampaignRealtime: () => ({}) }))
vi.mock("@/features/campaigns/components/call/CampaignCallProvider", async () => {
    const { createContext } = await import("react")
    return { CampaignQuery: createContext({ get data() { return state.campaign }, isError: false, isLoading: false }) }
})
vi.mock("@/components/ui/glass-window", () => ({ GlassWindow: ({ children }: { children: React.ReactNode }) => children }))

const item = (over: Partial<AnalysisItem> & Pick<AnalysisItem, "id" | "group" | "section">): AnalysisItem => ({ content: {}, evidence: [], ...over })
const items: AnalysisItem[] = [
    item({ id: "1", group: "recap", section: "summary", nature: "ocorreu", content: { title: "A ponte", text: "A ponte caiu." }, evidence: [{ at: 61000, lineId: "l1", link: "/campanhas/c/sessoes/s?at=61000" }] }),
    item({ id: "2", group: "recap", section: "plan", nature: "intencao", content: { text: "Matar o duque" } }),
    item({ id: "3", group: "analysis", section: "character", nature: "ocorreu", content: { about: "Garrick", text: "Perdeu a fé" } }),
    item({ id: "4", group: "feat", section: "objective", content: { key: "criticals", title: "Mais 20 naturais", criterion: "Rolagens de um d20", value: 3, members: [{ id: "b", name: "Bia" }, { id: "c", name: "Caio" }] } }),
    item({ id: "5", group: "feat", section: "narrative", nature: "ocorreu", content: { title: "Última na ponte", reason: "Escapou por pouco", members: [{ id: "b", name: "Bia" }] } }),
    item({ id: "6", group: "feat", section: "objective", content: { key: "speech", title: "Mais tempo de fala", value: 90000, members: [{ id: "c", name: "Caio" }] } }),
]
const master = (over: Partial<SessionAnalysis> = {}): SessionAnalysis => ({
    recordingId: "s",
    startedAt: 1000,
    owner: true,
    status: "partial",
    published: 0,
    revision: 7,
    stale: false,
    incomplete: false,
    agent: { available: true, reason: null },
    stages: [
        { key: "facts", state: "done", retrying: false, attempts: 0 },
        { key: "digest:0", state: "done", retrying: false, attempts: 0, model: "m", usage: { input: 1000, output: 200, cost: 0.02 } },
        { key: "digest:1", state: "failed", retrying: true, attempts: 1, code: "timeout" },
        { key: "recap", state: "failed", retrying: false, attempts: 3, code: "provider" },
    ],
    items,
    ...over,
})
const show = (data: SessionAnalysis) => {
    state.query = { data, isLoading: false, isError: false }
    return render(<AnalysisPage rid="s" />)
}
const campaign = (status = "active") => ({ id: "c", status, me: { id: "m", userId: "u", role: "owner" } }) as unknown as Campaign

beforeEach(() => {
    state.send.mockReset()
    state.fact.mockReset()
    state.campaign = campaign()
})

it("a sessão reconstruída do histórico mostra a data incerta e só é analisada a pedido", () => {
    const play = { id: "p", title: "A ponte", chapter: "", planned: false, open: false, endedAt: 1000, offered: true as const }
    show(master({ items: [], when: { precision: "approximate", text: "verão de 2024" }, play }))
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Análise da sessão por volta de verão de 2024")
    fireEvent.click(screen.getByRole("button", { name: "Analisar esta sessão" }))
    expect(state.analyze).toHaveBeenCalledWith({ type: "analyze", id: "p" })
})

describe("sessão sem nenhum item", () => {
    const type = () => {
        fireEvent.click(screen.getByRole("button", { name: "Registrar um fato" }))
        const dialog = within(screen.getByRole("alertdialog"))
        fireEvent.change(dialog.getByLabelText("Título"), { target: { value: "A aliança" } })
        fireEvent.change(dialog.getByLabelText("O que aconteceu"), { target: { value: "Mira aceitou." } })
    }
    const register = () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Registrar" }))
    const fill = () => {
        type()
        register()
    }

    it("o primeiro resultado da análise não fecha o formulário nem apaga o que o mestre digitava", async () => {
        state.fact.mockResolvedValue({ item: "f" })
        const { rerender } = show(master({ status: "running", items: [] }))
        type()
        state.query = { ...state.query, data: master({ status: "running", items }) }
        rerender(<AnalysisPage rid="s" />)
        // As abas já tomaram o lugar do estado vazio.
        expect(screen.getByRole("tab", { name: /Resumo/, hidden: true })).toBeTruthy()
        register()
        await act(async () => {})
        expect(state.fact.mock.calls[0]![0]).toMatchObject({ title: "A aliança", text: "Mira aceitou." })
        expect(screen.queryByRole("alertdialog")).toBeNull()
    })

    it("não registra sem dizer o que aconteceu", () => {
        show(master({ items: [] }))
        fireEvent.click(screen.getByRole("button", { name: "Registrar um fato" }))
        fireEvent.change(within(screen.getByRole("alertdialog")).getByLabelText("Título"), { target: { value: "A aliança" } })
        register()
        expect(state.fact).not.toHaveBeenCalled()
    })

    it("o mestre registra o primeiro fato e cai na revisão, mesmo sem IA", async () => {
        const fact = item({ id: "f", group: "highlight", section: "highlight", content: { title: "A aliança" }, review: { status: "pending", revision: 1, alerts: [], visibility: { mode: "master", memberIds: [] }, machine: null } })
        const saved = Promise.withResolvers<void>()
        state.fact.mockReturnValue(saved.promise)
        const { rerender } = show(master({ items: [], agent: { available: false, reason: null } }))
        fill()
        // A lista recarregada chega antes de o pedido terminar: o botão do estado vazio já saiu da tela.
        state.query = { ...state.query, data: master({ items: [fact] }) }
        rerender(<AnalysisPage rid="s" />)
        await act(async () => saved.resolve())
        expect(state.fact.mock.calls[0]![0]).toMatchObject({ title: "A aliança", text: "Mira aceitou." })
        expect(screen.getByRole("tab", { name: /Revisão/ }).getAttribute("aria-selected")).toBe("true")
    })

    it("se falhar, o texto digitado fica no formulário", async () => {
        state.fact.mockRejectedValue(new Error("rede"))
        show(master({ items: [] }))
        fill()
        await act(async () => {})
        expect(within(screen.getByRole("alertdialog")).getByLabelText<HTMLTextAreaElement>("O que aconteceu").value).toBe("Mira aceitou.")
    })

    it("jogador e campanha arquivada não têm o botão", () => {
        show(master({ items: [], owner: false })).unmount()
        state.campaign = campaign("archived")
        show(master({ items: [] }))
        expect(screen.queryByRole("button", { name: "Registrar um fato" })).toBeNull()
    })
})

describe("mestre", () => {
    it("vê o andamento por etapa e repete só a que falhou de vez", () => {
        show(master())
        expect(screen.getByRole("status").textContent).toBe("Pronta com falhas")
        expect(screen.getByText("Leitura da transcrição (1 de 2)")).toBeTruthy()
        expect(screen.getByText("Tempo-limite esgotado · nova tentativa automática")).toBeTruthy()
        expect(screen.getByText("Custo registrado: US$ 0,02")).toBeTruthy()
        const retry = screen.getAllByRole("button", { name: /Tentar de novo/ })
        expect(retry).toHaveLength(1)
        fireEvent.click(retry[0]!)
        expect(state.send).toHaveBeenCalledWith("retry", 7, { stage: "recap" })
    })

    it("avisa que a transcrição mudou e só reprocessa depois de confirmar", () => {
        show(master({ status: "review", stale: true, incomplete: true }))
        expect(screen.getByText(/As gravações ou as fontes mudaram depois desta análise/)).toBeTruthy()
        expect(screen.getByText(/A transcrição está incompleta/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Reprocessar" }))
        expect(state.send).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole("button", { name: "Confirmar reprocessamento" }))
        expect(state.send).toHaveBeenCalledWith("reprocess", 7, {}, expect.any(Function))
    })

    it("inicia a análise e não oferece comandos com a campanha arquivada ou o processo em andamento", () => {
        const empty = { status: "none" as const, stages: [], items: [], revision: 0 }
        const { unmount } = show(master(empty))
        fireEvent.click(screen.getByRole("button", { name: "Analisar sessão" }))
        expect(state.send).toHaveBeenCalledWith("start", 0)
        unmount()
        const running = show(master({ status: "running" }))
        expect(screen.queryByRole("button", { name: /Tentar de novo|Reprocessar/ })).toBeNull()
        running.unmount()
        state.campaign = campaign("archived")
        show(master(empty))
        expect(screen.queryByRole("button", { name: "Analisar sessão" })).toBeNull()
    })
})

describe("conteúdo", () => {
    it("separa planos de fatos e leva a evidência ao instante da sessão", () => {
        show(master())
        expect(within(screen.getByTestId("analysis-summary")).getByRole("link").getAttribute("href")).toBe("/campanhas/c/sessoes/s?at=61000")
        expect(screen.getByText("00:01:00")).toBeTruthy()
        expect(screen.getByRole("heading", { name: "Planos e intenções" })).toBeTruthy()
        expect(within(screen.getByTestId("analysis-item-2")).getByText("Plano ou intenção")).toBeTruthy()
    })

    it("separa os feitos calculados dos sugeridos, sem o tempo de fala", async () => {
        show(master())
        fireEvent.click(screen.getByRole("tab", { name: /Feitos/ }))
        // O painel novo só entra depois que o anterior sai.
        const objective = await screen.findByRole("region", { name: "Calculados com os dados da mesa" })
        expect(within(objective).getByText("Bia, Caio")).toBeTruthy()
        expect(within(objective).queryByText("Sugerido pela IA")).toBeNull()
        expect(within(screen.getByRole("region", { name: "Momentos marcantes" })).getByText("Sugerido pela IA")).toBeTruthy()
        expect(screen.queryByTestId("analysis-feat-speech")).toBeNull()
    })

    // Uma troca de aba por teste: com skipAnimations, um clique no mesmo tick da entrada do painel trava o AnimatePresence.
    it("mostra o tempo de fala em Análise", async () => {
        show(master())
        fireEvent.click(screen.getByRole("tab", { name: /Análise/ }))
        expect(within(await screen.findByTestId("analysis-feat-speech")).getByText("00:01:30")).toBeTruthy()
    })
})

describe("jogador", () => {
    const player = (over: Partial<SessionAnalysis>): SessionAnalysis => ({ recordingId: "s", startedAt: 1000, owner: false, status: "published", published: 1, items: [], ...over })

    it("lê a versão publicada sem andamento nem comandos", () => {
        show(player({ items: items.map((i) => ({ ...i, evidence: i.evidence.map(({ at }) => ({ at })) })) }))
        expect(screen.getByText("A ponte caiu.")).toBeTruthy()
        expect(screen.queryByText("Processamento")).toBeNull()
        expect(screen.queryByText("Abrir gravação e transcrição")).toBeNull()
        // Gravação privada: o instante aparece como texto, sem caminho para o áudio.
        const summary = within(screen.getByTestId("analysis-summary"))
        expect(within(summary.getByRole("list", { name: "Evidências" })).getByText("00:01:00")).toBeTruthy()
        expect(summary.queryByRole("link")).toBeNull()
    })

    it("sem publicação, só a mensagem fixa, sem link na página da sessão", () => {
        const data = player({ status: "none", published: 0, message: "A análise desta sessão ainda não foi publicada." })
        const { unmount } = show(data)
        expect(screen.getByText("A análise desta sessão ainda não foi publicada.")).toBeTruthy()
        unmount()
        render(<SessionAnalysisCard c={campaign()} rid="s" />)
        expect(screen.getByText("A análise desta sessão ainda não foi publicada.")).toBeTruthy()
        expect(screen.queryByRole("link")).toBeNull()
    })

    it("404 vira estado vazio, sem revelar o motivo", () => {
        state.query = { data: undefined, isLoading: false, isError: true, error: { response: { status: 404 } }, refetch: vi.fn() }
        render(<AnalysisPage rid="s" />)
        expect(screen.getByText("Análise não encontrada")).toBeTruthy()
    })
})
