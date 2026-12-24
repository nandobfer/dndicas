/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { AnalysisReview } from "@/features/campaigns/components/analysis/AnalysisReview"
import type { AnalysisItem, SessionAnalysis, WikiProposal } from "@/features/campaigns/analysis/types"
import type { Campaign } from "@/features/campaigns/types"

const state = vi.hoisted(() => ({ review: vi.fn(), command: vi.fn(), version: vi.fn(), batch: vi.fn(), fact: vi.fn(), resolve: vi.fn(), conflict: null as null | { command: { kind: string }; unknown?: boolean } }))
vi.mock("@/features/campaigns/hooks/useSessionAnalysis", () => ({ useAnalysisReview: () => ({ pending: false, send: state.review, conflict: state.conflict, resolve: state.resolve }), useBatchApply: () => ({ isPending: false, mutate: state.batch }), useFact: () => ({ isPending: false, mutateAsync: vi.fn() }), useAnalysisVersion: state.version, useAnalysisImage: () => ({ pending: false, send: vi.fn() }), analysisImageUrl: () => "/img" }))
vi.mock("@/features/campaigns/hooks/useCampaignDivergences", () => ({ useCampaignDivergences: () => ({ data: undefined, isError: false }) }))

vi.mock("@/components/ui/glass-window", () => ({ GlassWindow: ({ children }: { children: React.ReactNode }) => children }))

const c = {
    id: "c",
    status: "active",
    me: { id: "m", userId: "u", role: "owner" },
    members: [
        { id: "m", role: "owner", name: "Ana" },
        { id: "b", role: "player", name: "Bia" },
    ],
} as unknown as Campaign
const review = (over: Partial<NonNullable<AnalysisItem["review"]>> = {}): NonNullable<AnalysisItem["review"]> => ({ status: "pending", revision: 2, alerts: [], visibility: { mode: "master", memberIds: [] }, machine: null, ...over })
const proposal = (over: Partial<WikiProposal> = {}): WikiProposal => ({
    title: "Duque Varn",
    kind: "npc",
    text: "Fugiu pela ponte.",
    status: "alive",
    aliases: [{ name: "Encapuzado", secret: true }],
    relations: [
        { name: "Garrick", label: "inimigo", known: true },
        { name: "Mira", label: "", known: false },
    ],
    timeline: null,
    attachments: [],
    mode: "append",
    target: `entry:${"a".repeat(24)}`,
    options: [{ id: `entry:${"a".repeat(24)}`, title: "Duque Varn", kind: "npc", entry: true }],
    conflict: "O duque morreu.",
    current: { entryId: "a".repeat(24), revision: 5, kind: "npc", title: "Duque Varn", body: "O duque morreu.", status: "dead", details: null, pending: false, visibility: "party" },
    applied: null,
    waiting: [],
    locked: [],
    ...over,
})
const recap = (id: string, over: Partial<AnalysisItem> = {}): AnalysisItem => ({ id, group: "recap", section: "decision", nature: "ocorreu", content: { text: `Decisão ${id}` }, evidence: [], review: review(), ...over })
const wiki = (over: Partial<WikiProposal> = {}, r = review({ alerts: ["divergent"] })): AnalysisItem => ({ id: "w", group: "wiki", section: "entry", nature: "ocorreu", content: {}, evidence: [], proposal: proposal(over), review: r })
const page = (items: AnalysisItem[], over: Partial<SessionAnalysis> = {}, editable = true) => (
    <AnalysisReview c={c} analysis={{ recordingId: "s", startedAt: 0, owner: true, status: "review", published: 0, revision: 9, items, ...over }} editable={editable} command={{ pending: false, send: state.command }} onFact={state.fact} />
)
const show = (...args: Parameters<typeof page>) => render(page(...args))
const card = (id: string) => within(screen.getByTestId(`review-item-${id}`))

beforeEach(() => {
    for (const fn of [state.review, state.batch, state.fact, state.resolve]) fn.mockReset()
    state.conflict = null
    state.command.mockReset()
})

describe("propostas para o diário", () => {
    it("compara com a entrada atual e aprova com a revisão que o mestre viu", () => {
        show([wiki()])
        const today = within(card("w").getByRole("region", { name: "Hoje no diário" }))
        const next = within(card("w").getByRole("region", { name: "Proposta" }))
        expect(today.queryByText("Fugiu pela ponte.")).toBeNull()
        expect(next.getByText("Fugiu pela ponte.").getAttribute("data-diff")).toBe("added")
        expect(next.getByText("O duque morreu.").getAttribute("data-diff")).toBe("same")
        expect(card("w").getByText("Diverge do diário")).toBeTruthy()
        expect(card("w").getByText("Situação: Morto → Vivo")).toBeTruthy()
        expect(card("w").getByText(/A relação entra quando houver uma entrada para: Mira/)).toBeTruthy()
        fireEvent.click(card("w").getByRole("button", { name: "Aprovar" }))
        fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Aprovar" }))
        expect(state.review).toHaveBeenCalledWith({ kind: "apply", item: "w", revision: 2, entry: 5 }, expect.any(Function))
    })

    it("entrada que os jogadores veem só é aprovada depois de confirmar, dizendo quem vê e o que vai junto", () => {
        show([wiki({ current: { ...proposal({}).current!, pending: true } })])
        fireEvent.click(card("w").getByRole("button", { name: "Aprovar" }))
        expect(state.review).not.toHaveBeenCalled()
        const dialog = within(screen.getByRole("alertdialog"))
        expect(dialog.getByText(/vale na hora para: Grupo/)).toBeTruthy()
        expect(dialog.getByText(/ainda leem o texto anterior/)).toBeTruthy()
    })

    it("sem registro escolhido não aprova; o que só o mestre vê é aprovado direto", () => {
        show([wiki({ target: null, current: null })])
        expect(card("w").getByRole("list", { name: "Registros possíveis" })).toBeTruthy()
        expect(card("w").getByRole("button", { name: "Aprovar" })).toHaveProperty("disabled", true)
        cleanup()
        show([wiki({ target: "new", current: null })])
        fireEvent.click(card("w").getByRole("button", { name: "Aprovar" }))
        expect(state.review).toHaveBeenCalledWith({ kind: "apply", item: "w", revision: 2, entry: null }, expect.any(Function))
    })

    it("edita o texto e revela um apelido sem perder o resto da proposta", () => {
        show([wiki()])
        fireEvent.click(card("w").getByRole("button", { name: "Editar" }))
        fireEvent.change(screen.getByLabelText("Texto a acrescentar"), { target: { value: "Escapou." } })
        fireEvent.click(screen.getByRole("checkbox", { name: "Apelido 1 só para o mestre" }))
        fireEvent.click(screen.getByRole("button", { name: "Salvar edição" }))
        expect(state.review.mock.calls[0]![0]).toEqual({
            kind: "edit-proposal",
            item: "w",
            revision: 2,
            content: {
                title: "Duque Varn",
                kind: "npc",
                text: "Escapou.",
                status: "alive",
                aliases: [{ name: "Encapuzado", secret: false }],
                relations: [
                    { name: "Garrick", label: "inimigo" },
                    { name: "Mira", label: "" },
                ],
                timeline: null,
                details: null,
                attachments: [],
                mode: "append",
                target: `entry:${"a".repeat(24)}`,
            },
        })
    })
})

describe("natureza da relação", () => {
    it("mostra a natureza proposta e envia a que o mestre escolheu", async () => {
        show([wiki({ relations: [{ name: "Garrick", label: "", type: "rivalry", known: true }] })])
        expect(card("w").getByText(/Garrick \(Rivalidade\)/)).toBeTruthy()
        fireEvent.click(card("w").getByRole("button", { name: "Editar" }))
        fireEvent.click(screen.getByRole("combobox", { name: "Natureza da relação com Garrick" }))
        fireEvent.click(await screen.findByRole("option", { name: "Dívida" }))
        fireEvent.click(screen.getByRole("button", { name: "Salvar edição" }))
        expect(state.review.mock.calls[0]![0].content.relations).toEqual([{ name: "Garrick", label: "", type: "debt" }])
    })
})

describe("revisão em lote", () => {
    it("confirma o conjunto dizendo quem passa a ler, e deixa de fora o que pede decisão", () => {
        show([wiki(), wiki({ title: "Torre", kind: "location", target: "new", current: null, conflict: undefined }, review()), recap("1")].map((item, i) => ({ ...item, id: ["w", "t", "1"][i]! })))
        fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar todos" }))
        fireEvent.click(screen.getByRole("button", { name: "Aprovar (3)" }))
        expect(state.batch).not.toHaveBeenCalled()
        const dialog = within(screen.getByRole("alertdialog", { name: "Aprovar 2 itens?" }))
        expect(within(dialog.getByRole("region", { name: "Só mestre" })).getByText("Torre")).toBeTruthy()
        expect(within(dialog.getByRole("region", { name: "Vai na próxima publicação da análise" })).getByText("Decisão 1")).toBeTruthy()
        expect(dialog.getByRole("region", { name: "Ficam de fora" }).textContent).toMatch(/Duque Varn.*Diverge do diário/)
        fireEvent.click(dialog.getByRole("button", { name: "Aprovar" }))
        expect(state.batch.mock.calls[0]![0].items).toEqual([{ id: "1", revision: 2, entry: null }, { id: "t", revision: 2, entry: null }])
    })

    it("mostra o que ficou, com o motivo; repetir depois de uma falha usa a mesma operação", () => {
        show([recap("1"), recap("2")])
        fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar todos" }))
        fireEvent.click(screen.getByRole("button", { name: "Aprovar (2)" }))
        const approve = () => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Aprovar" }))
        approve()
        approve()
        const [first, second] = state.batch.mock.calls
        expect(second![0].operation).toBe(first![0].operation)
        act(() => second![1].onSuccess({ applied: ["1"], left: [{ id: "2", reason: "Este item mudou. Confira de novo." }] }))
        expect(screen.getByRole("alertdialog", { name: "1 de 2 aprovados" })).toBeTruthy()
        expect(screen.getByRole("status").textContent).toBe("Decisão 2 · Este item mudou. Confira de novo.")
    })

    it("define quem vê e exige ao menos um destinatário", () => {
        show([recap("1")])
        fireEvent.click(card("1").getByRole("button", { name: "Quem vê" }))
        const dialog = within(screen.getByRole("alertdialog"))
        fireEvent.click(dialog.getByRole("button", { name: "Destinatários" }))
        fireEvent.click(dialog.getByRole("button", { name: "Salvar" }))
        expect(dialog.getByRole("alert").textContent).toBe("Escolha ao menos um destinatário.")
        expect(dialog.queryByText("Ana")).toBeNull()
        fireEvent.click(dialog.getByRole("checkbox", { name: "Bia" }))
        fireEvent.click(dialog.getByRole("button", { name: "Salvar" }))
        expect(state.review.mock.calls[0]![0]).toEqual({ kind: "visibility", items: [{ id: "1", revision: 2 }], visibility: { mode: "members", memberIds: ["b"] } })
    })

    it("filtra por situação e por alerta", () => {
        show([recap("1"), recap("2", { review: review({ alerts: ["secret"] }) }), recap("3", { review: review({ status: "rejected" }) })])
        expect(screen.queryByTestId("review-item-3")).toBeNull()
        fireEvent.click(screen.getByRole("checkbox", { name: "Só com alertas" }))
        expect(screen.queryByTestId("review-item-1")).toBeNull()
        expect(card("2").getByText("Contém um apelido secreto")).toBeTruthy()
        fireEvent.click(screen.getByRole("checkbox", { name: "Só com alertas" }))
        fireEvent.click(screen.getByRole("radio", { name: "Rejeitados" }))
        fireEvent.click(card("3").getByRole("button", { name: "Reabrir" }))
        expect(state.review).toHaveBeenCalledWith({ kind: "reopen", items: [{ id: "3", revision: 2 }] }, expect.any(Function))
    })

    it("o feito calculado não se edita; o texto corrigido guarda o original", () => {
        show([
            { ...recap("f"), group: "feat", section: "objective", content: { key: "criticals", title: "Mais 20 naturais", value: 3 } },
            recap("e", { content: { text: "Corrigido" }, review: review({ machine: { text: "Original" } }) }),
        ])
        expect(card("f").queryByRole("button", { name: "Editar" })).toBeNull()
        expect(card("e").getByText("Original")).toBeTruthy()
        fireEvent.click(card("e").getByRole("button", { name: "Desfazer minhas edições" }))
        expect(state.review).toHaveBeenCalledWith({ kind: "restore", item: "e", revision: 2 })
    })
})

describe("roteiro, situação e o que ficou fora", () => {
    const scene = (over: Partial<NonNullable<AnalysisItem["plan"]>> = {}, r = review()): AnalysisItem => ({ id: "p", group: "plan", section: "scene", nature: "ocorreu", content: { title: "Emboscada na ponte", text: "O grupo venceu." }, evidence: [], plan: { nodeId: "n1", kind: "scene", outcome: "happened", marked: false, entryId: null, suggestions: [{ entryId: "e".repeat(24), title: "A ponte" }], ...over }, review: r })
    const field = (id: string, section: string, over: Partial<NonNullable<AnalysisItem["state"]>> = {}): AnalysisItem => ({ id, group: "state", section, nature: "ocorreu", content: { text: `Novo ${id}` }, evidence: [], state: { current: "Antes", draft: "Antes", late: false, ...over }, review: review() })

    it("“Aconteceu” pergunta qual entrada conta; “Adiada” fica só na partida", () => {
        show([scene()])
        expect(within(card("p").getByRole("region", { name: "Na sessão" })).getByText("Aconteceu")).toBeTruthy()
        fireEvent.click(card("p").getByRole("button", { name: "Aprovar" }))
        expect(state.review).not.toHaveBeenCalled()
        fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Aprovar" }))
        expect(state.review.mock.calls[0]![0]).toEqual({ kind: "apply-plan", item: "p", revision: 2, entry: "e".repeat(24) })
        cleanup()
        show([scene({ outcome: "postponed" })])
        fireEvent.click(card("p").getByRole("button", { name: "Aprovar" }))
        expect(state.review.mock.calls[1]![0]).toEqual({ kind: "apply-plan", item: "p", revision: 2, entry: "none" })
    })

    it("sem registro não vira “não aconteceu”, e o mestre troca o resultado", () => {
        show([scene({ outcome: "unknown", suggestions: [] })])
        expect(card("p").getByText(/Não quer dizer que não aconteceu/)).toBeTruthy()
        fireEvent.click(card("p").getByRole("button", { name: "Editar" }))
        fireEvent.click(card("p").getByRole("button", { name: "Pulada" }))
        fireEvent.click(card("p").getByRole("button", { name: "Salvar edição" }))
        expect(state.review.mock.calls[0]![0]).toMatchObject({ kind: "edit-plan", content: { outcome: "skipped" } })
    })

    it("a situação é confirmada de uma vez, sem o campo que uma sessão posterior já mudou", () => {
        show([field("s1", "scene"), field("s2", "location", { late: true })], { stateRevision: 7 })
        expect(card("s2").getByText(/Uma sessão posterior já mudou este campo/)).toBeTruthy()
        expect(screen.queryByRole("checkbox", { name: "Selecionar todos" })).toBeNull()
        fireEvent.click(screen.getByRole("button", { name: "Atualizar a situação (1)" }))
        const dialog = within(screen.getByRole("alertdialog"))
        expect(dialog.getByText("Cena: Novo s1")).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Atualizar" }))
        expect(state.review.mock.calls[0]![0]).toEqual({ kind: "apply-state", items: [{ id: "s1", revision: 2 }], state: 7 })
    })

    it("o que ficou fora da história só aparece no próprio grupo e vira proposta com um título", () => {
        show([recap("1"), { id: "o", group: "outside", section: "plan", nature: "intencao", content: { text: "Vou atacar amanhã." }, evidence: [], review: review() }])
        expect(screen.queryByTestId("review-item-o")).toBeNull()
        fireEvent.click(screen.getByRole("radio", { name: "Fora da história (1)" }))
        fireEvent.click(card("o").getByRole("button", { name: "Isto aconteceu" }))
        const dialog = within(screen.getByRole("alertdialog"))
        fireEvent.click(dialog.getByRole("button", { name: "Criar proposta" }))
        expect(state.review).not.toHaveBeenCalled()
        fireEvent.change(dialog.getByLabelText("Título do acontecimento"), { target: { value: "O ataque" } })
        fireEvent.click(dialog.getByRole("button", { name: "Criar proposta" }))
        expect(state.review.mock.calls[0]![0]).toEqual({ kind: "happened", item: "o", revision: 2, title: "O ataque" })
    })

    it("o fato que nenhuma fonte trouxe é registrado à mão", () => {
        show([])
        fireEvent.click(screen.getByRole("button", { name: "Registrar um fato" }))
        expect(state.fact).toHaveBeenCalledOnce()
    })
})

describe("corrigir o que já entrou na campanha", () => {
    it("corrige sem rejeitar e retira só depois de confirmar", () => {
        show([wiki({}, review({ status: "approved", written: true }))])
        fireEvent.click(screen.getByRole("radio", { name: "Aprovados" }))
        expect(card("w").getByRole("button", { name: "Corrigir" })).toBeTruthy()
        fireEvent.click(card("w").getByRole("button", { name: "Isto não aconteceu" }))
        expect(state.review).not.toHaveBeenCalled()
        fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Retirar" }))
        expect(state.review.mock.calls[0]![0]).toEqual({ kind: "withdraw", item: "w", revision: 2 })
    })

    it("o item em correção continua na tela, com o formulário aberto, mesmo voltando a pendente", () => {
        const { rerender } = show([wiki({}, review({ status: "approved", written: true }))])
        fireEvent.click(screen.getByRole("radio", { name: "Aprovados" }))
        state.review.mockImplementation((_command, done) => {
            rerender(page([wiki({}, review({ status: "pending", written: true, revision: 3 }))]))
            done?.()
        })
        fireEvent.click(card("w").getByRole("button", { name: "Corrigir" }))
        expect(state.review.mock.calls[0]![0]).toEqual({ kind: "reopen", items: [{ id: "w", revision: 2 }] })
        expect(card("w").getAllByRole("textbox").length).toBeGreaterThan(0)
        // Trocar de filtro volta a mostrar só o que o filtro pede.
        fireEvent.click(screen.getByRole("radio", { name: "Rejeitados" }))
        expect(screen.queryByTestId("review-item-w")).toBeNull()
    })

    it("trecho que o mestre mudou no diário não é trocado sem ele escolher", () => {
        state.conflict = { command: { kind: "apply" } }
        show([wiki()])
        const dialog = within(screen.getByRole("alertdialog", { name: "Este trecho mudou no diário" }))
        fireEvent.click(dialog.getByRole("button", { name: "Acrescentar a correção" }))
        fireEvent.click(dialog.getByRole("button", { name: "Aprovar" }))
        expect(state.resolve).toHaveBeenCalledWith("append")
    })

    it("sem registro de quem escreveu o texto, avisa que ele pode ser do mestre e o mantém", () => {
        state.conflict = { command: { kind: "withdraw" }, unknown: true }
        show([wiki({}, review({ status: "approved", written: true }))])
        const dialog = within(screen.getByRole("alertdialog", { name: "Este texto pode ser seu" }))
        expect(dialog.getByText(/Ele fica como está/)).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Retirar o resto" }))
        expect(state.resolve).toHaveBeenCalledWith("keep")
    })
})

describe("publicação da análise", () => {
    const approved = (alerts: NonNullable<AnalysisItem["review"]>["alerts"] = [], mode: "party" | "master" = "party") => recap("1", { review: review({ status: "approved", alerts, visibility: { mode, memberIds: [] } }) })

    it("confirma, avisa dos alertas e conta o que fica de fora", () => {
        show([approved(["unpublished"]), recap("2")])
        fireEvent.click(screen.getByRole("button", { name: "Publicar análise" }))
        const dialog = within(screen.getByRole("alertdialog"))
        expect(dialog.getByText(/1 item pendente fica de fora/)).toBeTruthy()
        expect(dialog.getByRole("alert").textContent).toContain("1 item tem alerta")
        fireEvent.click(dialog.getByRole("button", { name: "Publicar" }))
        expect(state.command).toHaveBeenCalledWith("publish", 9, {}, expect.any(Function))
    })

    it("não publica o que é só do mestre e deixa despublicar o que está no ar", () => {
        // No ar há um só feito; o rascunho já tem outra quantidade.
        show([approved([], "master"), recap("2", { review: review({ status: "approved" }) })], {
            published: 2,
            versions: [
                { version: 2, publishedAt: 2, title: "Sessão", live: true, items: { recap: 1, feat: 1 }, seen: { feat: 1 } },
                { version: 1, publishedAt: 1, title: "Sessão", live: false, items: { recap: 3, highlight: 2 } },
            ],
        })
        expect(screen.getByRole("button", { name: "Publicar nova versão" })).toHaveProperty("disabled", true)
        fireEvent.click(screen.getByRole("button", { name: "Despublicar" }))
        const dialog = within(screen.getByRole("alertdialog"))
        expect(dialog.getByText(/^A versão 2 sai do ar: 1 item deixa de aparecer para os jogadores \(1 feito\)\. O histórico de versões, o rascunho .* e as entradas do diário permanecem\.$/)).toBeTruthy()
        fireEvent.click(dialog.getByRole("button", { name: "Despublicar" }))
        expect(state.command).toHaveBeenCalledWith("unpublish", 9, {}, expect.any(Function))
    })

    it("diz quando nenhum jogador vê mais o que está no ar", () => {
        show([], { published: 1, versions: [{ version: 1, publishedAt: 1, title: "", live: true, items: { feat: 1 }, seen: {} }] })
        fireEvent.click(screen.getByRole("button", { name: "Despublicar" }))
        expect(within(screen.getByRole("alertdialog")).getByText(/^A versão 1 sai do ar: nenhum item dela aparece hoje para os jogadores\. O histórico/)).toBeTruthy()
    })

    it("abre uma versão anterior do histórico, sem comandos", () => {
        state.version.mockReturnValue({ data: { recordingId: "s", startedAt: 0, owner: true, status: "published", published: 1, items: [recap("v1", { section: "summary", content: { title: "Antes", text: "Texto da versão 1" }, review: undefined })] }, isError: false })
        show([], { published: 2, versions: [{ version: 2, publishedAt: 2, title: "", live: true, items: { recap: 1 } }, { version: 1, publishedAt: 1, title: "", live: false, items: { recap: 1, feat: 2 } }] })
        const versions = within(screen.getByRole("list", { name: "Versões publicadas", hidden: true }))
        expect(versions.getByText("1 item do resumo, 2 feitos")).toBeTruthy()
        fireEvent.click(versions.getByText("Abrir versão 1"))
        expect(state.version).toHaveBeenCalledWith(c, "s", 1)
        const dialog = within(screen.getByRole("dialog", { name: "Versão 1 da análise" }))
        expect(dialog.getByText("Texto da versão 1")).toBeTruthy()
        expect(dialog.queryByRole("button", { name: /Aprovar|Editar|Publicar/ })).toBeNull()
    })

    it("com a campanha arquivada, só mostra", () => {
        show([wiki(), approved()], {}, false)
        expect(screen.queryByRole("button", { name: /Aprovar|Rejeitar|Editar|Publicar|Quem vê/ })).toBeNull()
    })
})
