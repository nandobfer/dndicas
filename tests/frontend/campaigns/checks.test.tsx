/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { QueryClient } from "@tanstack/react-query"
import { useContext } from "react"
import { ChecksContext } from "@/features/campaigns/hooks/useCampaignChecks"
import { CheckPrompt, CheckProvider } from "@/features/campaigns/components/checks/CheckPrompt"
import { CheckPanel, type CheckPreset } from "@/features/campaigns/components/checks/CheckPanel"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import { mergeChecks, type CheckTargetView, type CheckView } from "@/features/campaigns/checks/schema"
import type { ActorView } from "@/features/campaigns/combat/schema"
import type { Entry } from "@/features/campaigns/dice/schema"
import type { Campaign } from "@/features/campaigns/types"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { api } from "@/lib/api"
const toast = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/api", () => ({ api: { get: vi.fn() } }))

const hex = (c: string) => c.repeat(24)
const members = [
    { id: "gm", role: "owner", name: "Mestre" },
    { id: "lia", role: "player", name: "Lia" },
    { id: "rui", role: "player", name: "Rui" },
]
const campaign = (role: "owner" | "player") =>
    ({ id: "c", me: { id: role === "owner" ? "gm" : "lia", userId: role, role, primaryColor: "#eeeeee" }, members }) as unknown as Campaign
const result: Entry = {
    sequence: 1,
    author: { name: "Lia", memberId: "lia", primaryColor: "#ffffff" },
    result: rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "normal", modifier: 0 }, { randomInt: () => 7 }),
}
const target = (extra: Partial<CheckTargetView> = {}): CheckTargetView => ({
    operation: "11111111-1111-4111-8111-111111111111",
    memberId: "lia",
    name: "Aria",
    status: "pending",
    parts: [
        { label: "Sabedoria", value: 2 },
        { label: "Névoa", value: -2 },
    ],
    ...extra,
})
const check = (extra: Partial<CheckView> = {}): CheckView => ({
    id: hex("c"),
    revision: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    kind: "skill",
    choice: "Percepção",
    mode: "advantage",
    modifierParts: [],
    visibility: "private",
    reason: "Algo se move no escuro",
    targets: [target()],
    ...extra,
})
const actors = [
    { id: `character:${hex("a")}`, key: `character:${hex("a")}`, kind: "character", member: "lia", name: "Aria" },
    { id: `character:${hex("b")}`, key: `character:${hex("b")}`, kind: "character", member: "rui", name: "Bruno" },
    { id: `npc:${hex("d")}`, key: `npc:${hex("d")}`, kind: "npc", name: "Goblin" },
] as unknown as ActorView[]
const send = vi.fn()
let room: TableSession
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }))
const items = (rows: CheckView[]) => vi.mocked(api.get).mockResolvedValue({ data: { data: { items: rows } } })
function setup(role: "owner" | "player", first?: CheckPreset) {
    let preset = first
    const c = campaign(role)
    room = new TableSession(c, "s", 1, new QueryClient(), vi.fn())
    room.send = send
    room.ready = true
    function Panel() {
        const checks = useContext(ChecksContext)!
        return role === "owner" ? <CheckPanel campaign={c} checks={checks} actors={actors} preset={preset} /> : <CheckPrompt campaign={c} />
    }
    const ui = () => (
        <TableContext.Provider value={room}>
            <CheckProvider campaign={c}>
                <Panel />
                <button>Mapa</button>
            </CheckProvider>
        </TableContext.Provider>
    )
    const { rerender } = render(ui())
    return (next = preset) => {
        preset = next
        rerender(ui())
    }
}
const event = (m: object) => act(() => room.receive(m as never))
beforeEach(() => {
    vi.clearAllMocks()
    items([])
})
afterEach(() => {
    cleanup()
    vi.useRealTimers()
    localStorage.clear()
})

describe("jogador", () => {
    it("mostra motivo, parcelas, modo e quem vê o resultado, e responde uma vez só no clique duplo", async () => {
        items([check()])
        setup("player")
        const card = await screen.findByRole("article", { name: "Percepção de Aria" })
        for (const text of ["Algo se move no escuro", "Sabedoria +2", "Vantagem", "Só você e o mestre verão o resultado."]) expect(within(card).getByText(text)).toBeTruthy()
        expect(card.textContent).not.toContain("CD")
        click("Rolar Percepção")
        fireEvent.click(screen.getByRole("button", { name: "Rolar Percepção" }))
        expect(send).toHaveBeenCalledOnce()
        expect(send).toHaveBeenCalledWith({ type: "check-roll", operation: target().operation, check: hex("c") })
        event({ type: "check-state", check: check({ revision: 2, targets: [target({ status: "done", result })] }) })
        event({ type: "check-ack", operation: target().operation })
        expect(screen.getByText("7")).toBeTruthy()
        expect(screen.queryByText(/Sucesso|Falha/)).toBeNull()
        click("Fechar Percepção")
        await waitFor(() => expect(screen.queryByRole("article")).toBeNull())
    })
    it("às cegas, avisa que o resultado foi para o mestre", async () => {
        items([check({ visibility: "secret" })])
        setup("player")
        await screen.findByText("Só o mestre verá o resultado.")
        event({ type: "check-state", check: check({ visibility: "secret", revision: 2, targets: [target({ status: "done" })] }) })
        expect(screen.getByText("Resultado enviado ao mestre.")).toBeTruthy()
    })
    it("pode ser recolhido, mostra o cancelamento e não exibe pedidos encerrados antes da entrada", async () => {
        items([check(), check({ id: hex("e"), choice: "Furtividade", targets: [target({ operation: "22222222-2222-4222-8222-222222222222", status: "done", result })] })])
        setup("player")
        await screen.findByRole("article", { name: "Percepção de Aria" })
        expect(screen.queryByRole("article", { name: /Furtividade/ })).toBeNull()
        click(/Recolher testes/)
        expect(screen.queryByRole("article")).toBeNull()
        click(/Mostrar testes/)
        event({ type: "check-state", check: check({ revision: 2, targets: [target({ status: "cancelled" })] }) })
        expect(screen.getByText("Teste cancelado.")).toBeTruthy()
    })
    it("às cegas já respondido: a confirmação volta ao recarregar, sem resultado", async () => {
        const blind = check({ visibility: "secret", revision: 2, targets: [target({ status: "done" })] })
        items([blind])
        setup("player")
        const card = await screen.findByRole("article", { name: "Percepção de Aria" })
        expect(within(card).getByText("Resultado enviado ao mestre.")).toBeTruthy()
        expect(card.textContent).not.toMatch(/CD|Sucesso|Falha|\d/)
    })
    it("fecha a confirmação no servidor: some na hora, continua fechada ao recarregar e volta se a gravação for recusada", async () => {
        const blind = (extra: object = {}, revision = 2) => check({ visibility: "secret", revision, targets: [target({ status: "done", ...extra })] })
        items([blind()])
        setup("player")
        await screen.findByRole("article")
        click("Fechar Percepção")
        await waitFor(() => expect(screen.queryByRole("article")).toBeNull())
        const sent = send.mock.lastCall![0]
        expect(sent).toEqual({ type: "check-dismiss", operation: expect.any(String), check: hex("c"), target: target().operation })
        event({ type: "check-refused", operation: sent.operation })
        await screen.findByRole("article")
        click("Fechar Percepção")
        event({ type: "check-state", check: blind({ dismissed: true }, 3) })
        event({ type: "check-ack", operation: send.mock.lastCall![0].operation })
        await waitFor(() => expect(screen.queryByRole("article")).toBeNull())
        cleanup()
        items([blind({ dismissed: true }, 3)])
        const calls = vi.mocked(api.get).mock.calls.length
        setup("player")
        await waitFor(() => expect(vi.mocked(api.get).mock.calls.length).toBeGreaterThan(calls))
        await act(async () => {})
        expect(screen.queryByRole("article")).toBeNull()
        expect(localStorage.length).toBe(0)
    })
    it("com duas confirmações, a fechada em outra aba some aqui e a outra permanece", async () => {
        const other = check({ id: hex("e"), choice: "Furtividade", visibility: "secret", revision: 2, targets: [target({ operation: "22222222-2222-4222-8222-222222222222", status: "done" })] })
        items([check({ visibility: "secret", revision: 2, targets: [target({ status: "done" })] }), other])
        setup("player")
        await screen.findByRole("article", { name: "Percepção de Aria" })
        event({ type: "check-state", check: check({ visibility: "secret", revision: 3, targets: [target({ status: "done", dismissed: true })] }) })
        await waitFor(() => expect(screen.queryByRole("article", { name: "Percepção de Aria" })).toBeNull())
        expect(screen.getByRole("article", { name: "Furtividade de Aria" })).toBeTruthy()
    })
    it("ao reconectar, remove a confirmação às cegas fechada em outra aba e mantém a que segue por fechar", async () => {
        const answered = { visibility: "secret" as const, revision: 2 }
        const other = check({ ...answered, id: hex("e"), choice: "Furtividade", targets: [target({ operation: "22222222-2222-4222-8222-222222222222", status: "done" })] })
        items([check({ ...answered, targets: [target({ status: "done" })] }), other])
        const update = setup("player")
        await screen.findByRole("article", { name: "Percepção de Aria" })
        // Sem o evento: o pedido fechado já saiu dos recentes e não volta na consulta.
        items([other])
        room.admission++
        update()
        await waitFor(() => expect(screen.queryByRole("article", { name: "Percepção de Aria" })).toBeNull())
        expect(screen.getByRole("article", { name: "Furtividade de Aria" })).toBeTruthy()
    })
    it("ao reconectar, pergunta pelos pedidos em aberto e remove o que deixou de existir para o jogador", async () => {
        const other = check({ id: hex("e"), choice: "Furtividade", targets: [target({ operation: "22222222-2222-4222-8222-222222222222" })] })
        items([check(), other])
        const update = setup("player")
        await screen.findByRole("article", { name: "Percepção de Aria" })
        expect(vi.mocked(api.get).mock.calls[0][1]).toMatchObject({ params: {} })
        items([check({ revision: 2, targets: [target({ status: "cancelled" })] })])
        room.admission++
        update()
        expect(await screen.findByText("Teste cancelado.")).toBeTruthy()
        expect(vi.mocked(api.get).mock.lastCall![1]).toMatchObject({ params: { known: [hex("c"), hex("e")].join() } })
        await waitFor(() => expect(screen.queryByRole("article", { name: /Furtividade/ })).toBeNull())
        expect(screen.queryByRole("button", { name: /^Rolar/ })).toBeNull()
    })
    it("reenvia a mesma operação depois de reconectar", async () => {
        items([check()])
        const update = setup("player")
        await screen.findByRole("article")
        click("Rolar Percepção")
        room.admission++
        update()
        await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
        expect(send.mock.calls[1]).toEqual(send.mock.calls[0])
    })
    it("a iniciativa pedida mostra a ficha, avisa que entra na ordem e some da espera quando é encerrada", async () => {
        const asked = (extra: object = {}, revision = 1) =>
            check({ kind: "initiative", choice: "", mode: "normal", visibility: "public", reason: undefined, revision, targets: [target({ parts: [{ label: "Destreza", value: 3 }], ...extra })] })
        items([asked()])
        setup("player")
        const card = await screen.findByRole("article", { name: "Iniciativa de Aria" })
        expect(screen.getByRole("status").textContent).toBe("Iniciativa pedida")
        for (const text of ["Destreza +3", /entra na ordem do combate/]) expect(within(card).getByText(text)).toBeTruthy()
        click("Rolar Iniciativa")
        expect(send).toHaveBeenCalledExactlyOnceWith({ type: "check-roll", operation: target().operation, check: hex("c") })
        event({ type: "check-refused", operation: target().operation })
        event({ type: "check-state", check: asked({ status: "cancelled" }, 2) })
        expect(screen.getByText("Pedido encerrado.")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Rolar Iniciativa" })).toBeNull()
    })
    it("recusa libera o botão, avisa e busca o estado atual", async () => {
        items([check()])
        setup("player")
        await screen.findByRole("article")
        click("Rolar Percepção")
        expect(screen.getByRole("button", { name: "Rolar Percepção" })).toBeDisabled()
        event({ type: "check-refused", operation: target().operation })
        expect(screen.getByRole("button", { name: "Rolar Percepção" })).toBeEnabled()
        expect(toast.error).toHaveBeenCalledOnce()
        await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2))
    })
})
describe("mestre", () => {
    it("pede o teste com CD secreta por padrão e limpa o formulário só depois da confirmação", async () => {
        setup("owner")
        expect(screen.getByRole("button", { name: "Pedir teste" })).toBeDisabled()
        expect(screen.queryByLabelText(/Goblin/)).toBeNull()
        fireEvent.click(screen.getByLabelText("Todos"))
        fireEvent.click(screen.getByLabelText(/Bruno/))
        click("Vantagem")
        click("Secreta")
        click("Modificador")
        fireEvent.change(screen.getByLabelText("Nome do modificador 1"), { target: { value: "Névoa" } })
        fireEvent.change(screen.getByLabelText("Valor do modificador 1"), { target: { value: "-2" } })
        fireEvent.change(screen.getByLabelText("CD (opcional)"), { target: { value: "15" } })
        expect(screen.getByText(/não saberá que existe uma CD/)).toBeTruthy()
        fireEvent.change(screen.getByLabelText("Motivo (opcional)"), { target: { value: "Ruído" } })
        click("Pedir teste")
        expect(send).toHaveBeenCalledOnce()
        const sent = send.mock.calls[0][0]
        expect(sent).toEqual({
            type: "check-open",
            operation: expect.any(String),
            characters: [hex("a")],
            kind: "skill",
            choice: "Percepção",
            mode: "advantage",
            modifierParts: [{ label: "Névoa", value: -2 }],
            visibility: "secret",
            dc: 15,
            showDc: false,
            reason: "Ruído",
        })
        expect(screen.getByLabelText("Motivo (opcional)")).toHaveValue("Ruído")
        event({ type: "check-ack", operation: sent.operation })
        await waitFor(() => expect(screen.getByLabelText("Motivo (opcional)")).toHaveValue(""))
        expect(screen.getByRole("tab", { name: /Em andamento/ })).toHaveAttribute("aria-selected", "true")
    })
    it("trocar de aba, receber uma resposta e ter o pedido recusado não apagam o que foi preenchido", async () => {
        items([check()])
        setup("owner")
        await screen.findByRole("tab", { name: "Em andamento 1" })
        fireEvent.click(screen.getByRole("checkbox", { name: /Aria/ }))
        fireEvent.change(screen.getByLabelText("CD (opcional)"), { target: { value: "15" } })
        fireEvent.change(screen.getByLabelText("Motivo (opcional)"), { target: { value: "Ruído" } })
        fireEvent.click(screen.getByRole("tab", { name: "Em andamento 1" }))
        expect(screen.queryByRole("form", { name: "Pedir teste" })).toBeNull()
        event({ type: "check-state", check: check({ revision: 2, targets: [target({ status: "done", result })] }) })
        fireEvent.click(screen.getByRole("tab", { name: "Novo teste" }))
        click("Pedir teste")
        event({ type: "check-refused", operation: send.mock.lastCall![0].operation })
        expect(await screen.findByText(/O pedido não foi aceito/)).toBeTruthy()
        expect(screen.getByRole("checkbox", { name: /Aria/ })).toBeChecked()
        expect(screen.getByLabelText("CD (opcional)")).toHaveProperty("value", "15")
        expect(screen.getByLabelText("Motivo (opcional)")).toHaveProperty("value", "Ruído")
    })
    it("chega com o personagem do token marcado, mesmo com testes pendentes, e troca só ele no pedido seguinte", async () => {
        items([check()])
        const update = setup("owner", { id: hex("a"), turn: 1 })
        const box = (name: RegExp) => screen.getByRole("checkbox", { name })
        await screen.findByRole("tab", { name: "Em andamento 1" })
        expect(box(/Aria/)).toBeChecked()
        expect(box(/Bruno/)).not.toBeChecked()
        fireEvent.change(screen.getByLabelText("Motivo (opcional)"), { target: { value: "Ruído" } })
        fireEvent.click(screen.getByRole("tab", { name: "Em andamento 1" }))
        update({ id: hex("b"), turn: 2 })
        expect(screen.getByRole("tab", { name: "Novo teste" })).toHaveAttribute("aria-selected", "true")
        expect(box(/Aria/)).not.toBeChecked()
        expect(box(/Bruno/)).toBeChecked()
        expect(screen.getByLabelText("Motivo (opcional)")).toHaveValue("Ruído")
        // O mesmo personagem, pedido de novo, volta a ser marcado.
        fireEvent.click(box(/Bruno/))
        update({ id: hex("b"), turn: 3 })
        expect(box(/Bruno/)).toBeChecked()
    })
    it("a confirmação do envio anterior não apaga o personagem escolhido depois", async () => {
        const update = setup("owner", { id: hex("a"), turn: 1 })
        click("Pedir teste")
        update({ id: hex("b"), turn: 2 })
        // Assíncrono: a confirmação só chega ao formulário depois das promises do envio.
        await act(async () => room.receive({ type: "check-ack", operation: send.mock.lastCall![0].operation } as never))
        expect(screen.getByRole("button", { name: "Pedir teste" })).toHaveAttribute("aria-busy", "false")
        expect(screen.getByRole("checkbox", { name: /Bruno/ })).toBeChecked()
        expect(screen.getByRole("tab", { name: "Novo teste" })).toHaveAttribute("aria-selected", "true")
    })
    it("mostra o erro no próprio campo e não deixa enviar", () => {
        setup("owner")
        fireEvent.click(screen.getByLabelText("Todos"))
        fireEvent.change(screen.getByLabelText("CD (opcional)"), { target: { value: "0" } })
        expect(screen.getByLabelText("CD (opcional)")).toHaveAccessibleDescription("De 1 a 99, sem decimais.")
        expect(screen.getByRole("button", { name: "Pedir teste" })).toBeDisabled()
    })
    it("mostra o estado de cada jogador e cancela um ou todos os pendentes", async () => {
        const op = (n: string) => `${n.repeat(8)}-1111-4111-8111-111111111111`
        items([
            check({
                dc: 15,
                dcShown: false,
                targets: [
                    target({ operation: op("1"), status: "done", result, success: false }),
                    target({ operation: op("2"), memberId: "rui", name: "Bruno" }),
                    target({ operation: op("3"), memberId: "rui", name: "Caio" }),
                ],
            }),
        ])
        setup("owner")
        fireEvent.click(await screen.findByRole("tab", { name: "Em andamento 2" }))
        const card = screen.getByRole("article", { name: "Percepção" })
        expect(within(card).getByText("Falha")).toBeTruthy()
        expect(within(card).getByText("CD 15 · secreta")).toBeTruthy()
        expect(within(card).getAllByText("Aguardando")).toHaveLength(2)
        click("Cancelar o teste de Bruno")
        expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "check-cancel", check: hex("c"), target: op("2") }))
        click("Cancelar pendentes")
        const dialog = await screen.findByRole("alertdialog").catch(() => screen.findByRole("dialog"))
        expect(within(dialog).getByText("2 testes pendentes serão cancelados. 1 resultado já enviado será mantido.")).toBeTruthy()
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar pendentes" }))
        expect(send.mock.lastCall![0]).not.toHaveProperty("target")
    })
})
it("descarta evento atrasado e mantém a maior revisão", () => {
    const done = check({ revision: 3 })
    expect(mergeChecks([done], [check({ revision: 2 })])).toEqual([done])
    expect(mergeChecks([check()], [done])).toEqual([done])
})
