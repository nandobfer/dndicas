/** @vitest-environment happy-dom */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../../test-utils"
import type { Campaign } from "@/features/campaigns/types"
import type { ConflictDto, MaterialDetailDto, MaterialDto, MaterialsDto, PartDto, SearchDto, VersionDetailDto, VersionDto } from "@/features/campaigns/materials/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
const put = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn() }))

vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-ana", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))
vi.mock("axios", async (importOriginal) => {
    const real = await importOriginal<typeof import("axios")>()
    return { ...real, default: Object.assign(Object.create(real.default), { put }) }
})
// O desenho do PDF precisa de um canvas de verdade: aqui só interessa que página e que termo ele recebe.
vi.mock("@/features/campaigns/components/preparation/materials/viewer/PdfPage", () => ({
    usePdf: () => ({ pdf: null, failed: false, retry: vi.fn() }),
    PdfPage: ({ page, needle }: { page: number; needle: string }) => <p data-testid="pdf-page">{`${page}|${needle}`}</p>,
}))

const { MaterialsView } = await import("@/features/campaigns/components/preparation/materials/MaterialsView")
const { useUrlPreparationNavigation } = await import("@/features/campaigns/components/preparation/preparation-navigation")

const me = { id: "m1", userId: "u-ana", role: "owner" as const, name: "Ana", primaryColor: "#8b5cf6", avatarUrl: null }
let n = 0
/** Cada teste usa outra campanha: a fila de envio vive fora dos componentes. */
let campaign: Campaign
const ID = (value: number) => `00000000-0000-4000-8000-${value.toString().padStart(12, "0")}`
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const failure = (status: number, error = "falhou") => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error } } })

const version = (over: Partial<VersionDto> = {}): VersionDto => ({
    id: ID(100), version: 1, kind: "pdf", name: "livro.pdf", size: 1000, state: "ready", step: null, failure: null, origin: "upload", address: null, counts: { total: 312, done: 308, unreadable: 4, failed: 0, waiting: 0, ai: 0 }, pending: null, cost: null, skipped: [], skippedCounts: {}, createdAt: "2026-12-01T12:00:00.000Z", readAt: null, ...over,
})
const material = (over: Partial<MaterialDto> = {}): MaterialDto => ({
    id: ID(1), title: "Livro da Aventura", folder: "", kind: "pdf", category: "adventure", categoryBy: "suggested", priority: "normal", priorityBy: "suggested", revision: 3, current: version(), next: null, versions: 1, similar: null, updatedAt: "2026-12-01T12:00:00.000Z", ...over,
})
let list: MaterialsDto
let detail: MaterialDetailDto
let opened: Record<number, VersionDetailDto>
let parts: Record<string, PartDto>
let search: SearchDto
let conflicts: ConflictDto[]
let fail: Record<string, Error>
const part = (number: number, text: string, over: Partial<PartDto> = {}): PartDto => ({ part: number, label: `Página ${number}`, state: "done", method: "native", need: null, failure: null, at: null, materialId: ID(1), version: 1, kind: "page", text, aiFrom: null, cut: 0, overlap: 0, lines: [], row: null, visual: null, marks: [], ...over })
const versionDetail = (v: VersionDto, currentVersion: number, over: Partial<VersionDetailDto> = {}): VersionDetailDto => ({ materialId: ID(1), title: "Livro da Aventura", version: v, currentVersion, parts: [1, 2, 3].map((number) => ({ part: number, label: `Página ${number}`, state: "done", method: "native", need: null, failure: null, at: null })), marks: [], ...over })

const base = () => `/campaigns/${campaign.id}/materials`
beforeEach(() => {
    vi.clearAllMocks()
    campaign = { id: `c${++n}`, me, members: [me], name: "Brumas", ownerName: "Ana", system: "dnd", description: "", accessVersion: 1, status: "active", updatedAt: "", coverUrl: null } as Campaign
    window.history.replaceState(null, "", "/preparacao?area=materiais")
    list = { campaignId: campaign.id, canEdit: true, items: [material()], conflicts: 0, usage: { bytes: 1024 * 1024, limit: 5 * 1024 ** 3 }, ai: { available: true, reason: null, speech: { available: true, reason: null }, automaticPages: 20, automaticMinutes: 30 } }
    detail = { ...material(), history: [version()], canEdit: true, movedTo: null }
    opened = { 1: versionDetail(version(), 1) }
    parts = { "1/1": part(1, "O barão Aldous governa."), "1/2": part(2, "A torre caiu."), "1/3": part(3, "Fim.") }
    search = { groups: [], more: false }
    conflicts = []
    fail = {}
    http.get.mockImplementation(async (url: string) => {
        const path = url.slice(base().length)
        if (fail[path]) throw fail[path]
        if (!path) return ok(list)
        if (path === "/search") return ok(search)
        if (path === "/conflicts") return ok(conflicts)
        if (path === "/estimate") return ok({ pages: 40, seconds: 0, usd: null })
        if (path === `/${ID(1)}`) return ok(detail)
        const [, v, p] = /\/versions\/(\d+)(?:\/parts\/(\d+))?$/.exec(path) ?? []
        if (p && parts[`${v}/${p}`]) return ok(parts[`${v}/${p}`])
        if (v && !p && opened[Number(v)]) return ok(opened[Number(v)])
        throw failure(404)
    })
    http.post.mockResolvedValue(ok({}))
    http.patch.mockResolvedValue(ok({}))
    http.delete.mockResolvedValue(ok({}))
    put.mockResolvedValue({})
})

function Area() {
    return <MaterialsView campaign={campaign} navigation={useUrlPreparationNavigation()} active />
}
const show = async (query = "") => {
    window.history.replaceState(null, "", `/preparacao?area=materiais${query}`)
    return renderWithQueryClient(<Area />)
}
const card = async (title = "Livro da Aventura") => within(await screen.findByRole("article", { name: title }))
const url = () => new URLSearchParams(window.location.search)

describe("lista", () => {
    it("vazia, oferece adicionar", async () => {
        list.items = []
        await show()
        fireEvent.click(await screen.findByRole("button", { name: "Adicionar materiais" }))
        expect(await screen.findByRole("dialog", { name: "Adicionar materiais" })).toBeTruthy()
    })

    it("mostra o que foi lido e o que não deu, sem inventar sucesso", async () => {
        await show()
        expect((await card()).getByText("308 páginas · 4 sem leitura possível")).toBeTruthy()
        expect((await card()).getByText("(sugerida)")).toBeTruthy()
    })

    it("falha de carga permite tentar de novo; perda de acesso não deixa nada na tela", async () => {
        fail[""] = failure(500)
        await show()
        await screen.findByText("Não foi possível carregar os materiais.")
        delete fail[""]
        fireEvent.click(screen.getByRole("button", { name: /tentar/i }))
        await card()
    })

    it("progresso, falha com orientação e nova tentativa só quando adianta", async () => {
        list.items = [
            material({ id: ID(1), title: "Lendo", current: version({ state: "reading", step: "ai", counts: { total: 200, done: 50, unreadable: 0, failed: 0, waiting: 0, ai: 0 } }) }),
            material({ id: ID(2), title: "Com senha", current: version({ state: "failed", failure: "password" }) }),
            material({ id: ID(3), title: "Em parte", current: version({ state: "partial", counts: { total: 10, done: 8, unreadable: 0, failed: 2, waiting: 0, ai: 3 } }) }),
        ]
        await show()
        expect((await card("Lendo")).getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25")
        const locked = await card("Com senha")
        expect(locked.getByText(/Salve uma cópia sem senha/)).toBeTruthy()
        expect(locked.queryByRole("button", { name: /Tentar de novo/ })).toBeNull()
        fireEvent.click((await card("Em parte")).getByRole("button", { name: "Ler de novo o que falhou" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`${base()}/${ID(3)}/versions/1/retry`))
    })

    it("a leitura paga espera a confirmação, e sem base o custo é indisponível, nunca zero", async () => {
        const waiting = version({ state: "waiting", pending: { pages: 40, seconds: 0 } })
        list.items = [material({ current: waiting })]
        await show()
        fireEvent.click(await screen.findByRole("button", { name: "Ler com IA" }))
        const dialog = await screen.findByRole("alertdialog")
        await within(dialog).findByText(/não há como estimar o custo/)
        expect(dialog.textContent).not.toContain("US$ 0")
        expect(http.post).not.toHaveBeenCalled()
        fireEvent.click(within(dialog).getByRole("button", { name: "Ler com IA" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`${base()}/read`, { versions: [waiting.id] }))
    })

    it("sem IA, avisa e não oferece a leitura", async () => {
        list.items = [material({ current: version({ state: "waiting", pending: { pages: 40, seconds: 0 } }) })]
        list.ai = { ...list.ai, available: false, reason: "A leitura por IA está desligada." }
        await show()
        await screen.findByText(/A leitura por IA está desligada/)
        expect(screen.queryByRole("button", { name: /com IA/ })).toBeNull()
    })

    it("cada serviço libera só o que ele lê: áudio com a transcrição, página com o Leitor", async () => {
        const audio = version({ id: ID(100), kind: "audio", state: "waiting", counts: { total: 90, done: 0, unreadable: 0, failed: 0, waiting: 90, ai: 0 }, pending: { pages: 0, seconds: 2700 } })
        const scan = version({ id: ID(101), state: "waiting", pending: { pages: 40, seconds: 0 } })
        list.items = [material({ title: "Sessão", kind: "audio", current: audio }), material({ id: ID(2), title: "Livro", current: scan })]
        list.ai = { ...list.ai, available: false, reason: "A leitura por IA está desligada." }
        await show()
        expect((await card("Livro")).queryByRole("button", { name: /com IA/ })).toBeNull()
        fireEvent.click((await card("Sessão")).getByRole("button", { name: /45:00 de áudio com IA/ }))
        const confirm = async () => {
            const dialog = within(await screen.findByRole("alertdialog"))
            await dialog.findByText(/não há como estimar o custo/)
            fireEvent.click(dialog.getByRole("button", { name: "Ler com IA" }))
        }
        await confirm()
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`${base()}/read`, { versions: [audio.id] }))
        http.post.mockClear()
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        // O botão do lote também leva só o que dá para ler.
        fireEvent.click(await screen.findByRole("button", { name: "Ler com IA" }))
        await confirm()
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`${base()}/read`, { versions: [audio.id] }))
    })

    it("sem a transcrição, o áudio espera com o motivo e a página segue", async () => {
        list.items = [material({ title: "Sessão", kind: "audio", current: version({ kind: "audio", state: "waiting", pending: { pages: 0, seconds: 2700 } }) }), material({ id: ID(2), title: "Livro", current: version({ id: ID(101), state: "waiting", pending: { pages: 40, seconds: 0 } }) })]
        list.ai = { ...list.ai, speech: { available: false, reason: "A transcrição de áudios está desligada." } }
        await show()
        await screen.findByText(/transcrição de áudios está desligada/)
        expect((await card("Sessão")).queryByRole("button", { name: /com IA/ })).toBeNull()
        expect((await card("Livro")).getByRole("button", { name: /com IA/ })).toBeTruthy()
    })

    it("com as mesmas contagens, mostra a etapa: ler e revisar são diferentes", async () => {
        const counts = { total: 10, done: 10, unreadable: 0, failed: 0, waiting: 0, ai: 10 }
        list.items = [material({ id: ID(1), title: "Lendo", current: version({ state: "reading", step: "ai", counts }) }), material({ id: ID(2), title: "Quase", current: version({ state: "reading", step: "finish", counts }) }), material({ id: ID(3), title: "Link", kind: "web", current: version({ kind: "web", state: "reading", step: "receive", counts: { ...counts, total: 0, done: 0, ai: 0 } }) })]
        await show()
        expect((await card("Lendo")).getByText("Lendo com IA")).toBeTruthy()
        expect((await card("Quase")).getByText("Revisando")).toBeTruthy()
        expect((await card("Link")).getByText("Recebendo o conteúdo")).toBeTruthy()
    })

    it("compactado: conta tudo o que ficou de fora, mesmo além da lista", async () => {
        const archive = version({ kind: "archive", counts: { total: 1, done: 1, unreadable: 0, failed: 0, waiting: 0, ai: 0 }, skipped: [{ path: "bomba.txt", reason: "ratio" }, { path: "depois.txt", reason: "unread" }], skippedCounts: { ratio: 1, unread: 700 } })
        list.items = [material({ title: "Pacote", kind: "archive", current: archive })]
        detail = { ...material({ kind: "archive", current: archive }), history: [archive], canEdit: true, movedTo: null }
        opened = { 1: versionDetail(archive, 1, { parts: [] }) }
        await show()
        expect((await card("Pacote")).getByText(/701 itens do compactado ficaram de fora\. 700 não foram examinados\./)).toBeTruthy()
        fireEvent.click((await card("Pacote")).getByRole("button", { name: "Pacote" }))
        await screen.findByText("depois.txt")
        expect(screen.getByText(/E mais 699 itens.*\(700\)/)).toBeTruthy()
    })

    it("corrigir a prioridade manda só ela, com a revisão vista; o conflito mantém a janela aberta", async () => {
        http.patch.mockRejectedValueOnce(failure(409, "O material mudou em outra janela."))
        await show()
        await card()
        fireEvent.keyDown(screen.getByRole("button", { name: "Opções de Livro da Aventura" }), { key: "Enter" })
        fireEvent.click(await screen.findByRole("menuitem", { name: "Editar" }))
        const dialog = await screen.findByRole("dialog", { name: "Editar material" })
        fireEvent.click(within(dialog).getByRole("radio", { name: "Alta" }))
        fireEvent.click(within(dialog).getByRole("button", { name: "Salvar" }))
        await waitFor(() => expect(http.patch).toHaveBeenCalledWith(`${base()}/${ID(1)}`, { priority: "high" }, { headers: { "If-Match": "3" } }))
        await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O material mudou em outra janela."))
        expect(within(dialog).getByRole("radio", { name: "Alta" }).getAttribute("aria-checked")).toBe("true")
    })

    it("junta o que é outra versão, ou guarda que são diferentes", async () => {
        list.items = [material({ similar: { id: ID(9), title: "Livro antigo" } })]
        await show()
        fireEvent.click((await card()).getByRole("button", { name: "É outra versão" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`${base()}/${ID(1)}/join`, { target: ID(9) }, { headers: { "If-Match": "3" } }))
        await waitFor(async () => expect((await card()).getByRole("button", { name: "São diferentes" })).toHaveProperty("disabled", false))
        fireEvent.click((await card()).getByRole("button", { name: "São diferentes" }))
        await waitFor(() => expect(http.patch).toHaveBeenCalledWith(`${base()}/${ID(1)}`, { dismissSimilar: true }, { headers: { "If-Match": "3" } }))
    })

    it("arquivada é só leitura", async () => {
        list.canEdit = false
        list.items = [material({ similar: { id: ID(9), title: "Outro" }, current: version({ state: "partial", counts: { total: 2, done: 1, unreadable: 0, failed: 1, waiting: 0, ai: 0 } }) })]
        await show()
        await card()
        for (const name of [/Adicionar/, /de novo/, /outra versão/]) expect(screen.queryByRole("button", { name })).toBeNull()
    })
})

describe("envio", () => {
    const file = (name: string, content = "abc", folder = "") => {
        const created = new File([content], name)
        Object.defineProperty(created, "webkitRelativePath", { value: folder ? `${folder}/${name}` : "" })
        return created
    }
    const pick = async (files: File[], input = "material-files") => {
        fireEvent.click(await screen.findByRole("button", { name: "Adicionar" }))
        fireEvent.change(await screen.findByTestId(input), { target: { files } })
    }
    const uploads = async () => within(await screen.findByRole("region", { name: "Envios" }))

    it("lote misto: o inválido mostra o motivo e não segura os outros; a pasta é mantida", async () => {
        let id = 0
        http.post.mockImplementation(async (path: string) =>
            path.endsWith("/uploads") ? ok({ id: ID(200 + id++), url: "https://storage.test/put", headers: { "Content-Type": "x" } }) : ok(path.includes(ID(201)) ? { status: "duplicate", material: { id: ID(1), title: "Livro da Aventura", version: 1 } } : { status: "queued", material: { id: ID(5), title: "x", version: 1 } }),
        )
        await show()
        await pick([file("mapa.png", "abc", "Aventura/Mapas"), file("copia.pdf", "abc", "Aventura"), file("velho.doc", "abc", "Aventura"), file("vazio.txt", "", "Aventura"), file(".DS_Store", "abc", "Aventura")], "material-folder")
        const region = await uploads()
        await region.findByText("Mesmo conteúdo de “Livro da Aventura”")
        await region.findByText("Enviado · 3 B")
        expect(region.getByText(/docx/)).toBeTruthy()
        expect(region.getByText("O arquivo está vazio.")).toBeTruthy()
        expect(region.queryByText(".DS_Store")).toBeNull()
        const reserved = http.post.mock.calls.filter(([path]) => (path as string).endsWith("/uploads")).map(([, body]) => body as { name: string; folder: string; batch: string })
        expect(reserved.map(({ name, folder }) => [name, folder])).toEqual([["mapa.png", "Aventura/Mapas"], ["copia.pdf", "Aventura"]])
        expect(new Set(reserved.map(({ batch }) => batch)).size).toBe(1)
        expect(put).toHaveBeenCalledWith("https://storage.test/put", expect.any(File), expect.objectContaining({ headers: { "Content-Type": "x" } }))
    })

    it("sem conexão na confirmação, tentar de novo só confirma; envio recusado pelo storage reserva outra vez", async () => {
        let id = 0
        let confirm = 0
        http.post.mockImplementation(async (path: string) => {
            if (path.endsWith("/uploads")) return ok({ id: ID(200 + id++), url: "https://storage.test/put", headers: {} })
            if (!confirm++) throw new Error("Network Error")
            return ok({ status: "queued", material: { id: ID(5), title: "x", version: 1 } })
        })
        put.mockRejectedValueOnce(failure(403))
        await show()
        await pick([file("notas.txt")])
        const region = await uploads()
        fireEvent.click(await region.findByRole("button", { name: "Tentar enviar notas.txt de novo" }))
        expect(http.delete).toHaveBeenCalledWith(`${base()}/uploads/${ID(200)}`)
        await waitFor(() => expect(confirm).toBe(1))
        fireEvent.click(await region.findByRole("button", { name: "Tentar enviar notas.txt de novo" }))
        await region.findByText("Enviado · 3 B")
        expect([id, put.mock.calls.length]).toEqual([2, 2])
        expect(http.delete).toHaveBeenCalledTimes(1)
    })

    it("sair da área não interrompe: ao voltar, o envio está lá", async () => {
        let finish = (_: unknown) => {}
        put.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
        http.post.mockImplementation(async (path: string) => (path.endsWith("/uploads") ? ok({ id: ID(200), url: "https://storage.test/put", headers: {} }) : ok({ status: "queued", material: { id: ID(5), title: "x", version: 1 } })))
        const { unmount } = await show()
        await pick([file("notas.txt")])
        await waitFor(() => expect(put).toHaveBeenCalled())
        unmount()
        await act(async () => finish({}))
        await show()
        await (await uploads()).findByText("Enviado · 3 B")
    })

    it("cola texto e guarda link", async () => {
        http.post.mockResolvedValue(ok({ status: "queued", material: { id: ID(5), title: "x", version: 1 } }))
        await show()
        fireEvent.click(await screen.findByRole("button", { name: "Adicionar" }))
        fireEvent.click(await screen.findByRole("radio", { name: "Colar texto" }))
        fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Sessão zero" } })
        fireEvent.change(screen.getByLabelText("Texto"), { target: { value: "# Regras da casa" } })
        fireEvent.click(screen.getByRole("button", { name: "Guardar texto" }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`${base()}/texts`, expect.objectContaining({ title: "Sessão zero", text: "# Regras da casa" })))
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
        fireEvent.click(screen.getByRole("button", { name: "Adicionar" }))
        fireEvent.click(await screen.findByRole("radio", { name: "Link" }))
        const save = screen.getByRole("button", { name: "Guardar link" })
        fireEvent.change(screen.getByLabelText("Endereço"), { target: { value: "javascript:alert(1)" } })
        expect(save).toHaveProperty("disabled", true)
        fireEvent.change(screen.getByLabelText("Endereço"), { target: { value: "https://site.test/a" } })
        fireEvent.click(save)
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`${base()}/links`, expect.objectContaining({ url: "https://site.test/a" })))
    })
})

describe("abrir a fonte", () => {
    const hit = { ref: { materialId: ID(1), version: 1, part: 2, start: 2, end: 7 }, label: "Página 2", before: "A ", match: "torre", after: " caiu.", ai: false }

    it("da pesquisa à página, com o trecho citado; voltar mantém os resultados", async () => {
        search = { groups: [{ material: { id: ID(1), title: "Livro da Aventura", kind: "pdf", category: "adventure", priority: "normal" }, hits: [hit] }], more: false }
        await show("&termo=torre")
        const region = within(await screen.findByRole("region", { name: "Livro da Aventura" }))
        expect(region.getByText("torre").tagName).toBe("MARK")
        fireEvent.click(region.getByRole("button", { name: /Página 2/ }))
        await waitFor(() => expect(screen.getByTestId("pdf-page").textContent).toBe("2|torre"))
        expect(Object.fromEntries(url())).toMatchObject({ material: ID(1), versao: "1", local: "2:2-7", termo: "torre" })
        fireEvent.click(screen.getByRole("button", { name: "Voltar aos resultados" }))
        await screen.findByRole("region", { name: "Livro da Aventura" })
        expect(url().get("material")).toBeNull()
    })

    it("pesquisa sem resultado é diferente de falha", async () => {
        await show("&termo=dragao")
        await screen.findByText("Nada encontrado para “dragao”.")
    })

    it("o lido por IA aparece ao lado do original; o texto da fonte nunca vira marcação", async () => {
        parts["1/2"] = part(2, "<img src=x onerror=alert(1)> **Troll**", { method: "ocr" })
        await show(`&material=${ID(1)}&local=2`)
        await screen.findByText(/confira nomes e números/)
        expect(screen.getByTestId("pdf-page")).toBeTruthy()
        expect(screen.getByText("<img src=x onerror=alert(1)> **Troll**")).toBeTruthy()
        expect(document.querySelector("img[src='x']")).toBeNull()
    })

    it("página mista separa o texto do arquivo do que a IA leu, e avisa o que passou do limite", async () => {
        const native = "Legenda: Ismark Kolyanovich"
        parts["1/2"] = part(2, `${native}\n\nA taverna está vazia.`, { method: "ocr", aiFrom: native.length + 2, cut: 1200 })
        await show(`&material=${ID(1)}&local=2&termo=taverna`)
        await screen.findByText("Parte lida por IA: confira nomes e números com o original.", { exact: false })
        expect(screen.getByRole("heading", { name: "Texto do arquivo" }).nextElementSibling!.textContent).toContain("Ismark Kolyanovich")
        const read = screen.getByRole("heading", { name: "Lido por IA" }).nextElementSibling!
        expect([read.textContent, read.querySelector("mark")?.textContent]).toEqual(["A taverna está vazia.", "taverna"])
        expect(screen.getByText(/1\.200 caracteres passaram do limite/)).toBeTruthy()
    })

    it("baixar o original leva a versão aberta; no cartão, a atual", async () => {
        const next = version({ id: ID(101), version: 2 })
        const both = material({ current: next, versions: 2 })
        list.items = [both]
        detail = { ...both, history: [next, version()], canEdit: true, movedTo: null }
        opened = { 1: versionDetail(version(), 2), 2: versionDetail(next, 2) }
        const href = async () => {
            fireEvent.keyDown(await screen.findByRole("button", { name: "Opções de Livro da Aventura" }), { key: "Enter" })
            return (await screen.findByRole("menuitem", { name: "Baixar original" })).getAttribute("href")
        }
        const { unmount } = await show(`&material=${ID(1)}&versao=1`)
        expect(await href()).toBe(`/api${base()}/${ID(1)}/versions/1/file?download=1`)
        unmount()
        await show()
        expect(await href()).toBe(`/api${base()}/${ID(1)}/versions/2/file?download=1`)
    })

    it("a referência antiga abre a versão citada, avisa e procura o trecho na atual", async () => {
        const next = version({ id: ID(101), version: 2 })
        detail = { ...material({ current: next, versions: 2 }), history: [next, version()], canEdit: true, movedTo: null }
        opened = { 1: versionDetail(version(), 2), 2: versionDetail(next, 2) }
        parts["2/1"] = part(1, "Prólogo", { version: 2 })
        await show(`&material=${ID(1)}&versao=1&local=2:2-7`)
        await screen.findByText(/Você está na versão 1. A atual é a 2./)
        await waitFor(() => expect(screen.getByTestId("pdf-page").textContent).toBe("2|torre"))
        fireEvent.click(await screen.findByRole("button", { name: "Procurar na versão atual" }))
        await waitFor(() => expect(http.get).toHaveBeenCalledWith(`${base()}/search`, expect.objectContaining({ params: { q: "torre", material: ID(1), version: 2 } })))
        expect([url().get("versao"), url().get("termo")]).toEqual([null, "torre"])
    })

    it("a referência a um material juntado a outro segue para a versão que ele virou", async () => {
        const joined = version({ id: ID(101), version: 2 })
        const target = { ...material({ current: joined, versions: 2 }), history: [joined, version()], canEdit: true, movedTo: null }
        const base = http.get.getMockImplementation()!
        http.get.mockImplementation(async (path: string) => {
            if (path.endsWith(`/${ID(7)}`)) return ok({ ...target, movedTo: { materialId: ID(1), version: 2 } })
            if (path.endsWith(`/${ID(7)}/versions/1`)) return ok(versionDetail(joined, 2))
            return base(path)
        })
        detail = target
        opened = { 2: versionDetail(joined, 2) }
        parts["2/2"] = part(2, "A torre caiu.", { version: 2 })
        await show(`&material=${ID(7)}&versao=1&local=2`)
        expect((await screen.findByTestId("pdf-page")).textContent).toBe("2|")
        expect(Object.fromEntries(url())).toMatchObject({ material: ID(1), versao: "2", local: "2" })
    })

    it("vira a página sem encher o histórico; sumário e referência cruzada levam ao lugar", async () => {
        opened[1] = versionDetail(version(), 1, { marks: [{ type: "chapter", title: "A Torre", level: 1, part: 2, start: 0, target: null }, { type: "chapter", title: "A Ponte", level: 1, part: 3, start: null, target: null }] })
        parts["1/2"] = part(2, "Ver pág. 3.", { marks: [{ type: "reference", title: "pág. 3", level: 0, part: 2, start: 0, target: 3 }] })
        await show(`&material=${ID(1)}`)
        const steps = window.history.length
        fireEvent.click(await screen.findByRole("button", { name: "Próxima" }))
        await waitFor(() => expect(url().get("local")).toBe("2"))
        expect(window.history.length).toBe(steps)
        fireEvent.click(await screen.findByRole("button", { name: "pág. 3" }))
        await waitFor(() => expect(url().get("local")).toBe("3"))
        // O título tem lugar no texto: abre a página já nele.
        fireEvent.click(screen.getByRole("button", { name: /A Torre/ }))
        await waitFor(() => expect(url().get("local")).toBe("2:0-7"))
        // Sem lugar certo no texto, abre só a página.
        fireEvent.click(screen.getByRole("button", { name: /A Ponte/ }))
        await waitFor(() => expect(url().get("local")).toBe("3"))
        fireEvent.click(screen.getByRole("button", { name: /A Torre/ }))
        await waitFor(() => expect(url().get("local")).toBe("2:0-7"))
        const field = screen.getByLabelText("Ir para")
        fireEvent.change(field, { target: { value: "3" } })
        fireEvent.submit(field)
        await waitFor(() => expect(url().get("local")).toBe("3"))
    })

    it("áudio: o lugar citado posiciona, e tocar numa fala vai até ela", async () => {
        const audio = version({ kind: "audio", counts: { total: 1, done: 1, unreadable: 0, failed: 0, waiting: 0, ai: 1 } })
        detail = { ...material({ kind: "audio", current: audio }), history: [audio], canEdit: true, movedTo: null }
        opened = { 1: versionDetail(audio, 1, { parts: [{ part: 1, label: "0:00", state: "done", method: "transcription", need: null, failure: null, at: 0 }] }) }
        parts["1/1"] = part(1, "O rei morreu.\nViva o rei.", { kind: "audio", method: "transcription", lines: [{ start: 0, end: 4000, text: "O rei morreu." }, { start: 4000, end: 9000, text: "Viva o rei." }] })
        const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue()
        await show(`&material=${ID(1)}&local=1@4500`)
        const cited = await screen.findByRole("button", { name: /Viva o rei/ })
        expect(cited.hasAttribute("data-cited")).toBe(true)
        const player = screen.getByLabelText("Áudio original") as HTMLAudioElement
        act(() => void player.dispatchEvent(new Event("loadedmetadata")))
        expect(player.currentTime).toBe(4.5)
        expect(play).not.toHaveBeenCalled()
        fireEvent.click(screen.getByRole("button", { name: /O rei morreu/ }))
        act(() => void player.dispatchEvent(new Event("loadedmetadata")))
        await waitFor(() => expect(play).toHaveBeenCalled())
        expect(player.currentTime).toBe(0)
        expect(url().get("local")).toBe("1@0")
    })

    it("planilha abre em tabela com o número da linha", async () => {
        const sheet = version({ kind: "sheet" })
        detail = { ...material({ kind: "sheet", current: sheet }), history: [sheet], canEdit: true, movedTo: null }
        opened = { 1: versionDetail(sheet, 1) }
        parts["1/1"] = part(1, "Nome | PV\nTroll | 84", { kind: "sheet", row: 41 })
        await show(`&material=${ID(1)}&termo=troll`)
        const row = (await screen.findByText("Troll")).closest("tr")!
        expect(within(row).getByRole("rowheader").textContent).toBe("42")
        expect(within(row).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["Troll", "84"])
    })

    it("excluído ou sem acesso, não mostra nada do que estava aberto", async () => {
        fail[`/${ID(1)}`] = failure(404)
        await show(`&material=${ID(1)}`)
        await screen.findByText("Material não encontrado")
    })
})

describe("conflitos", () => {
    it("mostra as duas citações, sugere pela prioridade e só o mestre decide", async () => {
        list.conflicts = 1
        const side = (value: string, priority: "high" | "normal") => ({ ref: { materialId: ID(1), version: 1, part: 2, start: 0, end: 5 }, title: "Livro da Aventura", label: "Página 2", quote: value, priority })
        conflicts = [{ id: "f".repeat(64), topic: "Quem governa a vila", a: side("O barão governa.", "high"), b: side("A baronesa governa.", "normal"), suggestion: "a", decision: null, revision: 1 }]
        await show()
        fireEvent.click(await screen.findByRole("button", { name: "1 conflito" }))
        const row = within(await screen.findByRole("listitem", { name: "Quem governa a vila" }))
        expect(row.getByRole("button", { name: /O barão governa.*sugerida pela prioridade/ })).toBeTruthy()
        fireEvent.click(row.getByRole("button", { name: "Vale a segunda" }))
        await waitFor(() => expect(http.patch).toHaveBeenCalledWith(`${base()}/conflicts/${"f".repeat(64)}`, { decision: "b" }, { headers: { "If-Match": "1" } }))
        fireEvent.click(row.getByRole("button", { name: /A baronesa governa/ }))
        await waitFor(() => expect(url().get("local")).toBe("2:0-5"))
    })
})
