/** @vitest-environment happy-dom */
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, within, type RenderOptions } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderWithQueryClient } from "../test-utils"
import type { Availability } from "@/features/campaigns/battlemaps/schema"
import BattlemapWindow from "@/features/campaigns/components/battlemaps/BattlemapWindow"
import type { RunOptions } from "@/features/campaigns/hooks/useCampaignBattlemaps"
import type { PlaceDescriptionDto, PlaceRequest } from "@/features/campaigns/scene-prep/description"
import type { Campaign } from "@/features/campaigns/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
const m = vi.hoisted(() => ({ draft: undefined, id: undefined, forbidden: false, busy: false, list: [], loading: { list: false, draft: false, capacity: false }, scenes: [], run: vi.fn(), request: vi.fn(), open: vi.fn(), capacity: undefined as Availability | undefined }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ userId: "u" }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/features/campaigns/hooks/useCampaignBattlemaps", () => ({ useCampaignBattlemaps: () => m }))
type Drafts = typeof import("@/features/campaigns/scene-prep/description-drafts")
/** Cada aba tem os próprios módulos: o teste troca só o dos textos não salvos. */
const tab = vi.hoisted(() => ({ open: undefined as unknown }) as { open: Drafts["openDrafts"] | undefined })
vi.mock("@/features/campaigns/scene-prep/description-drafts", async (original) => {
    const drafts = await original<Drafts>()
    return { ...drafts, openDrafts: (name: string) => (tab.open ?? drafts.openDrafts)(name) }
})
vi.mock("@/components/ui/glass-window", () => ({
    GlassWindow: ({ children, onClose }: { children: ReactNode; onClose: () => void }) => (
        <>
            <button onClick={onClose}>Fechar janela</button>
            {children}
        </>
    ),
}))

const path = "/campaigns/c/scene-prep/estrada/description"
const suggestion = { description: "Estrada de terra que sobe a colina.", environment: "outdoor" as const, outside: ["porão da cervejaria"], size: { columns: 60, rows: 20, distance: 1.5, unit: "m" as const } }
const blank: PlaceRequest = { name: "A estrada até a cervejaria", description: "", style: "", environment: "indoor", columns: 40, rows: 30, distance: 1.5, unit: "m" }
/** Servidor simulado: guarda o pedido, confere a revisão e preenche a descrição quando o teste termina a geração. */
let server: { dto: PlaceDescriptionDto; fail?: Error }
const ok = <T,>(data: T) => ({ data: { success: true, data } })
const refused = (error: string, code: string, status = 409) => Object.assign(new Error(error), { isAxiosError: true, response: { status, data: { success: false, error, code } } })
const set = (over: Partial<PlaceDescriptionDto>) => (server.dto = { ...server.dto, ...over })
const finish = () => set({ generating: false, generation: null, suggestion, revision: server.dto.revision + 1, request: { ...server.dto.request, description: suggestion.description, environment: suggestion.environment } })
const calls = (action: string) => http.post.mock.calls.filter(([url]) => url === `${path}/${action}`)

beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    m.capacity = { plan: { available: true }, image: { available: true }, vision: { available: true }, configurable: true }
    m.request.mockImplementation((_setup: unknown, o: RunOptions) => o.onSuccess?.({} as never))
    server = { dto: { sceneId: "estrada", revision: 0, canEdit: true, source: { title: "A estrada até a cervejaria", summary: "O grupo sobe a colina." }, request: blank, suggestion: null, manualSize: false, changed: false, generating: false, generation: null, failure: null } }
    http.get.mockImplementation(async () => ok(server.dto))
    http.post.mockImplementation(async (url: string, body: PlaceRequest, { headers }: { headers: Record<string, number> }) => {
        if (server.fail) throw server.fail
        if (!url.endsWith("/stop") && headers["If-Match"] !== server.dto.revision) throw refused("Mudou em outra janela.", "REVISION_CONFLICT")
        if (url.endsWith("/save")) set({ request: body, revision: server.dto.revision + 1 })
        else if (url.endsWith("/generate")) set({ generating: true, generation: String(headers["X-Operation"]), revision: Math.max(1, server.dto.revision) })
        else if (server.dto.generation !== String(headers["X-Operation"])) throw refused("Essa geração já terminou e outra começou.", "DESCRIPTION_CHANGED")
        else set({ generating: false, generation: null })
        return ok(server.dto)
    })
})
const open = async (options?: RenderOptions) => {
    const close = vi.fn()
    const ui = renderWithQueryClient(<BattlemapWindow campaign={{ id: "c" } as Campaign} sceneId="estrada" close={close} />, options)
    await screen.findByLabelText("Descrição")
    return { close, ui }
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const confirm = (name: string) => fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name }))
const text = () => screen.getByLabelText("Descrição")
const write = (value: string) => fireEvent.change(text(), { target: { value } })
const chosen = (name: string) => screen.getByRole("radio", { name }).getAttribute("aria-checked")

describe("descrição vinda da cena", () => {
    it("abre com o nome da cena, sem o resumo no campo e sem chamar a IA", async () => {
        await open()
        expect(screen.getByLabelText("Nome")).toHaveValue("A estrada até a cervejaria")
        expect(text()).toHaveValue("")
        expect(screen.getByText("O grupo sobe a colina.")).toBeTruthy()
        expect(http.post).not.toHaveBeenCalled()
    })
    it("gera, edita, troca o ambiente, pede a planta e reabre com o que ficou salvo", async () => {
        const { close, ui } = await open()
        click("Gerar descrição com IA")
        expect(screen.getByRole("alertdialog").textContent).toMatch(/cobrança/)
        confirm("Gerar descrição")
        await screen.findByText(/Gerando a descrição/)
        expect(screen.getByRole("button", { name: "Solicitar planta" })).toBeDisabled()
        finish()
        await waitFor(() => expect(text()).toHaveValue(suggestion.description))
        expect(chosen("Exterior")).toBe("true")
        expect(screen.getByText("porão da cervejaria")).toBeTruthy()
        write("Estrada com cercas.")
        fireEvent.click(screen.getByRole("radio", { name: "Misto" }))
        click("Solicitar planta")
        confirm("Solicitar planta")
        await waitFor(() => expect(m.request).toHaveBeenCalledWith(expect.objectContaining({ description: "Estrada com cercas.", environment: "mixed" }), expect.anything(), { repair: true }))
        // Salvo antes de a planta ser pedida.
        expect(server.dto.request).toMatchObject({ description: "Estrada com cercas.", environment: "mixed" })
        click("Fechar janela")
        await waitFor(() => expect(close).toHaveBeenCalled())
        ui.unmount()
        await open()
        expect(text()).toHaveValue("Estrada com cercas.")
        expect(chosen("Misto")).toBe("true")
        expect(calls("generate")).toHaveLength(1)
    })
    it("avisa antes de substituir o texto escrito à mão", async () => {
        await open()
        write("Meu texto.")
        click("Gerar descrição com IA")
        expect(screen.getByRole("alertdialog").textContent).toMatch(/será substituído/)
        confirm("Voltar")
        expect(calls("generate")).toHaveLength(0)
        expect(text()).toHaveValue("Meu texto.")
    })
    it("texto que chega de outra janela com o aviso aberto pede nova confirmação", async () => {
        const client = new QueryClient()
        await open({ wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> })
        click("Gerar descrição com IA")
        expect(screen.getByRole("alertdialog").textContent).not.toMatch(/será substituído/)
        set({ revision: 1, request: { ...blank, description: "Da outra janela." } })
        // Como ao voltar o foco para a janela: a consulta atualiza por trás do aviso.
        await act(() => client.refetchQueries())
        await waitFor(() => expect(text()).toHaveValue("Da outra janela."))
        confirm("Gerar descrição")
        expect((await within(screen.getByRole("alertdialog")).findByRole("alert")).textContent).toContain("mudou em outra janela")
        // Insistir no mesmo aviso continua sem enviar.
        confirm("Gerar descrição")
        await within(screen.getByRole("alertdialog")).findByRole("alert")
        expect(calls("generate")).toHaveLength(0)
        confirm("Voltar")
        click("Gerar descrição com IA")
        expect(screen.getByRole("alertdialog").textContent).toMatch(/será substituído/)
        confirm("Gerar descrição")
        await screen.findByText(/Gerando a descrição/)
        expect(calls("generate")).toHaveLength(1)
    })
    it("parar vale só para a geração que estava na tela", async () => {
        set({ revision: 1, generating: true, generation: "primeira" })
        await open()
        click(/Parar/)
        set({ generation: "segunda" })
        confirm("Parar geração")
        expect((await within(screen.getByRole("alertdialog")).findByRole("alert")).textContent).toContain("outra começou")
        expect(calls("stop")[0]![2].headers["X-Operation"]).toBe("primeira")
        expect(server.dto.generation).toBe("segunda")
    })
    it("o texto escrito durante a geração fica, e a sugestão só entra com o aceite", async () => {
        set({ revision: 3, request: { ...blank, description: "Meu texto." }, suggestion })
        await open()
        expect(text()).toHaveValue("Meu texto.")
        click("Usar sugestão")
        confirm("Usar sugestão")
        expect(text()).toHaveValue(suggestion.description)
        await waitFor(() => expect(server.dto.request).toMatchObject({ description: suggestion.description, environment: "outdoor" }))
    })
    it("a sugestão de tamanho não troca o que o mestre ajustou, até ele pedir", async () => {
        set({ revision: 3, request: { ...blank, description: suggestion.description, environment: "outdoor", columns: 14, rows: 24 }, suggestion, manualSize: true })
        await open()
        expect(screen.getByText("Tamanho sugerido: 60 × 20 (90 × 30 m)")).toBeTruthy()
        expect(screen.getByLabelText("Colunas")).toHaveValue(14)
        click("Gerar outra descrição")
        expect(screen.getByRole("alertdialog").textContent).toContain("colunas e linhas que você ajustou ficam")
        confirm("Voltar")
        click("Usar tamanho sugerido")
        expect(screen.getByLabelText("Colunas")).toHaveValue(60)
        expect(screen.getByLabelText("Linhas")).toHaveValue(20)
        expect(screen.queryByRole("button", { name: "Usar tamanho sugerido" })).toBeNull()
        await waitFor(() => expect(server.dto.request).toMatchObject({ columns: 60, rows: 20 }))
    })
    it("grade do mestre igual à sugestão continua avisada como dele", async () => {
        set({ revision: 3, request: { ...blank, description: suggestion.description, columns: 60, rows: 20 }, suggestion, manualSize: true })
        await open()
        click("Gerar outra descrição")
        expect(screen.getByRole("alertdialog").textContent).toContain("colunas e linhas que você ajustou ficam")
    })
    it("com outra escala, mostra a medida da sugestão e só a aplica junto da escala dela", async () => {
        set({ revision: 3, request: { ...blank, description: suggestion.description, columns: 60, rows: 20, distance: 3 }, suggestion })
        await open()
        const note = screen.getByText(/Tamanho sugerido/)
        expect(note.textContent).toContain("60 × 20 (90 × 30 m), com células de 1,5 m")
        expect(note.textContent).not.toContain("180")
        expect(screen.queryByRole("button", { name: "Usar tamanho sugerido" })).toBeNull()
        expect(server.dto.request.distance).toBe(3)
        click("Usar tamanho e escala sugeridos")
        await waitFor(() => expect(server.dto.request).toMatchObject({ columns: 60, rows: 20, distance: 1.5, unit: "m" }))
        expect(screen.queryByRole("button", { name: /sugeridos?$/ })).toBeNull()
    })
    it("sem tamanho na sugestão, avisa para conferir as medidas", async () => {
        set({ revision: 3, request: { ...blank, description: suggestion.description }, suggestion: { ...suggestion, size: null } })
        await open()
        expect(screen.getByText(/sem um tamanho sugerido/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Usar tamanho sugerido" })).toBeNull()
    })
    it("falha mostra o motivo, mantém o texto e aceita nova tentativa", async () => {
        set({ revision: 2, request: { ...blank, description: "Meu texto." }, failure: "O provedor de IA recusou por limite de uso." })
        await open()
        expect(screen.getByRole("alert").textContent).toContain("limite de uso")
        expect(text()).toHaveValue("Meu texto.")
        expect(screen.getByRole("button", { name: "Gerar descrição com IA" })).toBeEnabled()
    })
    it("sem IA, ainda dá para escrever e salvar", async () => {
        m.capacity = { ...m.capacity!, plan: { available: false, reason: "disabled" } }
        const { close } = await open()
        expect(screen.getByRole("button", { name: "Gerar descrição com IA" })).toBeDisabled()
        write("À mão.")
        click("Fechar janela")
        await waitFor(() => expect(close).toHaveBeenCalled())
        expect(server.dto.request.description).toBe("À mão.")
    })
    it("não fecha nem pede a planta em silêncio quando o texto não foi salvo", async () => {
        const { close } = await open()
        write("Meu texto.")
        server.fail = refused("Sem conexão.", "INTERNAL", 500)
        click("Solicitar planta")
        confirm("Solicitar planta")
        await waitFor(() => expect(within(screen.getByRole("alertdialog")).getByRole("alert").textContent).toContain("Sem conexão."))
        expect(m.request).not.toHaveBeenCalled()
        confirm("Voltar")
        click("Fechar janela")
        await screen.findByText("Sair sem salvar a descrição?")
        expect(close).not.toHaveBeenCalled()
        confirm("Sair sem salvar")
        expect(close).toHaveBeenCalled()
        // Descarte explícito: nada fica guardado.
        expect([localStorage.length, sessionStorage.length]).toEqual([0, 0])
    })
    /** Os textos não salvos que ficaram no navegador, em qualquer dos dois armazenamentos. */
    const unsaved = () => [localStorage, sessionStorage].flatMap((storage) => Object.values({ ...storage })).filter((value) => String(value).includes('"request"'))
    /** Escreve, falha ao salvar e perde a tela, como numa recarga. */
    const lose = async () => {
        const { ui } = await open()
        write("Meu texto.")
        server.fail = refused("Sem conexão.", "INTERNAL", 500)
        await screen.findByRole("button", { name: "Salvar de novo" })
        ui.unmount()
        await waitFor(() => expect(calls("save")).toHaveLength(2))
        server.fail = undefined
    }
    it("recupera ao reabrir o texto que não chegou ao servidor e só o esquece depois de salvo", async () => {
        await lose()
        expect(server.dto.request.description).toBe("")
        await open()
        await waitFor(() => expect(text()).toHaveValue("Meu texto."))
        await waitFor(() => expect(server.dto.request.description).toBe("Meu texto."))
        await waitFor(() => expect(unsaved()).toHaveLength(0))
    })
    it("se a cena mudou enquanto isso, o texto recuperado não passa por cima: o mestre escolhe", async () => {
        await lose()
        set({ revision: 5, request: { ...blank, description: "Da outra janela." } })
        await open()
        await screen.findByRole("button", { name: "Manter o meu texto" })
        expect(text()).toHaveValue("Meu texto.")
        expect(server.dto.request.description).toBe("Da outra janela.")
        click("Usar o texto salvo")
        expect(text()).toHaveValue("Da outra janela.")
        expect(unsaved()).toHaveLength(0)
    })
    it("se só a resposta do salvamento se perdeu, reabrir não acusa conflito", async () => {
        await lose()
        set({ revision: 1, request: { ...blank, description: "Meu texto." } })
        await open()
        await waitFor(() => expect(unsaved()).toHaveLength(0))
        expect(text()).toHaveValue("Meu texto.")
        expect(calls("save")).toHaveLength(2)
        expect(screen.queryByRole("button", { name: "Manter o meu texto" })).toBeNull()
    })
    describe("duas abas com o mesmo armazenamento", () => {
        const held = new Set<string>()
        /** Página nova: módulos zerados e o armazenamento de sessão que a aba tiver. As travas das outras abas continuam. */
        const page = async (session: Record<string, string> = {}) => {
            vi.resetModules()
            tab.open = (await vi.importActual<Drafts>("@/features/campaigns/scene-prep/description-drafts")).openDrafts
            sessionStorage.clear()
            for (const [key, value] of Object.entries(session)) sessionStorage.setItem(key, value)
        }
        const beforeTake: { run?: () => Promise<void> } = {}
        type Options = { signal?: AbortSignal; ifAvailable?: boolean }
        beforeEach(async () => {
            held.clear()
            beforeTake.run = undefined
            const request = async (name: string, { signal, ifAvailable }: Options, run: (lock: object | null) => unknown) => {
                if (ifAvailable) await beforeTake.run?.()
                if (held.has(name)) {
                    if (ifAvailable) return run(null)
                    await new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)))
                }
                held.add(name)
                try {
                    return await run({ name })
                } finally {
                    held.delete(name)
                }
            }
            Object.defineProperty(navigator, "locks", { configurable: true, value: { request } })
            await page()
        })
        afterEach(() => {
            Reflect.deleteProperty(navigator, "locks")
            tab.open = undefined
        })
        /** A aba A perdeu "Meu texto."; a aba B, com `session`, escreve e salva outro. Devolve a sessão de A. */
        const rival = async (session: (a: Record<string, string>) => Record<string, string>) => {
            await lose()
            const a = { ...sessionStorage }
            await page(session(a))
            const { ui } = await open()
            expect(text()).toHaveValue("")
            write("Texto de B.")
            await waitFor(() => expect(server.dto.request.description).toBe("Texto de B."))
            await waitFor(() => expect(unsaved()).toHaveLength(1))
            ui.unmount()
            return a
        }
        it.each([
            ["aberta à parte", () => ({})],
            ["duplicada de A", (a: Record<string, string>) => a],
        ])("salvar na aba B, %s, não apaga o texto recusado da aba A", async (_name, session) => {
            const a = await rival(session)
            held.clear()
            await page(a)
            await open()
            await screen.findByRole("button", { name: "Manter o meu texto" })
            expect(text()).toHaveValue("Meu texto.")
            expect(server.dto.request.description).toBe("Texto de B.")
            click("Manter o meu texto")
            await waitFor(() => expect(server.dto.request.description).toBe("Meu texto."))
            await waitFor(() => expect(unsaved()).toHaveLength(0))
        })
        it("fechada a aba A, outra aba recupera o texto dela e o esquece ao descartar", async () => {
            await rival(() => ({}))
            held.clear()
            await page()
            await open()
            await screen.findByRole("button", { name: "Usar o texto salvo" })
            expect(text()).toHaveValue("Meu texto.")
            expect(unsaved()).toHaveLength(1)
            click("Usar o texto salvo")
            expect(text()).toHaveValue("Texto de B.")
            expect(unsaved()).toHaveLength(0)
        })
        it("se a aba A reabre enquanto B busca textos sem dono, o texto continua com A", async () => {
            await lose()
            const a = { ...sessionStorage }
            held.clear()
            await page()
            const reopened = vi.fn()
            // B já escolheu a origem e ainda não a segurou: A reabre, recupera a trava e volta a editar.
            beforeTake.run = async () => {
                beforeTake.run = undefined
                const b = { ...sessionStorage }
                const openB = tab.open
                await page(a)
                const drafts = await tab.open!("campaigns:place-description:u:c:estrada")
                expect(drafts.kept?.request.description).toBe("Meu texto.")
                drafts.write({ request: { ...blank, description: "Edição de A." }, base: 0 })
                tab.open = openB
                sessionStorage.clear()
                for (const [key, value] of Object.entries(b)) sessionStorage.setItem(key, value)
                reopened()
            }
            const { ui } = await open()
            expect(reopened).toHaveBeenCalledTimes(1)
            expect(text()).toHaveValue("")
            write("Texto de B.")
            await waitFor(() => expect(server.dto.request.description).toBe("Texto de B."))
            ui.unmount()
            held.clear()
            await page(a)
            await open()
            await screen.findByRole("button", { name: "Manter o meu texto" })
            expect(text()).toHaveValue("Edição de A.")
        })
        it("sem Web Locks, salvar na aba duplicada não apaga o texto recusado da aba A", async () => {
            Reflect.deleteProperty(navigator, "locks")
            expect(navigator.locks).toBeFalsy()
            await lose()
            const a = { ...sessionStorage }
            await page(a)
            const { ui } = await open()
            // A cópia nasce com o texto de A; o mestre escreve outro por cima e salva.
            await waitFor(() => expect(text()).toHaveValue("Meu texto."))
            write("Texto de B.")
            await waitFor(() => expect(server.dto.request.description).toBe("Texto de B."))
            await waitFor(() => expect(unsaved()).toHaveLength(0))
            ui.unmount()
            await page(a)
            await open()
            await screen.findByRole("button", { name: "Manter o meu texto" })
            expect(text()).toHaveValue("Meu texto.")
            expect(server.dto.request.description).toBe("Texto de B.")
            click("Manter o meu texto")
            await waitFor(() => expect(server.dto.request.description).toBe("Meu texto."))
            await waitFor(() => expect(unsaved()).toHaveLength(0))
        })
    })
    it.each([
        ["Manter o meu texto", "Meu texto."],
        ["Usar o texto salvo", "Da outra janela."],
    ])("conflito preserva os dois textos até a escolha: %s", async (choice, final) => {
        await open()
        set({ revision: 5, request: { ...blank, description: "Da outra janela." } })
        write("Meu texto.")
        await screen.findByRole("button", { name: choice })
        expect(text()).toHaveValue("Meu texto.")
        await screen.findByText(/Da outra janela\./)
        expect(server.dto.request.description).toBe("Da outra janela.")
        click(choice)
        await waitFor(() => expect([text().getAttribute("disabled"), (text() as HTMLTextAreaElement).value, server.dto.request.description]).toEqual([null, final, final]))
    })
    it("perder a resposta da geração repete a mesma operação", async () => {
        await open()
        server.fail = new Error("rede")
        click("Gerar descrição com IA")
        confirm("Gerar descrição")
        await within(screen.getByRole("alertdialog")).findByRole("alert")
        server.fail = undefined
        confirm("Gerar descrição")
        await screen.findByText(/Gerando a descrição/)
        const operations = calls("generate").map(([, , { headers }]) => headers["X-Operation"])
        expect(operations).toHaveLength(2)
        expect(operations[0]).toBe(operations[1])
    })
    it("cena já jogada mostra a descrição só para consulta", async () => {
        set({ canEdit: false, revision: 1, request: { ...blank, description: "Praça." } })
        await open()
        expect(text()).toBeDisabled()
        expect(screen.queryByRole("button", { name: /Gerar/ })).toBeNull()
        expect(screen.getByRole("button", { name: "Solicitar planta" })).toBeDisabled()
    })
    it("mostra o erro da leitura com nova tentativa", async () => {
        http.get.mockRejectedValueOnce(refused("Fora do ar.", "INTERNAL", 500))
        renderWithQueryClient(<BattlemapWindow campaign={{ id: "c" } as Campaign} sceneId="estrada" close={vi.fn()} />)
        await screen.findByText("Não foi possível abrir a descrição da cena.")
        click(/Tentar/)
        expect(await screen.findByLabelText("Descrição")).toBeTruthy()
    })
})
