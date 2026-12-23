/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { AnalysisReview } from "@/features/campaigns/components/analysis/AnalysisReview"
import type { AnalysisItem, SessionAnalysis, WikiProposal } from "@/features/campaigns/analysis/types"
import type { Campaign } from "@/features/campaigns/types"

const state = vi.hoisted(() => ({ review: vi.fn(), command: vi.fn(), version: vi.fn() }))
vi.mock("@/features/campaigns/hooks/useSessionAnalysis", () => ({ useAnalysisReview: () => ({ pending: false, send: state.review }), useAnalysisVersion: state.version, useAnalysisImage: () => ({ pending: false, send: vi.fn() }), analysisImageUrl: () => "/img" }))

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
const show = (items: AnalysisItem[], over: Partial<SessionAnalysis> = {}, editable = true) =>
    render(<AnalysisReview c={c} analysis={{ recordingId: "s", startedAt: 0, owner: true, status: "review", published: 0, revision: 9, items, ...over }} editable={editable} command={{ pending: false, send: state.command }} />)
const card = (id: string) => within(screen.getByTestId(`review-item-${id}`))

beforeEach(() => {
    state.review.mockReset()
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
        expect(card("w").getByText(/a relação fica de fora: Mira/)).toBeTruthy()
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
                attachments: [],
                mode: "append",
                target: `entry:${"a".repeat(24)}`,
            },
        })
    })
})

describe("revisão em lote", () => {
    it("aprova o escolhido, menos as propostas do diário", () => {
        show([wiki(), recap("1"), recap("2")])
        fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar todos" }))
        expect(screen.getByText(/são aprovadas uma a uma/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Aprovar (2)" }))
        expect(state.review.mock.calls[0]![0]).toEqual({ kind: "approve", items: [{ id: "1", revision: 2 }, { id: "2", revision: 2 }] })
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
        fireEvent.click(screen.getByRole("button", { name: "Rejeitados" }))
        fireEvent.click(card("3").getByRole("button", { name: "Reabrir" }))
        expect(state.review).toHaveBeenCalledWith({ kind: "reopen", items: [{ id: "3", revision: 2 }] })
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
