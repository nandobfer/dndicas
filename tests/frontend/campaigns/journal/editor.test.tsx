/** @vitest-environment happy-dom */
import { useState } from "react"
import type { Editor } from "@tiptap/core"
import { NodeSelection } from "@tiptap/pm/state"
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../../test-utils"
import { emptyDetails } from "@/features/campaigns/journal/details"
import type { IdentificationDto } from "@/features/campaigns/structure/dto"
import type { JournalEntryDraftDto, JournalEntryDto, JournalMentionOption, JournalPreviewDto, JournalSummaryDto } from "@/features/campaigns/journal/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const catalog = vi.hoisted(() => vi.fn())

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/campanhas/c1", useSearchParams: () => new URLSearchParams() }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u-mestre", isSignedIn: true, isLoaded: true, can: () => true }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: vi.fn(), releaseChannel: vi.fn() }))
vi.mock("@/lib/api", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/core/utils/unified-search-client", () => ({ searchUnifiedEntitiesOnServer: catalog }))
vi.mock("@/features/campaigns/hooks/useCampaignMedia", () => ({ readMedia: vi.fn(async () => ({ items: [], more: false })) }))

const { toast } = await import("sonner")
const { JournalMarkdownEditor } = await import("@/features/campaigns/components/journal/editor/JournalMarkdownEditor")
const { JournalMasterProvider } = await import("@/features/campaigns/components/journal/JournalMasterProvider")
const { JournalBody } = await import("@/features/campaigns/components/journal/JournalBody")
const { markdownToSlice, sliceToMarkdown } = await import("@/features/campaigns/components/journal/editor/clipboard")
const { useJournalMaster } = await import("@/features/campaigns/components/journal/journal-master")
const { default: _editor } = await import("@/features/campaigns/components/journal/editor/VisualEditor")
void _editor

const ok = <T,>(data: T) => ({ data: { success: true, data } })
const fail = (status = 500) => Object.assign(new Error("falhou"), { response: { status, data: { success: false, error: "falhou" } } })
const ID = (n: number) => n.toString(16).padStart(24, "0")
const [NPC, CITY] = [ID(1), ID(2)]

const summary = { campaignId: "c1", name: "Brumas", color: "#8b5cf6", status: "active", canEdit: true, myMemberId: "m1", members: [], counts: {}, activeQuests: [], state: { scene: "", location: "", situation: "", pendingDecision: "", mentions: [], publishedAt: null } } as unknown as JournalSummaryDto
const option = (id: string, title: string, over: Partial<JournalMentionOption> = {}): JournalMentionOption => ({ id, kind: "npc", title, status: null, portraitUrl: null, alias: null, ...over })
const entry = (id: string, over: Partial<JournalEntryDto>): JournalEntryDto => ({ id, kind: "npc", status: null, title: "", body: "", tags: [], aliases: [], relations: [], attachments: [], subject: null, portraitUrl: null, mentions: [], images: [], details: null, sources: [], timeline: null, publishedAt: null, master: { visibility: { mode: "master", memberIds: [] }, pending: false, happened: false, revision: 1, secretAliases: [], unseen: [], portraitFailed: false }, ...over })
const draft = (id: string, over: Partial<JournalEntryDraftDto>): JournalEntryDraftDto => ({ id, kind: "npc", status: null, title: "", body: "", tags: [], aliases: [], relations: [], attachments: [], subject: null, catalog: null, sources: [], timeline: null, details: emptyDetails(), mentions: [], images: [], mapName: null, monsters: {}, visibility: { mode: "master", memberIds: [] }, revision: 1, pending: false, happened: false, unseen: [], portraitFailed: false, ...over })
const city = { id: CITY, kind: "location" as const, title: "Porto Cinza", status: null, portraitUrl: null }

let options: JournalMentionOption[]

beforeEach(() => {
    vi.clearAllMocks()
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList
    Range.prototype.getBoundingClientRect = () => new DOMRect()
    options = []
    catalog.mockResolvedValue([])
    http.get.mockImplementation(async (url: string) => {
        if (url === "/campaigns/c1/journal/mentions") return ok(options)
        if (url === "/campaigns/c1/journal/subjects") return ok([])
        if (url.endsWith(`/entries/${NPC}/draft`)) return ok(draft(NPC, { title: "Bartolomeu", body: `Mora em [Porto Cinza](#diario:location:${CITY}).`, mentions: [city] }))
        if (url.endsWith(`/entries/${CITY}/draft`)) return ok(draft(CITY, { kind: "location", title: "Porto Cinza", body: "Cidade fria." }))
        if (url.endsWith(`/entries/${CITY}/preview`)) return ok({ entry: entry(CITY, { kind: "location", title: "Porto Cinza", body: "Cidade fria." }), imageUrl: null, lastSeen: null, sheet: null } satisfies JournalPreviewDto)
        if (url.endsWith(`/entries/${CITY}`)) return ok(entry(CITY, { kind: "location", title: "Porto Cinza", body: "Cidade fria." }))
        throw fail()
    })
})

const editorOf = (id: string) => (document.getElementById(id) as HTMLElement & { editor: Editor }).editor
let text = ""
function Field({ initial = "", entryBlocks = false }: { initial?: string; entryBlocks?: boolean | "images" }) {
    const [value, setValue] = useState(initial)
    return <JournalMarkdownEditor campaignId="c1" id="campo" label="Texto" value={value} maxLength={200} entryBlocks={entryBlocks} onChange={(next) => setValue((text = next))} />
}
async function open(initial = "", entryBlocks: boolean | "images" = false) {
    text = initial
    renderWithQueryClient(
        <JournalMasterProvider summary={summary}>
            <Field initial={initial} entryBlocks={entryBlocks} />
        </JournalMasterProvider>,
    )
    await screen.findByRole("textbox", { name: "Texto" })
    const editor = editorOf("campo")
    // `focus()` do Tiptap só age no quadro seguinte: atrasado, chegaria com a lista do `@` aberta e a fecharia.
    act(() => editor.view.focus())
    return editor
}
const type = (editor: Editor, value: string) => act(() => void editor.chain().focus().insertContent(value).run())
const press = (editor: Editor, key: string) => fireEvent.keyDown(editor.view.dom, { key })

describe("menção com @", () => {
    it("escolhe da campanha com o teclado e grava a identidade no Markdown", async () => {
        options = [option(NPC, "Bartolomeu", { alias: "Barto" })]
        const editor = await open("Fale com ")
        act(() => void editor.commands.focus("end"))
        type(editor, " @barto")
        const list = await screen.findByTestId("journal-mention-list")
        await within(list).findByText("Bartolomeu")
        await waitFor(() => expect(list.querySelector("[aria-busy=true]")).toBeNull())
        await waitFor(() => {
            press(editor, "Enter")
            expect(text).toContain(`[Bartolomeu](#diario:npc:${NPC})`)
        })
        expect(text.startsWith("Fale com")).toBe(true)
        expect(screen.queryByTestId("journal-mention-list")).toBeNull()
    })

    it("homônimos do mesmo tipo recebem o fim do código", async () => {
        options = [option(ID(0xabc123), "Mira"), option(ID(0xdef456), "Mira"), option(ID(3), "Mira", { kind: "location" })]
        type(await open(), "@mira")
        const list = await screen.findByTestId("journal-mention-list")
        await within(list).findByText(/abc123/)
        const rows = within(list).getAllByRole("option").map((row) => row.textContent)
        expect(new Set(rows).size).toBe(rows.length)
        expect(within(list).getByText(/def456/)).toBeTruthy()
    })

    it("a falha do catálogo não esconde a campanha e pode ser tentada de novo", async () => {
        options = [option(NPC, "Luzia")]
        catalog.mockRejectedValueOnce(fail())
        type(await open(), "@luz")
        const list = await screen.findByTestId("journal-mention-list")
        await within(list).findByText("Luzia")
        await within(list).findByText("A busca no catálogo falhou.")
        catalog.mockResolvedValue([{ id: "s1", type: "Magia", name: "Luz", label: "Luz" }])
        fireEvent.click(within(list).getByRole("button", { name: /Tentar/ }))
        fireEvent.click(await within(list).findByText("Luz"))
        await waitFor(() => expect(text).toContain("[Luz](#mention:Magia:s1)"))
    })

    it("opção do termo anterior não pode ser escolhida enquanto a busca nova não chega", async () => {
        const read = http.get.getMockImplementation()!
        let finish = () => {}
        http.get.mockImplementation(async (url: string, config?: { params?: { q?: string } }) => {
            const term = config?.params?.q
            if (!url.endsWith("/mentions") || !term) return read(url)
            if (term === "dalva") return ok([option(ID(5), "Dalva")])
            await new Promise<void>((resolve) => (finish = resolve))
            return ok([option(ID(6), "Dario")])
        })
        const editor = await open()
        type(editor, "@dalva")
        const list = await screen.findByTestId("journal-mention-list")
        await waitFor(() => expect(within(list).getByRole("option", { name: /Dalva/ }).getAttribute("aria-disabled")).toBeNull())

        const to = editor.state.selection.to
        act(() => void editor.chain().focus().insertContentAt({ from: to - 3, to }, "rio").run())
        const tryStale = () => {
            fireEvent.click(within(list).getByRole("option", { name: /Dalva/ }))
            press(editor, "Enter")
        }
        // No intervalo da digitação e depois com a consulta nova em andamento.
        await waitFor(() => expect(within(list).getByRole("option", { name: /Dalva/ }).getAttribute("aria-disabled")).toBe("true"))
        expect(http.get.mock.calls.some(([, config]) => config?.params?.q === "dario")).toBe(false)
        tryStale()
        await waitFor(() => expect(http.get.mock.calls.some(([, config]) => config?.params?.q === "dario")).toBe(true))
        tryStale()
        expect(text).toBe("@dario")

        await act(async () => finish())
        fireEvent.click(await within(list).findByRole("option", { name: /Dario/ }))
        await waitFor(() => expect(text).toContain(`[Dario](#diario:npc:${ID(6)})`))
        expect(text).not.toContain(ID(5))
    })

    it("o foco que volta ao texto depois de a lista abrir não fecha a lista", async () => {
        options = [option(NPC, "Bartolomeu")]
        const editor = await open()
        type(editor, "@barto")
        const list = await screen.findByTestId("journal-mention-list")
        // O Tiptap devolve o foco no quadro seguinte: numa máquina lenta, ele chega com a lista já aberta.
        fireEvent.focusIn(editor.view.dom)
        fireEvent.click(await within(list).findByRole("option", { name: /Bartolomeu/ }))
        await waitFor(() => expect(text).toContain(`[Bartolomeu](#diario:npc:${NPC})`))
    })

    it("Enter no instante em que a opção fica desatualizada não escolhe a do termo anterior", async () => {
        options = [option(ID(5), "Dalva")]
        const editor = await open()
        type(editor, "@dalva")
        const list = await screen.findByTestId("journal-mention-list")
        await waitFor(() => expect(within(list).getByRole("option", { name: /Dalva/ }).getAttribute("aria-disabled")).toBeNull())
        // O observador roda logo depois de a tela mudar, antes dos efeitos que o React adia.
        let pressed = false
        const observer = new MutationObserver(() => {
            if (pressed || !list.querySelector('[role="option"][aria-disabled="true"]')) return
            pressed = true
            press(editor, "Enter")
        })
        observer.observe(list, { subtree: true, attributes: true, childList: true })
        const to = editor.state.selection.to
        editor.chain().insertContentAt({ from: to - 3, to }, "rio").run()
        await waitFor(() => expect(pressed).toBe(true))
        observer.disconnect()
        expect(text).toBe("@dario")
    })

    it("o catálogo mostra a miniatura, ou o ícone do tipo, na lista e no badge", async () => {
        catalog.mockResolvedValue([
            { id: "m1", type: "Monstro", name: "Lobo", label: "Lobo", image: "https://img.test/lobo.png" },
            { id: "s1", type: "Magia", name: "Lobo espiritual", label: "Lobo espiritual" },
        ])
        const editor = await open()
        type(editor, "@lobo")
        const list = await screen.findByTestId("journal-mention-list")
        const wolf = await within(list).findByRole("option", { name: /^Lobo ?Monstro/ })
        const spell = within(list).getByRole("option", { name: /Lobo espiritual/ })
        expect(wolf.querySelector("img")?.getAttribute("src")).toBe("https://img.test/lobo.png")
        expect(spell.querySelector("img")).toBeNull()
        expect(spell.querySelector("svg.lucide-wand")).toBeTruthy()
        fireEvent.click(wolf)
        await waitFor(() => expect(text).toContain("[Lobo](#mention:Monstro:m1)"))
        await waitFor(() => expect(editor.view.dom.querySelector("[data-entity-trigger] img")?.getAttribute("src")).toBe("https://img.test/lobo.png"))
    })

    it("Escape fecha só a lista e mantém o que foi digitado", async () => {
        const editor = await open()
        type(editor, "@ana")
        await screen.findByTestId("journal-mention-list")
        press(editor, "Escape")
        await waitFor(() => expect(screen.queryByTestId("journal-mention-list")).toBeNull())
        expect(screen.getByRole("textbox", { name: "Texto" })).toBeTruthy()
        expect(text).toContain("@ana")
    })

    it("cria o registro privado e a menção entra no lugar certo, sem tirar o cursor de quem continuou escrevendo", async () => {
        let finish: (value: unknown) => void = () => {}
        http.post.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
        const editor = await open()
        type(editor, "Chega @Dalva")
        fireEvent.click(await screen.findByText("Criar “Dalva”"))
        fireEvent.click(await screen.findByRole("option", { name: "NPC" }))
        await waitFor(() => expect(http.post).toHaveBeenCalled())
        expect(http.post.mock.calls[0]![1]).toMatchObject({ kind: "npc", title: "Dalva" })
        act(() => void editor.chain().focus("end").insertContent(" e sorri").run())
        await act(async () => finish(ok(draft(ID(9), { title: "Dalva" }))))
        await waitFor(() => expect(text).toBe(`Chega [Dalva](#diario:npc:${ID(9)}) e sorri`))
        expect(editor.state.selection.from).toBe(editor.state.doc.content.size - 1)
    })
})

describe("editor visual", () => {
    it("abrir não muda o texto, e o que ele não representa continua editável como texto", async () => {
        const source = "Um *texto*\n\n<div>cru</div>\n\n| a | b |\n|---|---|\n| 1 | 2 |"
        await open(source)
        expect(text).toBe(source)
        fireEvent.click(screen.getByRole("button", { name: "Texto: editar como texto" }))
        const plain = screen.getByRole("textbox", { name: "Texto" }) as HTMLTextAreaElement
        expect(plain.value).toBe(source)
        fireEvent.change(plain, { target: { value: "# Novo" } })
        fireEvent.click(screen.getByRole("button", { name: "Texto: voltar ao editor visual" }))
        expect((await screen.findByRole("heading", { name: "Novo" })).tagName).toBe("H1")
    })

    it("fora das entradas não oferece imagens nem blocos do mestre, e avisa se o texto trouxer um", async () => {
        await open("> [!segredo] Traição\n> Ele mente.")
        expect(screen.queryByRole("button", { name: "Imagens" })).toBeNull()
        expect(screen.getByRole("alert").textContent).toContain("só funcionam nas entradas")
    })

    it("nos roteiros oferece imagens e cartões, sem os blocos do que revelar", async () => {
        await open("Texto", "images")
        expect(screen.getByRole("button", { name: "Imagens" })).toBeTruthy()
        fireEvent.pointerDown(screen.getByRole("button", { name: "Inserir bloco" }), { button: 0, pointerType: "mouse" })
        expect(await screen.findByRole("menuitem", { name: "Cartões" })).toBeTruthy()
        expect(screen.queryByRole("menuitem", { name: "Revelar depois" })).toBeNull()
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    })

    it("passar do limite avisa contando os links", async () => {
        await open("a".repeat(201))
        expect(screen.getByRole("alert").textContent).toContain("201 de 200")
    })

    it("solta uma menção de fora no texto e move a que já estava nele", async () => {
        const editor = await open(`Antes [Luz](#mention:Magia:s1) depois`)
        const data = new Map([["application/x-campaign-mention", ""]])
        const transfer = { types: [] as string[], getData: (key: string) => data.get(key) ?? "", setData: (key: string, value: string) => void (data.set(key, value), transfer.types.push(key)) }
        const badge = screen.getByText("Luz").closest("[draggable=true]")!
        fireEvent.dragStart(badge, { dataTransfer: transfer })
        editor.view.posAtCoords = () => ({ pos: 1, inside: 0 })
        const event = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: transfer, clientX: 1, clientY: 1 })
        act(() => void editor.view.someProp("handleDrop", (handler) => handler(editor.view, event as unknown as DragEvent, editor.state.doc.slice(0, 0), false)))
        await waitFor(() => expect(text.startsWith("[Luz](#mention:Magia:s1)")).toBe(true))
        expect(text.match(/#mention/g)).toHaveLength(1)
    })
})

describe("cidade dentro do NPC", () => {
    function EditNpc() {
        const master = useJournalMaster()
        return (
            <button type="button" onClick={() => master!.edit(entry(NPC, { title: "Bartolomeu" }))}>
                Editar NPC
            </button>
        )
    }

    it("consulta, edita e volta ao mesmo ponto com o texto não salvo intacto", async () => {
        http.patch.mockResolvedValue(ok(draft(CITY, { kind: "location", title: "Porto Cinza", revision: 2 })))
        renderWithQueryClient(
            <JournalMasterProvider summary={summary}>
                <EditNpc />
            </JournalMasterProvider>,
        )
        fireEvent.click(screen.getByRole("button", { name: "Editar NPC" }))
        await screen.findByTestId("journal-visual-editor")
        const editor = editorOf("journal-entry-body")
        act(() => void editor.chain().focus().insertContentAt(1, "Rascunho. ").run())
        const before = editor.state.selection.from

        fireEvent.click(await screen.findByRole("link", { name: /Porto Cinza/ }))
        const details = await screen.findByTestId(`journal-entry-window-${CITY}`)
        await within(details).findByText("Cidade fria.")
        fireEvent.click(within(details).getByRole("button", { name: /Editar/ }))
        const forms = await waitFor(() => {
            const all = screen.getAllByTestId("journal-entry-editor")
            expect(all).toHaveLength(2)
            return all
        })
        fireEvent.click(await within(forms[1]!).findByRole("button", { name: /Salvar/ }))
        await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(1))
        expect(http.patch.mock.calls[0]![0]).toContain(CITY)
        await waitFor(() => expect(screen.getAllByTestId("journal-entry-editor")).toHaveLength(1))

        const window = screen.queryByTestId(`journal-entry-window-${CITY}`)
        if (window) fireEvent.keyDown(window, { key: "Escape" })
        await waitFor(() => expect(screen.queryByTestId(`journal-entry-window-${CITY}`)).toBeNull())
        expect(editorOf("journal-entry-body")).toBe(editor)
        expect(editor.state.doc.textContent).toContain("Rascunho. Mora em")
        expect(editor.state.selection.from).toBe(before)
    })

    it("a relação ganha natureza e “Só mestre” sem perder a origem nem o outro vínculo com o mesmo registro", async () => {
        const kept = { entryId: CITY, id: "k2", label: "exilado de", type: "secret" as const, context: "Fugiu à noite.", since: { recordingId: ID(9), at: null }, until: { recordingId: ID(8), at: null } }
        const read = http.get.getMockImplementation()!
        http.get.mockImplementation(async (url: string) => (url.endsWith(`/entries/${NPC}/draft`) ? ok(draft(NPC, { title: "Bartolomeu", relations: [{ entryId: CITY, label: "mora em" }, kept] as never, mentions: [city] })) : read(url)))
        http.patch.mockResolvedValue(ok(draft(NPC, { title: "Bartolomeu", revision: 2 })))
        renderWithQueryClient(
            <JournalMasterProvider summary={summary}>
                <EditNpc />
            </JournalMasterProvider>,
        )
        fireEvent.click(screen.getByRole("button", { name: "Editar NPC" }))
        const list = await screen.findByRole("list", { name: "Relações da entrada" })
        expect(within(list).getAllByRole("listitem")).toHaveLength(2)
        expect(within(list).getByText("Encerrada")).toBeTruthy()
        fireEvent.click(within(list).getAllByRole("combobox", { name: "Natureza da relação com Porto Cinza" })[0]!)
        fireEvent.click(await screen.findByRole("option", { name: "Pertencimento" }))
        fireEvent.click(within(list).getAllByRole("checkbox", { name: "Relação com Porto Cinza só para o mestre" })[0]!)
        fireEvent.click(within(screen.getByTestId("journal-entry-editor")).getByRole("button", { name: /Salvar/ }))
        await waitFor(() => expect(http.patch).toHaveBeenCalledTimes(1))
        expect(http.patch.mock.calls[0]![1].relations).toEqual([{ entryId: CITY, label: "mora em", type: "membership", hidden: true }, kept])
    })

    it("o menu põe a menção do texto nas relações, com aviso se ela já está lá", async () => {
        renderWithQueryClient(
            <JournalMasterProvider summary={summary}>
                <EditNpc />
            </JournalMasterProvider>,
        )
        fireEvent.click(screen.getByRole("button", { name: "Editar NPC" }))
        await screen.findByTestId("journal-visual-editor")
        const add = async () => {
            fireEvent.contextMenu(await within(screen.getByTestId("journal-visual-editor")).findByRole("link", { name: /Porto Cinza/ }))
            fireEvent.click(await screen.findByRole("menuitem", { name: "Adicionar às relações" }))
        }
        await add()
        expect(within(await screen.findByRole("list", { name: "Relações da entrada" })).getByText("Porto Cinza")).toBeTruthy()
        await add()
        expect(toast.info).toHaveBeenCalledWith("“Porto Cinza” já está nas relações.")
    })

    it("campo de detalhe aceita só o tipo certo ao soltar", async () => {
        renderWithQueryClient(
            <JournalMasterProvider summary={summary}>
                <EditNpc />
            </JournalMasterProvider>,
        )
        fireEvent.click(screen.getByRole("button", { name: "Editar NPC" }))
        const fields = await screen.findByTestId("journal-details-fields")
        const drop = (kind: string, id: string, label: string) => {
            const value = JSON.stringify({ href: `#diario:${kind}:${id}`, label, entry: { id, kind, title: label } })
            const input = within(fields).getByRole("textbox", { name: "Local" })
            fireEvent.drop(input, { dataTransfer: { types: ["application/x-campaign-mention"], getData: () => value } })
        }
        drop("npc", ID(7), "Dalva")
        expect(toast.info).toHaveBeenCalledWith("Este campo aceita só local da campanha.")
        drop("location", CITY, "Porto Cinza")
        expect(await within(fields).findByRole("link", { name: /Porto Cinza/ })).toBeTruthy()
        expect((within(fields).getByRole("checkbox", { name: /Mostrar “Local”/ }) as HTMLInputElement).checked).toBe(false)
    })
})

describe("leitura dos blocos", () => {
    const secret = `> [!revelar:abcd1234] A carta\n> Queime depois de ler.\n\n- [ ] Achar a carta`

    it("o mestre confirma antes de revelar e marca tarefas pela versão que leu", async () => {
        http.post.mockResolvedValue(ok({ ...draft(NPC, {}), shown: true }))
        const read = entry(NPC, { title: "Bartolomeu", body: secret, master: { visibility: { mode: "party", memberIds: [] }, pending: false, happened: false, revision: 7, secretAliases: [], unseen: [], portraitFailed: false } })
        renderWithQueryClient(
            <JournalMasterProvider summary={summary}>
                <JournalBody campaignId="c1" mentions={[]} entry={read}>
                    {read.body}
                </JournalBody>
            </JournalMasterProvider>,
        )
        fireEvent.click(screen.getByRole("button", { name: "Revelar" }))
        expect(http.post).not.toHaveBeenCalled()
        const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
        fireEvent.click(within(dialog).getByRole("button", { name: /Revelar/ }))
        await waitFor(() => expect(http.post).toHaveBeenCalledWith(`/campaigns/c1/journal/entries/${NPC}/blocks`, { action: "reveal", blockId: "abcd1234" }, { headers: { "If-Match": "7" } }))
        await waitFor(() => expect((screen.getByRole("checkbox", { name: "Achar a carta", hidden: true }) as HTMLButtonElement).disabled).toBe(false))
        fireEvent.click(screen.getByRole("checkbox", { name: "Achar a carta", hidden: true }))
        await waitFor(() => expect(http.post).toHaveBeenLastCalledWith(expect.any(String), { action: "task", index: 0, checked: true }, expect.anything()))
    })

    it("para o jogador o trecho revelado é só um trecho, sem ações", () => {
        renderWithQueryClient(
            <JournalBody campaignId="c1" mentions={[]}>
                {secret.replace("revelar", "revelado")}
            </JournalBody>,
        )
        expect(screen.getByText("Queime depois de ler.")).toBeTruthy()
        expect(screen.queryByText(/revelad/i)).toBeNull()
        expect(screen.queryByRole("button")).toBeNull()
        expect((screen.getByRole("checkbox") as HTMLButtonElement).disabled).toBe(true)
    })

    it("a menção do catálogo leva a miniatura que veio com a entrada, ou o ícone do tipo", () => {
        renderWithQueryClient(
            <JournalBody campaignId="c1" mentions={[]} catalogImages={{ "Monstro:m1": "https://img.test/lobo.png" }}>
                {"Um [Lobo](#mention:Monstro:m1) e a magia [Luz](#mention:Magia:s1)."}
            </JournalBody>,
        )
        const badge = (name: string) => screen.getByText(name).closest("[data-entity-trigger]")!
        expect(badge("Lobo").querySelector("img")?.getAttribute("src")).toBe("https://img.test/lobo.png")
        expect(badge("Luz").querySelector("img")).toBeNull()
        expect(badge("Luz").querySelector("svg.lucide-wand")).toBeTruthy()
    })

    it("alvo que não existe mais fica como texto, sem link", () => {
        renderWithQueryClient(
            <JournalBody campaignId="c1" mentions={[]}>
                {`Viu [Dalva](#diario:npc:${ID(5)}).`}
            </JournalBody>,
        )
        expect(screen.getByText("Dalva")).toBeTruthy()
        expect(screen.queryByRole("link")).toBeNull()
    })
})

describe("copiar e colar", () => {
    const blocks = `Fale com [Bartolomeu](#diario:npc:${NPC}).\n\n> [!segredo] Traição\n> Ele mente.\n\n- [ ] Achar a carta\n- [x] Pagar\n\n| a | b |\n| --- | --- |\n| 1 | [Luz](#mention:Magia:s1) |`

    it("o texto copiado inteiro volta com a mesma ordem, os mesmos blocos e as mesmas menções", async () => {
        const editor = await open(blocks, true)
        const { doc, schema } = editor.state
        const copied = sliceToMarkdown(doc.slice(0, doc.content.size))
        const pasted = markdownToSlice(schema, copied, false)
        const names = (nodes: typeof doc.content) => Array.from({ length: nodes.childCount }, (_, index) => nodes.child(index).type.name)
        expect(names(pasted.content)).toEqual(["paragraph", "journalCallout", "taskList", "table"])
        for (const part of [`(#diario:npc:${NPC})`, "> [!segredo] Traição", "[x] Pagar", "(#mention:Magia:s1)"]) expect(copied).toContain(part)
    })

    it("a menção em HTML de um editor do catálogo vira menção", async () => {
        const editor = await open()
        act(() => void editor.view.pasteHTML('<p>Lança <span data-type="mention" data-id="s1" data-entity-type="Magia" data-label="Luz">@Luz</span></p>'))
        await waitFor(() => expect(text).toBe("Lança [Luz](#mention:Magia:s1)"))
    })

    it("colar como texto simples mantém os símbolos", async () => {
        const editor = await open()
        expect(markdownToSlice(editor.state.schema, "# *a*", true).content.textBetween(0, 7)).toContain("# *a*")
    })
})

describe("teclado no texto", () => {
    it("Enter sobre a menção selecionada abre os detalhes e não quebra a linha", async () => {
        const editor = await open(`[Porto Cinza](#diario:location:${CITY})`)
        act(() => editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 1))))
        press(editor, "Enter")
        expect(await screen.findByTestId(`journal-entry-window-${CITY}`)).toBeTruthy()
        expect(editor.state.doc.childCount).toBe(1)
    })

    it("seta para baixo sobre a menção selecionada abre a prévia, e Escape volta ao mesmo ponto do texto", async () => {
        const editor = await open(`Em [Porto Cinza](#diario:location:${CITY}) chove`)
        act(() => {
            editor.view.focus()
            editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 4)))
        })
        press(editor, "ArrowDown")
        const preview = await screen.findByText("Cidade fria.")
        expect(screen.queryByTestId(`journal-entry-window-${CITY}`)).toBeNull()
        fireEvent.keyDown(preview, { key: "Escape" })
        await waitFor(() => expect(screen.queryByText("Cidade fria.")).toBeNull())
        await waitFor(() => expect(document.activeElement).toBe(editor.view.dom))
        expect(editor.state.selection).toBeInstanceOf(NodeSelection)
        expect(editor.state.selection.from).toBe(4)
    })

    it("sem menção selecionada, a seta para baixo continua movendo o cursor", async () => {
        const editor = await open("Só texto")
        act(() => void editor.commands.focus("start"))
        press(editor, "ArrowDown")
        expect(http.get.mock.calls.some(([url]) => String(url).endsWith("/preview"))).toBe(false)
    })
})

describe("identificar nomes", () => {
    const OLD = ID(3)
    const npc = (id: string, title: string) => ({ href: `#diario:npc:${id}`, title, kind: "npc" as const })
    const found = (over: Partial<IdentificationDto> = {}): IdentificationDto => ({ id: "00000000-0000-4000-8000-000000000001", state: "done", failure: null, mentions: [], relations: [], ...over })
    const known = { text: "Bartolomeu", kind: "npc" as const, name: "Bartolomeu", count: 1, chosen: npc(NPC, "Bartolomeu"), options: [npc(NPC, "Bartolomeu")] }
    const twins = { text: "Varn", kind: "npc" as const, name: "Varn", count: 1, chosen: null, options: [{ ...npc(OLD, "Varn"), excerpt: "O velho." }, { ...npc(CITY, "Varn"), excerpt: "O jovem." }] }
    const fresh = { text: "Torre Alta", kind: "location" as const, name: "Torre Alta", count: 1, chosen: null, options: [] }
    const answer = (dto: IdentificationDto) =>
        http.post.mockImplementation(async (url: string, body: { kind: string; title: string }) => {
            if (url === "/campaigns/c1/structure/identify") return ok(dto)
            return ok(draft(ID(7), { kind: body.kind as JournalEntryDraftDto["kind"], title: body.title }))
        })
    const analyze = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Texto: identificar nomes" }))
        return within(await screen.findByTestId("identify-dialog"))
    }
    const choose = async (dialog: ReturnType<typeof within>, name: string, label: string) => {
        fireEvent.click(dialog.getByRole("combobox", { name: `O que fazer com ${name}` }))
        fireEvent.click(await screen.findByRole("option", { name: label }))
    }

    it("liga o conhecido, espera a escolha entre homônimos e cria o que faltava; desfazer volta ao texto", async () => {
        answer(found({ mentions: [known, twins, fresh] }))
        const before = "Bartolomeu traiu Varn na Torre Alta."
        const editor = await open(before)
        const dialog = await analyze()
        expect(http.post.mock.calls[0]).toEqual(["/campaigns/c1/structure/identify", { text: before, entryId: null }])
        await choose(dialog, "Varn", "Varn (NPC) · O velho.")
        await choose(dialog, "Torre Alta", "Criar: Local")
        fireEvent.click(dialog.getByRole("button", { name: "Aplicar no texto" }))
        await waitFor(() => expect(text).toBe(`[Bartolomeu](#diario:npc:${NPC}) traiu [Varn](#diario:npc:${OLD}) na [Torre Alta](#diario:location:${ID(7)}).`))
        expect(screen.queryByTestId("identify-dialog")).toBeNull()
        act(() => void editor.commands.undo())
        expect(text).toBe(before)
    })

    it("duas pessoas de mesmo nome no texto: cada citação vai para a sua", async () => {
        const before = "Varn, o velho, traiu Varn, o jovem."
        const place = (start: number) => ({ start, before: before.slice(0, start), after: before.slice(start + 4) })
        answer(found({ mentions: [{ ...twins, count: 2, places: [place(0), place(21)] }] }))
        await open(before)
        const dialog = await analyze()
        await choose(dialog, "Varn, citação 2 de 2", "Varn (NPC) · O jovem.")
        fireEvent.click(dialog.getByRole("button", { name: "Aplicar no texto" }))
        await waitFor(() => expect(text).toBe(`Varn, o velho, traiu [Varn](#diario:npc:${CITY}), o jovem.`))
    })

    it("citações com a mesma vizinhança: apagada a primeira, a escolha dela não vai para a segunda", async () => {
        const [head, tail] = ["Naquela noite de chuva fina, diante do portão velho da cidade, ", " abriu a porta devagar e esperou em silêncio até o sino tocar de novo."]
        const [one, two] = ["O pai", "O filho"].map((who) => `${who} chegou. ${head}Varn${tail}`) as [string, string]
        const before = `${one}\n\n${two}`
        const starts = [before.indexOf("Varn"), before.lastIndexOf("Varn")]
        answer(found({ mentions: [{ ...twins, count: 2, places: starts.map((start) => ({ start, before: before.slice(start - 60, start), after: before.slice(start + 4, start + 64) })) }] }))
        const editor = await open(before)
        await analyze()
        fireEvent.keyDown(screen.getByTestId("identify-dialog"), { key: "Escape" })
        act(() => void editor.commands.deleteRange({ from: 0, to: editor.state.doc.firstChild!.nodeSize }))
        expect(text).toBe(two)
        fireEvent.click(await screen.findByRole("button", { name: "Texto: ver nomes encontrados" }))
        const dialog = within(await screen.findByTestId("identify-dialog"))
        await choose(dialog, "Varn, citação 1 de 2", "Varn (NPC) · O velho.")
        fireEvent.click(dialog.getByRole("button", { name: "Aplicar no texto" }))
        await waitFor(() => expect(screen.queryByTestId("identify-dialog")).toBeNull())
        expect(text).toBe(two)
        expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("Identifique os nomes de novo"))
    })

    it("homônimo sem escolha e nome novo ficam como texto", async () => {
        answer(found({ mentions: [known, twins, fresh] }))
        await open("Bartolomeu traiu Varn na Torre Alta.")
        fireEvent.click((await analyze()).getByRole("button", { name: "Aplicar no texto" }))
        await waitFor(() => expect(text).toBe(`[Bartolomeu](#diario:npc:${NPC}) traiu Varn na Torre Alta.`))
        expect(http.post).toHaveBeenCalledTimes(1)
    })

    it("o que o mestre escreve durante a análise é mantido", async () => {
        let release!: (value: unknown) => void
        http.post.mockImplementation(() => new Promise((done) => (release = done)))
        const editor = await open("Bartolomeu chegou.")
        fireEvent.click(screen.getByRole("button", { name: "Texto: identificar nomes" }))
        fireEvent.keyDown(await screen.findByTestId("identify-dialog"), { key: "Escape" })
        act(() => void editor.chain().focus("end").insertContent(" Chove.").run())
        await act(async () => release(ok(found({ mentions: [known] }))))
        fireEvent.click(await screen.findByRole("button", { name: "Texto: ver nomes encontrados" }))
        fireEvent.click(await screen.findByRole("button", { name: "Aplicar no texto" }))
        await waitFor(() => expect(text).toBe(`[Bartolomeu](#diario:npc:${NPC}) chegou. Chove.`))
    })

    it("sem a IA, os nomes conhecidos continuam disponíveis", async () => {
        answer(found({ state: "failed", failure: "O serviço de IA falhou.", mentions: [known] }))
        await open("Bartolomeu chegou.")
        const dialog = await analyze()
        expect((await dialog.findByRole("alert")).textContent).toContain("O serviço de IA falhou.")
        expect((dialog.getByRole("button", { name: "Aplicar no texto" }) as HTMLButtonElement).disabled).toBe(false)
    })

    it("falha ao criar não muda o texto, e tentar de novo não cria outra vez o que já existe", async () => {
        const second = { ...fresh, text: "Rio Fundo", name: "Rio Fundo" }
        answer(found({ mentions: [fresh, second] }))
        await open("Da Torre Alta ao Rio Fundo.")
        const dialog = await analyze()
        await choose(dialog, "Torre Alta", "Criar: Local")
        await choose(dialog, "Rio Fundo", "Criar: Local")
        const titles: string[] = []
        let broken = true
        http.post.mockImplementation(async (_url: string, body: { title: string }) => {
            if (body.title === "Rio Fundo" && broken) throw fail()
            titles.push(body.title)
            return ok(draft(ID(titles.length + 6), { kind: "location", title: body.title }))
        })
        fireEvent.click(dialog.getByRole("button", { name: "Aplicar no texto" }))
        expect(await dialog.findByText(/Nem todos os registros foram criados/)).toBeTruthy()
        expect(text).toBe("Da Torre Alta ao Rio Fundo.")
        broken = false
        fireEvent.click(dialog.getByRole("button", { name: "Aplicar no texto" }))
        await waitFor(() => expect(text).toBe(`Da [Torre Alta](#diario:location:${ID(7)}) ao [Rio Fundo](#diario:location:${ID(8)}).`))
        expect(titles).toEqual(["Torre Alta", "Rio Fundo"])
    })

    it("sem as ações do mestre, o recurso não aparece", async () => {
        renderWithQueryClient(<Field initial="Bartolomeu chegou." />)
        await screen.findByRole("textbox", { name: "Texto" })
        expect(screen.queryByRole("button", { name: /identificar nomes/ })).toBeNull()
    })
})
