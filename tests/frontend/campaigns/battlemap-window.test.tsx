/** @vitest-environment happy-dom */
import { it, expect, vi, beforeEach, afterEach, describe } from "vitest"
import { render, screen, fireEvent, cleanup, within, waitFor } from "@testing-library/react"
import { WindowProvider } from "@/core/context/window-context"
import { append } from "@/features/campaigns/battlemaps/geometry"
import { currentHolds } from "@/features/desktop/update-activity"
import type { ReactNode } from "react"
import BattlemapWindow from "@/features/campaigns/components/battlemaps/BattlemapWindow"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import type { Campaign } from "@/features/campaigns/types"
import type { Availability, Draft } from "@/features/campaigns/battlemaps/schema"
import type { RunOptions } from "@/features/campaigns/hooks/useCampaignBattlemaps"

const m = vi.hoisted(() => ({
    draft: undefined as Draft | undefined,
    id: undefined as string | undefined,
    forbidden: false,
    busy: false,
    pendingCmd: undefined as string | undefined,
    list: [] as { _id: string; name: string; job?: string; saved?: number; updated?: string }[],
    loading: { list: false, draft: false, capacity: false },
    target: "",
    scenes: [] as { id: string; name: string; revision: number; mapVersionId: string }[],
    view: undefined as { stamp: string; graph: ReturnType<typeof emptyGraph> } | undefined,
    run: vi.fn(),
    request: vi.fn(),
    edit: vi.fn(),
    open: vi.fn(),
    pick: vi.fn(),
    error: undefined as string | undefined,
    capacity: undefined as Availability | undefined,
    /** Imagens cuja leitura a viewport simulada segura ("carregando") ou rejeita; as demais decodificam na hora. */
    slow: [] as string[],
    broken: [] as string[],
}))
vi.mock("@/features/campaigns/hooks/useCampaignBattlemaps", () => ({ useCampaignBattlemaps: () => m }))
vi.mock("@/components/ui/glass-window", () => ({
    GlassWindow: ({ children, isMinimized, onMinimize, onClose }: { children: ReactNode; isMinimized: boolean; onMinimize: () => void; onClose: () => void }) => (
        <>
            <button onClick={onMinimize}>{isMinimized ? "Restaurar" : "Minimizar"}</button>
            {!isMinimized && <button onClick={onClose}>Fechar janela</button>}
            {children}
        </>
    ),
}))
vi.mock("@/features/campaigns/components/maps/SceneViewport", async () => {
    const { useEffect, useState } = await vi.importActual<typeof import("react")>("react")
    // Controle simulado: qualquer método existe e devolve uma função de desfazer.
    const control = new Proxy({}, { get: () => () => () => {} })
    return {
        SceneViewport: ({
            map,
            onControl,
            onReady,
        }: {
            map: { image: string }
            onControl?: (c: unknown) => void
            onReady?: (ok: boolean) => void
        }) => {
            const [retry, again] = useState(0)
            const held = m.slow.includes(map.image),
                failed = m.broken.includes(map.image)
            useEffect(() => {
                if (held) return
                if (failed) return onReady?.(false)
                onControl?.(control)
                onReady?.(true)
                return () => onControl?.(null)
            }, [map.image, onControl, onReady, held, failed, retry])
            return (
                <>
                    <span data-testid="viewport">{map.image}</span>
                    {failed && (
                        <button
                            onClick={() => {
                                m.broken = m.broken.filter((i) => i !== map.image)
                                again(retry + 1)
                            }}
                        >
                            Falha ao abrir. Tentar novamente
                        </button>
                    )}
                </>
            )
        },
    }
})
const settings = { name: "Castelo de strahd", description: "Três câmaras", style: "", rows: 30, columns: 40, unit: "m" as const, distance: 1.5 }
const plan = { rooms: [{ x: 0, y: 0, w: 8, h: 8, name: "Salão" }], openings: [], lights: [] }
const on = (): Availability => ({ plan: { available: true }, vision: { available: true }, image: { available: true }, configurable: true })
const close = vi.fn()
const view = () => (
    <WindowProvider>
        <BattlemapWindow campaign={{ id: "c" } as Campaign} close={close} />
    </WindowProvider>
)
const click = (label: string | RegExp) => fireEvent.click(screen.getByRole("button", { name: label }))
const dialog = () => screen.getByRole("alertdialog")
const confirmIn = (label: string | RegExp) => fireEvent.click(within(dialog()).getByRole("button", { name: label }))
const native = { alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn() }
/** Rascunho da captura: arte pronta, sem análise (`checked: false`), sem aprovação. */
const capture = (): Draft => ({
    id: "a",
    revision: 9,
    settings,
    upload: false,
    width: 2800,
    height: 2100,
    grid: initialGrid,
    current: { graph: emptyGraph(), plan, checked: false, asset: "art", resolved: [], rejected: [], lights: [], issues: [] },
    accepted: { graph: emptyGraph(), plan, checked: false, resolved: [], rejected: [], lights: [], issues: [] },
})
beforeEach(() => {
    vi.clearAllMocks()
    for (const k of ["alert", "confirm", "prompt"] as const) vi.stubGlobal(k, native[k])
    Object.assign(m, {
        forbidden: false,
        busy: false,
        pendingCmd: undefined,
        scenes: [],
        target: "",
        view: undefined,
        list: [],
        id: "a",
        error: undefined,
        loading: { list: false, draft: false, capacity: false },
        capacity: on(),
        draft: capture(),
        slow: [],
        broken: [],
    })
})
afterEach(() => {
    for (const fn of Object.values(native)) expect(fn).not.toHaveBeenCalled()
    cleanup()
    vi.unstubAllGlobals()
})

describe("rascunho da captura com a conferência por IA desativada", () => {
    beforeEach(() => {
        m.capacity = { ...on(), vision: { available: false, reason: "disabled" } }
    })
    it("aprova manualmente: diálogo, cancelar sem efeito e confirmar chama approve", async () => {
        render(view())
        const approve = screen.getByRole("button", { name: "Aprovar revisão" })
        expect(approve).toBeEnabled()
        expect(screen.getByRole("button", { name: "Conferir com IA" })).toBeDisabled()
        expect(screen.getByText("Conferência por IA desativada. Você pode aprovar o mapa manualmente.")).toBeTruthy()
        expect(screen.getByRole("link", { name: /Abrir configuração/ }).getAttribute("href")).toBe("/integracoes/ia?aba=battlemaps")
        approve.focus()
        fireEvent.click(approve)
        expect(within(dialog()).getByText(/sem análise por IA/)).toBeTruthy()
        confirmIn("Voltar")
        expect(screen.queryByRole("alertdialog")).toBeNull()
        expect(m.run).not.toHaveBeenCalled()
        await waitFor(() => expect(document.activeElement).toBe(approve))
        fireEvent.click(approve)
        confirmIn("Aprovar revisão")
        expect(m.run).toHaveBeenCalledWith("approve", undefined, expect.objectContaining({ onSuccess: expect.any(Function) }))
    })
    it("só mostra o link de configuração para quem pode configurar", () => {
        m.capacity = { ...m.capacity!, configurable: false }
        render(view())
        expect(screen.getByText("Conferência por IA desativada. Você pode aprovar o mapa manualmente.")).toBeTruthy()
        expect(screen.queryByRole("link", { name: /Abrir configuração/ })).toBeNull()
    })
    it("mostra o erro dentro do diálogo e mantém o trabalho; fecha no sucesso", () => {
        m.run.mockImplementationOnce((_cmd: string, _input: unknown, o: RunOptions) => o.onError?.("Revisão desatualizada."))
        render(view())
        click("Aprovar revisão")
        confirmIn("Aprovar revisão")
        expect(within(dialog()).getByRole("alert").textContent).toContain("Revisão desatualizada.")
        m.run.mockImplementationOnce((_cmd: string, _input: unknown, o: RunOptions) => o.onSuccess?.(capture()))
        confirmIn("Aprovar revisão")
        expect(screen.queryByRole("alertdialog")).toBeNull()
    })
})
describe("avisos das confirmações", () => {
    it.each([
        ["Conferir com IA", "review", /cobrança/],
        ["Repetir arte", "image", /cobrança/],
    ])("%s avisa da cobrança", (label, cmd, text) => {
        Object.assign(m.draft!, { accepted: m.draft!.current })
        render(view())
        click(label)
        expect(within(dialog()).getByText(text)).toBeTruthy()
        confirmIn(label === "Conferir com IA" ? "Conferir com IA" : "Gerar outra arte")
        expect(m.run).toHaveBeenCalledWith(cmd, undefined, expect.anything())
    })
    it("descartar candidata e restaurar mapa salvo avisam da perda", () => {
        const ui = render(view())
        click("Descartar candidata")
        expect(within(dialog()).getByText(/serão perdidas/)).toBeTruthy()
        confirmIn("Descartar candidata")
        expect(m.run).toHaveBeenCalledWith("discard", undefined, expect.anything())
        ui.unmount()
        m.run.mockClear()
        const approved = { ...capture(), lastSaved: { ...capture().current, asset: "old" } }
        approved.current.approval = "manual"
        approved.accepted = approved.current
        m.draft = approved
        render(view())
        click("Restaurar mapa salvo")
        expect(within(dialog()).getByText(/será perdida/)).toBeTruthy()
        confirmIn("Restaurar mapa salvo")
        expect(m.run).toHaveBeenCalledWith("discard", undefined, expect.anything())
    })
    it("sair com ajustes locais pede confirmação sem caixa nativa", () => {
        m.draft!.current.issues = [{ a: { x: 100, y: 100 }, b: { x: 100, y: 400 }, message: "Nova parede", doors: [], key: "x" }]
        render(view())
        click("Manter e marcar revisada")
        click("Fechar janela")
        expect(within(dialog()).getByText(/serão perdidos/)).toBeTruthy()
        confirmIn("Voltar")
        expect(close).not.toHaveBeenCalled()
        click("Fechar janela")
        confirmIn("Sair e descartar")
        expect(close).toHaveBeenCalled()
    })
    it("não exibe textos de cota", () => {
        render(view())
        expect(document.body.textContent).not.toMatch(/restante|libera em|Cota/)
    })
})
describe("solicitar", () => {
    beforeEach(() => {
        m.draft = undefined
        m.id = undefined
    })
    it("retém a descrição ao minimizar e solicita a planta num clique, com aviso de cobrança", () => {
        render(view())
        fireEvent.change(screen.getByLabelText("Nome"), { target: { value: settings.name } })
        fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: settings.description } })
        click("Minimizar")
        click(/Restaurar/)
        click("Solicitar planta")
        expect(within(dialog()).getByText(/cobrança/)).toBeTruthy()
        confirmIn("Solicitar planta")
        // Sem mexer no seletor, a criação avulsa continua sendo de interior.
        expect(m.request).toHaveBeenCalledWith({ ...settings, environment: "indoor" }, expect.objectContaining({ onError: expect.any(Function) }), { repair: true })
        expect(m.run).not.toHaveBeenCalled()
    })
    it("escolhe o ambiente na criação avulsa, e a confirmação diz o que será desenhado", () => {
        render(view())
        fireEvent.change(screen.getByLabelText("Nome"), { target: { value: "Praça" } })
        fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Praça com um poço" } })
        fireEvent.click(screen.getByRole("radio", { name: "Exterior" }))
        click("Solicitar planta")
        expect(within(dialog()).getByText(/sem salas nem portas/)).toBeTruthy()
        fireEvent.click(within(dialog()).getByRole("checkbox", { name: /Corrigir automaticamente.*até 1 chamada extra/ }))
        confirmIn("Solicitar planta")
        expect(m.request).toHaveBeenCalledWith(expect.objectContaining({ environment: "outdoor", description: "Praça com um poço" }), expect.anything(), { repair: false })
    })
    it("separa novo mapa da retomada e mostra skeleton da lista", () => {
        m.loading.list = true
        const ui = render(view())
        expect(screen.getByTestId("battlemap-list-skeleton")).toBeTruthy()
        m.loading.list = false
        m.list = [{ _id: "x", name: "Cripta", saved: 1, updated: "2026-12-20T10:00:00Z" }]
        ui.rerender(view())
        fireEvent.click(screen.getByText("Cripta"))
        expect(m.open).toHaveBeenCalledWith("x")
    })
    it("mostra skeleton do rascunho enquanto carrega", () => {
        m.id = "a"
        render(view())
        expect(screen.getByTestId("battlemap-draft-skeleton")).toBeTruthy()
    })
})
describe("ajustar o pedido de um rascunho", () => {
    /** A etapa entra depois de a anterior sair. */
    const openRequest = async () => {
        fireEvent.click(within(screen.getByRole("list", { name: "Etapas do battlemap" })).getByText("Solicitar"))
        await screen.findByLabelText("Descrição")
    }
    it("guarda texto e ambiente sem recomeçar, e a mudança sobrevive à consulta de outra etapa", async () => {
        render(view())
        await openRequest()
        fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Praça aberta" } })
        fireEvent.click(screen.getByRole("radio", { name: "Exterior" }))
        fireEvent.click(within(screen.getByRole("list", { name: "Etapas do battlemap" })).getByText("Planta"))
        await waitFor(() => expect(screen.queryByLabelText("Descrição")).toBeNull())
        await openRequest()
        expect(screen.getByLabelText("Descrição")).toHaveValue("Praça aberta")
        m.run.mockImplementationOnce((_cmd: string, _input: unknown, o: RunOptions) => o.onSuccess?.(capture()))
        click("Guardar pedido")
        expect(m.run).toHaveBeenCalledWith("describe", { description: "Praça aberta", style: "", environment: "outdoor" }, expect.anything())
        expect(screen.queryByRole("button", { name: "Guardar pedido" })).toBeNull()
    })
    it("com o pedido por guardar, nenhuma geração usa o texto antigo e a saída pergunta", async () => {
        render(view())
        await openRequest()
        fireEvent.change(screen.getByLabelText("Descrição"), { target: { value: "Outra" } })
        expect(screen.getByText(/Guarde ou desfaça os ajustes/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Repetir planta" })).toBeNull()
        click("Fechar janela")
        expect(close).not.toHaveBeenCalled()
        confirmIn("Voltar")
        click("Desfazer mudanças")
        expect(screen.getByLabelText("Descrição")).toHaveValue(settings.description)
        click("Fechar janela")
        expect(close).toHaveBeenCalledOnce()
    })
    it("a revisão lista os elementos da planta aberta", () => {
        m.draft!.current.plan = { environment: "outdoor", rooms: [], openings: [], lights: [], paths: [{ name: "Estrada de terra", width: 2, points: [{ x: 0, y: 2 }, { x: 15, y: 2 }] }], features: [{ name: "Quadro de avisos", kind: "object", x: 5, y: 5, w: 1, h: 1 }], solids: [] }
        render(view())
        for (const name of ["Estrada de terra", "Quadro de avisos"]) expect(screen.getByRole("button", { name })).toBeTruthy()
    })
})
it("durante a geração da arte mantém a prévia da planta e bloqueia as ações", () => {
    m.draft = { ...capture(), job: "j", running: "image" }
    m.draft.current = { ...m.draft.current, asset: undefined }
    m.draft.accepted = m.draft.current
    m.busy = true
    render(view())
    expect(screen.getAllByText(/Gerando a arte/).length).toBeGreaterThan(0)
    expect(screen.getByText(/versions\/9\/reference/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Gerar arte" })).toBeNull()
    expect(screen.getByRole("button", { name: "Editar paredes" })).toBeTruthy()
})
describe("editor", () => {
    beforeEach(() => {
        m.draft!.current.checked = true
        m.draft!.current.issues = [{ a: { x: 100, y: 100 }, b: { x: 100, y: 400 }, message: "Nova parede", doors: [], key: "x" }]
    })
    it("ajuste feito no mapa, sem digitar, impede a atualização do desktop até ser desfeito ou guardado", () => {
        const ui = render(view())
        expect(currentHolds()).toEqual([])
        click("Aceitar sugestão")
        expect(currentHolds()).toEqual(["map"])
        click("Desfazer")
        expect(currentHolds()).toEqual([])
        click("Refazer")
        expect(currentHolds()).toEqual(["map"])
        m.edit.mockImplementationOnce((_: unknown, __: unknown, done: () => void) => done())
        click("Guardar ajustes")
        expect(currentHolds()).toEqual([])
        click("Desfazer")
        click("Refazer")
        ui.unmount()
        expect(currentHolds()).toEqual([])
    })
    it("aprova somente depois de guardar a correção; desfaz e refaz localmente", () => {
        render(view())
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeDisabled()
        click("Aceitar sugestão")
        click("Desfazer")
        expect(screen.getAllByText(/Nova parede/).length).toBeGreaterThan(0)
        click("Refazer")
        click("Guardar ajustes")
        expect(m.edit.mock.calls[0][1].graph.walls).toHaveLength(1)
        expect(m.edit.mock.calls[0][1].resolved).toEqual(["x"])
        expect(m.draft?.current.graph.walls).toHaveLength(0)
    })
    it("aceitar sugestão que substitui parede abre o diálogo; cancelar não altera a geometria", () => {
        m.draft!.current.issues[0].target = "w"
        render(view())
        click("Aceitar sugestão")
        expect(within(dialog()).getByText("Substituir esta parede e seus vãos?")).toBeTruthy()
        confirmIn("Voltar")
        expect(screen.queryByRole("button", { name: "Guardar ajustes" })).toBeNull()
        click("Aceitar sugestão")
        confirmIn(/Substituir parede/)
        expect(screen.getByRole("button", { name: "Guardar ajustes" })).toBeTruthy()
    })
    it("testa passagem localmente e remove interface ao revogar", () => {
        const ui = render(view())
        click("Só imagem")
        click("Ver sobreposição")
        click("Testar passagem")
        expect(screen.getByText("Reposicionar")).toBeTruthy()
        expect(screen.getByRole("slider")).toBeTruthy()
        expect(m.run).not.toHaveBeenCalled()
        m.forbidden = true
        ui.rerender(view())
        expect(screen.queryByText(/Castelo/)).toBeNull()
        expect(screen.getByText(/Acesso à preparação/)).toBeTruthy()
    })
})
describe("aplicar à cena", () => {
    const savedDraft = () => {
        const d = capture()
        d.current.approval = "manual"
        Object.assign(d, { accepted: d.current, saved: 2, versionId: "v" })
        return d
    }
    it("nova cena: confirmação, cancelamento e aplicação privada", () => {
        m.draft = savedDraft()
        render(view())
        expect(screen.getByText("Aprovado manualmente", { selector: "div" })).toBeTruthy()
        click("Aplicar como preparação privada")
        expect(within(dialog()).getByText(/preparação privada/)).toBeTruthy()
        confirmIn("Voltar")
        expect(m.run).not.toHaveBeenCalled()
        click("Aplicar como preparação privada")
        confirmIn("Aplicar à cena")
        expect(m.run).toHaveBeenCalledWith("apply", expect.objectContaining({ replace: false }), expect.anything())
    })
    it("cena existente com substituição pelo Switch", () => {
        m.draft = savedDraft()
        const graph = emptyGraph()
        append(graph, { a: { x: 70, y: 70 }, b: { x: 70, y: 350 } })
        m.scenes = [{ id: "s", name: "Salão", revision: 1, mapVersionId: "v" }]
        m.target = "s"
        m.view = { stamp: "st", graph }
        render(view())
        fireEvent.click(screen.getByRole("switch"))
        click("Substituir preparação")
        expect(within(dialog()).getByText("Substituir a preparação de Salão?")).toBeTruthy()
        confirmIn("Substituir preparação")
        expect(m.run).toHaveBeenCalledWith("apply", expect.objectContaining({ sceneId: "s", replace: true }), expect.anything())
    })
    it("exige confirmação da nova base antes de aplicar à cena renomeada", () => {
        m.draft = Object.assign(savedDraft(), { scene: "s", sceneRevision: 1, stamp: "xy" })
        m.scenes = [{ id: "s", name: "Depois", revision: 2, mapVersionId: "v" }]
        m.target = "s"
        m.view = { stamp: "xy", graph: emptyGraph() }
        render(view())
        expect(screen.getByRole("button", { name: "Aplicar como preparação privada" })).toBeDisabled()
        click("Atualizar base da cena")
        confirmIn("Voltar")
        expect(m.run).not.toHaveBeenCalled()
        click("Atualizar base da cena")
        confirmIn("Atualizar base")
        expect(m.run).toHaveBeenCalledWith(
            "refresh-base",
            { sceneId: "s", revision: 2, name: "Depois", stamp: "xy", replace: false },
            expect.anything(),
        )
    })
})
describe("consulta de etapa e prévia (rodada 1)", () => {
    const planApproved = () => {
        const d = capture()
        d.current = { ...d.current, asset: undefined }
        d.accepted = d.current
        return d
    }
    const stepper = () => within(screen.getByRole("list", { name: "Etapas do battlemap" }))
    it("consultar a Planta e avançar pelo rodapé abre a Revisão com a arte quando ela fica pronta", () => {
        m.draft = planApproved()
        const ui = render(view())
        fireEvent.click(stepper().getByText("Planta"))
        expect(screen.getByTestId("viewport").textContent).toMatch(/versions\/9\/reference$/)
        expect(screen.queryByRole("button", { name: "Gerar arte" })).toBeNull()
        click("Voltar para Arte")
        click("Gerar arte")
        m.run.mockImplementationOnce((_cmd: string, _input: unknown, o: RunOptions) => o.onSuccess?.(planApproved()))
        confirmIn("Gerar arte")
        expect(m.run).toHaveBeenCalledWith("image", undefined, expect.anything())
        fireEvent.click(stepper().getByText("Planta"))
        m.draft = { ...capture(), revision: 11 }
        ui.rerender(view())
        expect(screen.getByTestId("viewport").textContent).toMatch(/versions\/11\/image$/)
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeEnabled()
    })
    it("consultando a Planta com a arte pronta não oferece aprovar nem ações secundárias", () => {
        render(view())
        fireEvent.click(stepper().getByText("Planta"))
        expect(screen.getByTestId("viewport").textContent).toMatch(/reference$/)
        expect(screen.queryByRole("button", { name: "Aprovar revisão" })).toBeNull()
        expect(screen.queryByRole("button", { name: "Conferir com IA" })).toBeNull()
        click("Voltar para Revisão")
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeEnabled()
    })
    it("reserva sem mudança de conteúdo mantém a prévia; conteúdo novo mantém a anterior até decodificar e só então libera aprovar", () => {
        m.draft = planApproved()
        const first = "/api/campaigns/c/battlemaps/a/versions/9/reference",
            art = "/api/campaigns/c/battlemaps/a/versions/11/image"
        m.slow = [art]
        const ui = render(view())
        expect(screen.getByTestId("viewport").textContent).toBe(first)
        m.draft = { ...planApproved(), revision: 10, job: "j", running: "image" }
        ui.rerender(view())
        expect(screen.getByTestId("viewport").textContent).toBe(first)
        expect(screen.queryByTestId("battlemap-previous-preview")).toBeNull()
        m.draft = { ...capture(), revision: 11 }
        ui.rerender(view())
        expect(screen.getByTestId("viewport").textContent).toMatch(/versions\/11\/image$/)
        expect(screen.getByTestId("battlemap-previous-preview").getAttribute("src")).toBe(first)
        // A planta anterior ainda está na tela: aprovar a revisão fica bloqueado.
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeDisabled()
        expect(screen.getByText("Aguarde a arte atual aparecer na prévia para aprovar.")).toBeTruthy()
        m.slow = []
        m.draft = { ...capture(), revision: 11 }
        ui.rerender(view())
        expect(screen.queryByTestId("battlemap-previous-preview")).toBeNull()
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeEnabled()
    })
    it("sem prévia anterior, mostra skeleton estruturado enquanto decodifica", () => {
        m.slow = ["/api/campaigns/c/battlemaps/a/versions/9/image"]
        render(view())
        expect(screen.getByTestId("battlemap-preview-loading")).toBeTruthy()
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeDisabled()
    })
    it("Arte desmarcada antes de a imagem decodificar mantém a aprovação bloqueada até reexibir a camada", () => {
        const art = "/api/campaigns/c/battlemaps/a/versions/9/image"
        m.slow = [art]
        const ui = render(view())
        const layer = () => screen.getByRole("checkbox", { name: "Arte" })
        fireEvent.click(layer())
        expect(layer()).not.toBeChecked()
        m.slow = []
        ui.rerender(view())
        expect(screen.queryByTestId("battlemap-preview-loading")).toBeNull()
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeDisabled()
        // A arte já carregou: o rodapé pede para reexibir a camada, não para aguardar.
        expect(screen.getByText("Ative Arte em Camadas ou selecione Só imagem para aprovar.")).toBeTruthy()
        expect(screen.queryByText("Aguarde a arte atual aparecer na prévia para aprovar.")).toBeNull()
        fireEvent.click(layer())
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeEnabled()
        fireEvent.click(layer())
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeDisabled()
        click("Só imagem")
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeEnabled()
    })
    it("Ver aceita logo após aprovar a primeira planta busca a revisão que tem a planta aceita", () => {
        const fresh = capture()
        fresh.current = { ...fresh.current, asset: undefined }
        delete fresh.accepted
        m.draft = fresh
        const ui = render(view())
        expect(screen.queryByRole("button", { name: "Ver aceita" })).toBeNull()
        m.draft = { ...fresh, revision: 10, accepted: fresh.current }
        ui.rerender(view())
        expect(screen.getByTestId("viewport").textContent).toMatch(/versions\/9\/reference$/)
        click("Ver aceita")
        expect(screen.getByTestId("viewport").textContent).toMatch(/versions\/10\/accepted$/)
        // Uma reserva que só muda o job não move nenhuma das duas URLs.
        m.draft = { ...fresh, revision: 11, accepted: fresh.current, job: "j", running: "image" }
        ui.rerender(view())
        expect(screen.getByTestId("viewport").textContent).toMatch(/versions\/10\/accepted$/)
    })
    it("falha na leitura da arte mostra o aviso e o repetir sobre a prévia retida, e recupera ao repetir", () => {
        m.draft = { ...capture(), current: { ...capture().current, asset: undefined }, accepted: { ...capture().current, asset: undefined } }
        const ui = render(view())
        const art = "/api/campaigns/c/battlemaps/a/versions/11/image"
        m.broken = [art]
        m.draft = { ...capture(), revision: 11 }
        ui.rerender(view())
        expect(screen.queryByTestId("battlemap-previous-preview")).toBeNull()
        expect(screen.queryByTestId("battlemap-preview-loading")).toBeNull()
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeDisabled()
        click("Falha ao abrir. Tentar novamente")
        expect(screen.getByTestId("viewport").textContent).toBe(art)
        expect(screen.getByRole("button", { name: "Aprovar revisão" })).toBeEnabled()
    })
})
it("aplicar numa cena de outra versão avisa da troca de mapa e escala e das contagens", () => {
    const d = capture()
    d.current.approval = "manual"
    Object.assign(d, { accepted: d.current, saved: 2, versionId: "v" })
    m.draft = d
    const graph = emptyGraph()
    append(graph, { a: { x: 70, y: 70 }, b: { x: 70, y: 350 } })
    m.scenes = [{ id: "s", name: "Salão", revision: 1, mapVersionId: "outra" }]
    m.target = "s"
    m.view = { stamp: "st", graph }
    render(view())
    click("Substituir preparação")
    const box = dialog()
    expect(box.textContent).toContain("O mapa e a escala privados da cena também serão trocados")
    expect(box.textContent).toContain("Serão substituídas 1 paredes e 0 portas")
    expect(box.textContent).toMatch(/Paredes: \d+ adicionadas, \d+ mantidas e \d+ removidas/)
})
