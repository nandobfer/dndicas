/** @vitest-environment happy-dom */
import { beforeEach, expect, it, vi } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { Transcript } from "@/features/campaigns/components/recordings/Transcript"
import { highlight } from "@/features/campaigns/components/recordings/TranscriptLine"
import type { Campaign } from "@/features/campaigns/types"
import type { Detail } from "@/features/campaigns/recordings/types"
import type { Transcript as Status, TranscriptLine } from "@/features/campaigns/recordings/transcript-types"

const state = vi.hoisted(() => ({
    status: null as unknown as Status,
    lines: [] as TranscriptLine[],
    hits: [] as { id: string; at: number; excerpt: string }[],
    history: [] as unknown[],
    send: vi.fn(),
    anchors: [] as unknown[],
    more: false,
    // Páginas devolvidas por âncora (janela real trocada); sem ele, sempre `lines`.
    pager: null as null | ((anchor: unknown) => { items: TranscriptLine[]; next: boolean; previous: boolean }),
    fetching: false,
}))
vi.mock("@/features/campaigns/hooks/useTranscript", () => ({
    useTranscript: () => ({ data: state.status, isError: false }),
    useTranscriptLines: (_c: unknown, _r: unknown, anchor: unknown) => {
        state.anchors.push(anchor)
        const page = state.pager ? state.pager(anchor) : { items: state.lines, next: state.more, previous: false }
        return { data: { pages: [{ items: page.items, next: null, previous: null }] }, isLoading: false, isError: false, isFetching: state.fetching, hasNextPage: page.next, hasPreviousPage: page.previous }
    },
    useTranscriptSearch: (_c: unknown, _r: unknown, term: string) => ({ data: term.trim().length >= 2 ? state.hits : undefined, isFetching: false }),
    useLineHistory: (_c: unknown, _r: unknown, line: string | null) => ({ data: line ? state.history : undefined, isLoading: false }),
    useTranscriptCommand: () => ({ pending: false, send: state.send }),
}))
vi.mock("@/components/ui/glass-window", () => ({ GlassWindow: ({ children }: { children: React.ReactNode }) => children }))

const c = { id: "c", status: "active", me: { id: "m", userId: "u" } } as unknown as Campaign
const r: Detail = {
    id: "s",
    status: "completed",
    startedAt: 0,
    endedAt: 200000,
    duration: 150000,
    audioStatus: "available",
    expiresAt: Date.now() + 600000,
    revision: 2,
    visibility: "campaign",
    owner: true,
    count: 3,
    intervals: [
        { start: 0, end: 100000 },
        { start: 150000, end: 200000 },
    ],
    markers: [],
    people: [
        { id: "a", name: "Ana", color: "#f00", role: "owner", periods: [] },
        { id: "b", name: "Bia", color: "#0f0", role: "player", periods: [] },
    ],
    segments: [{ id: "g", member: "b", start: 160000, end: 165000, gap: true }],
}
const line = (over: Partial<TranscriptLine> & Pick<TranscriptLine, "id" | "member" | "at" | "end" | "text">): TranscriptLine => ({ track: `seg-${over.member}`, character: null, uncertain: [], edited: false, ...over })
const status = (over: Partial<Status> = {}): Status => ({ status: "done", owner: true, revision: 4, total: 3, done: 3, pending: 0, failed: 0, expired: 0, skipped: 0, tracks: 0, candidates: [{ kind: "narration", label: "Narração" }, { kind: "npc", id: "n1", label: "Taverneiro" }], agent: { available: true, reason: null }, ...over })

beforeEach(() => {
    state.send.mockReset()
    state.status = status()
    state.lines = [
        line({ id: "1", member: "a", at: 1000, end: 4000, text: "O vento sopra na taverna.", suggestion: { kind: "npc", id: "n1", label: "Taverneiro", confidence: 0.8 }, revision: 1, machineText: "O vento sopra na taverna." }),
        line({ id: "2", member: "b", at: 2000, end: 5000, text: "Ação rápida!", character: { kind: "character", label: "Garrick" }, uncertain: ["eco"], revision: 3 }),
        line({ id: "3", member: "a", at: 60000, end: 62000, text: "Rolem iniciativa.", character: { kind: "narration", label: "Narração" }, revision: 1, edited: true }),
    ]
    state.hits = []
    state.history = []
    state.anchors = []
    state.more = false
    state.pager = null
    state.fetching = false
})

it("mostra horário, falante, personagem, selos, falas simultâneas e divisores", () => {
    render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    expect(screen.getByRole("status").textContent).toBe("Transcrição concluída")
    const group = screen.getByRole("group", { name: "Falas simultâneas" })
    expect(within(group).getAllByRole("article")).toHaveLength(2)
    expect(screen.getByText("Sugestão: Taverneiro · incerta")).toBeTruthy()
    expect(screen.getByText("como Garrick")).toBeTruthy()
    expect(screen.getByText("Narração", { selector: "span" })).toBeTruthy()
    expect(screen.getByText(/incerta · Possível eco/)).toBeTruthy()
    expect(screen.getByText("corrigida")).toBeTruthy()
    expect(screen.getAllByText("00:00:01").length).toBeGreaterThan(0)
    const separators = screen.getAllByRole("separator").map((s) => s.textContent)
    expect(separators).toEqual(["Silêncio · 55 s", "Gravação pausada · 50 s", "Lacuna · áudio de Bia indisponível 00:02:40–00:02:45"])
})

it("busca sem acento, destaca e navega entre as ocorrências", () => {
    state.hits = [
        { id: "2", at: 2000, excerpt: "Ação rápida!" },
        { id: "3", at: 60000, excerpt: "Rolem iniciativa." },
    ]
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Buscar na transcrição"), { target: { value: "acao" } })
    expect(screen.getByText("Ação", { selector: "mark" })).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Próxima ocorrência"))
    expect(screen.getByText("1 de 2")).toBeTruthy()
    expect(document.getElementById("line-2")!.className).toContain("ring-1")
    fireEvent.click(screen.getByLabelText("Próxima ocorrência"))
    expect(screen.getByText("2 de 2")).toBeTruthy()
    expect(scroll).toHaveBeenCalled()
})

it("▶ pede o trecho ao player (só a faixa de origem nas falas simultâneas) e fica desabilitado sem áudio", () => {
    // O mestre corrigiu o falante da linha 2 para Ana, mas o áudio saiu do microfone de Bia.
    state.lines[1] = { ...state.lines[1]!, member: "a", machineMember: "b", track: "seg-b" }
    const onPlay = vi.fn()
    const v = render(<Transcript c={c} r={r} time={0} onPlay={onPlay} />)
    fireEvent.click(within(document.getElementById("line-2")!).getByLabelText("Ouvir trecho"))
    expect(onPlay).toHaveBeenCalledWith(expect.objectContaining({ at: 2000, until: 5300, solo: "seg-b" }))
    fireEvent.click(within(document.getElementById("line-3")!).getByLabelText("Ouvir trecho"))
    expect(onPlay.mock.calls[1]![0]).toMatchObject({ at: 60000, solo: undefined })
    v.rerender(<Transcript c={c} r={{ ...r, audioStatus: "expired" }} time={0} onPlay={onPlay} />)
    expect(screen.getByText(/Mídia indisponível: áudio expirado\/excluído/)).toBeTruthy()
    for (const button of screen.getAllByLabelText("Ouvir trecho")) expect((button as HTMLButtonElement).disabled).toBe(true)
})

it("destaca a linha ativa pelo tempo do player", () => {
    const v = render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    expect(document.querySelector("[aria-current]")).toBeNull()
    v.rerender(<Transcript c={c} r={r} time={61000} onPlay={vi.fn()} />)
    expect(document.querySelector("[aria-current]")!.getAttribute("data-line")).toBe("3")
})

it("acompanha a reprodução além das falas carregadas pedindo a janela do horário", () => {
    state.more = true
    const v = render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    expect(state.anchors.at(-1)).toBeNull()
    // Salto no player para depois da última fala carregada.
    v.rerender(<Transcript c={c} r={r} time={150000} onPlay={vi.fn()} />)
    expect(state.anchors.at(-1)).toEqual({ at: 150000 })
})

it("depois de ir a uma ocorrência, o salto no player abre a janela do horário sem voltar à ocorrência", () => {
    const HOUR = 3600000
    const long: Detail = { ...r, endedAt: 4 * HOUR, intervals: [{ start: 0, end: 4 * HOUR }], segments: [] }
    const start = [line({ id: "s1", member: "a", at: 1000, end: 3000, text: "Início." })],
        found = [line({ id: "x", member: "a", at: HOUR, end: HOUR + 2000, text: "O dragão." })],
        later = [line({ id: "y", member: "b", at: 3 * HOUR, end: 3 * HOUR + 2000, text: "Terceira hora." })]
    state.pager = (anchor) => {
        const a = anchor as { line?: string; at?: number } | null
        if (a?.line === "x") return { items: found, next: true, previous: true }
        if (a?.at !== undefined) return { items: later, next: true, previous: true }
        return { items: start, next: true, previous: false }
    }
    state.hits = [{ id: "x", at: HOUR, excerpt: "O dragão." }]
    Element.prototype.scrollIntoView = vi.fn()
    const v = render(<Transcript c={c} r={long} time={0} onPlay={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Buscar na transcrição"), { target: { value: "dragao" } })
    fireEvent.click(screen.getByLabelText("Próxima ocorrência"))
    expect(state.anchors.at(-1)).toEqual({ line: "x" })
    expect(document.getElementById("line-x")).toBeTruthy()
    // O jogador arrasta o player até a terceira hora e para.
    v.rerender(<Transcript c={c} r={long} time={3 * HOUR + 500} onPlay={vi.fn()} />)
    v.rerender(<Transcript c={c} r={long} time={3 * HOUR + 500} onPlay={vi.fn()} />)
    expect(state.anchors.at(-1)).toEqual({ at: 3 * HOUR + 500 })
    expect(document.getElementById("line-y")).toBeTruthy()
    expect(document.getElementById("line-x")).toBeNull()
})

it("apagar a busca enquanto uma página carrega cancela o salto pendente para a ocorrência", () => {
    const HOUR = 3600000
    const long: Detail = { ...r, endedAt: 4 * HOUR, intervals: [{ start: 0, end: 4 * HOUR }], segments: [] }
    const start = [line({ id: "s1", member: "a", at: 1000, end: 3000, text: "Início." })],
        found = [line({ id: "x", member: "a", at: HOUR, end: HOUR + 2000, text: "O dragão." })]
    state.pager = (anchor) => ((anchor as { line?: string } | null)?.line === "x" ? { items: found, next: true, previous: true } : { items: start, next: true, previous: false })
    state.hits = [{ id: "x", at: HOUR, excerpt: "O dragão." }]
    Element.prototype.scrollIntoView = vi.fn()
    // Mais uma página está chegando quando o jogador escolhe a ocorrência fora da janela.
    state.fetching = true
    const v = render(<Transcript c={c} r={long} time={0} onPlay={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Buscar na transcrição"), { target: { value: "dragao" } })
    fireEvent.click(screen.getByLabelText("Próxima ocorrência"))
    expect(state.anchors).not.toContainEqual({ line: "x" })
    // Apaga o termo antes de a página chegar; depois a requisição termina.
    fireEvent.change(screen.getByLabelText("Buscar na transcrição"), { target: { value: "" } })
    state.fetching = false
    v.rerender(<Transcript c={c} r={long} time={0} onPlay={vi.fn()} />)
    v.rerender(<Transcript c={c} r={long} time={0} onPlay={vi.fn()} />)
    expect(state.anchors).not.toContainEqual({ line: "x" })
    expect(document.getElementById("line-s1")).toBeTruthy()
})

it("fala longa que começou na página anterior não vira silêncio", () => {
    const wide: Detail = { ...r, endedAt: 400000, intervals: [{ start: 0, end: 400000 }], segments: [] }
    // A janela começa numa fala curta de Bia; a fala longa de Ana (iniciada um segundo antes) ficou na página anterior.
    state.pager = () => ({
        items: [line({ id: "b1", member: "b", at: 100000, end: 101000, text: "Sim." }), line({ id: "a2", member: "a", at: 136000, end: 138000, text: "E então?" })],
        next: false,
        previous: true,
    })
    render(<Transcript c={c} r={wide} time={0} onPlay={vi.fn()} />)
    expect(screen.queryAllByRole("separator").map((s) => s.textContent)).toEqual([])
})

it("sem acompanhar a reprodução, o salto no player não troca a janela", () => {
    state.more = true
    const v = render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    fireEvent.click(screen.getByText("Acompanhar reprodução"))
    v.rerender(<Transcript c={c} r={r} time={150000} onPlay={vi.fn()} />)
    expect(state.anchors.every((a) => a === null)).toBe(true)
})

it("uma atualização com o editor aberto não reenvia campos antigos nem troca a revisão", () => {
    const v = render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    fireEvent.click(within(document.getElementById("line-2")!).getByText("Corrigir"))
    // Outra aba corrigiu o personagem: a query traz a linha nova enquanto o editor está aberto.
    state.lines[1] = { ...state.lines[1]!, character: { kind: "narration", label: "Narração" }, revision: 4, edited: true }
    state.lines = [...state.lines]
    v.rerender(<Transcript c={c} r={r} time={1} onPlay={vi.fn()} />)
    expect(within(document.getElementById("line-2")!).getByText("Narração", { selector: "span" })).toBeTruthy()
    const article = document.getElementById("line-2")!
    fireEvent.change(within(article).getByLabelText("Texto da fala"), { target: { value: "Ação lenta!" } })
    fireEvent.click(within(article).getByText("Salvar correção"))
    // Só o texto e a revisão da abertura: o servidor recusa por conflito em vez de desfazer a outra correção.
    expect(state.send).toHaveBeenCalledWith("/lines/2", "PATCH", { revision: 3, text: "Ação lenta!" }, expect.any(Function))
})

it("o dono corrige o texto com a revisão da linha e vê o histórico", () => {
    state.history = [{ id: "h", at: 0, actor: "Mestre", changes: [{ field: "text", before: "Rolem iniciativa", after: "Rolem iniciativa." }] }]
    render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    const article = document.getElementById("line-2")!
    fireEvent.click(within(article).getByText("Corrigir"))
    fireEvent.change(within(article).getByLabelText("Texto da fala"), { target: { value: "Ação lenta!" } })
    fireEvent.click(within(article).getByText("Salvar correção"))
    expect(state.send).toHaveBeenCalledWith("/lines/2", "PATCH", { revision: 3, text: "Ação lenta!" }, expect.any(Function))
    fireEvent.click(within(document.getElementById("line-3")!).getByText("Histórico"))
    expect(screen.getByText("Texto: Rolem iniciativa → Rolem iniciativa.")).toBeTruthy()
})

it("o dono confirma sugestões só das linhas selecionadas e tenta de novo os trechos com falha", () => {
    state.status = status({ status: "partial", failed: 2, done: 1, failures: [{ code: "provider", count: 2 }] })
    render(<Transcript c={c} r={r} time={0} onPlay={vi.fn()} />)
    expect(screen.getByRole("status").textContent).toBe("Concluída com falhas · 2 trechos")
    expect(screen.getByText("Falha do provedor de IA: 2")).toBeTruthy()
    fireEvent.click(within(document.getElementById("line-1")!).getByLabelText("Selecionar fala"))
    fireEvent.click(screen.getByText("Confirmar sugestões"))
    expect(state.send).toHaveBeenCalledWith("/lines/attribution", "POST", { lines: [{ id: "1", revision: 1 }], confirm: true }, expect.any(Function))
    fireEvent.click(screen.getByText("Tentar de novo"))
    expect(state.send).toHaveBeenCalledWith("/retry", "POST", { revision: 4 })
})

it("o jogador não vê controles de edição nem códigos de falha", () => {
    state.status = status({ owner: false, status: "partial", failures: undefined, candidates: undefined, agent: undefined, message: "Parte da transcrição não pôde ser gerada. O mestre pode tentar de novo." })
    state.lines = state.lines.map(({ suggestion: _s, revision: _r, machineText: _m, ...rest }) => rest)
    render(<Transcript c={c} r={{ ...r, owner: false }} time={0} onPlay={vi.fn()} />)
    expect(screen.queryByText("Corrigir")).toBeNull()
    expect(screen.queryByText("Histórico")).toBeNull()
    expect(screen.queryByLabelText("Selecionar fala")).toBeNull()
    expect(screen.queryByText("Tentar de novo")).toBeNull()
    expect(screen.queryByText("Somente incertas")).toBeNull()
    expect(screen.queryByText(/Sugestão/)).toBeNull()
    expect(screen.getByText(/O mestre pode tentar de novo/)).toBeTruthy()
})

it("destaca sem distinção de acento preservando o texto original", () => {
    render(<p>{highlight("Ação e acao", "ACAO")}</p>)
    expect(screen.getAllByText(/a[cç][aã]o/i, { selector: "mark" }).map((m) => m.textContent)).toEqual(["Ação", "acao"])
})
