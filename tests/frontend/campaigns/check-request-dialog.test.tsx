/** @vitest-environment happy-dom */
import { useContext, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { CheckProvider } from "@/features/campaigns/components/checks/CheckPrompt"
import { CheckRequestDialog } from "@/features/campaigns/components/checks/CheckRequestDialog"
import { CheckResults } from "@/features/campaigns/components/checks/CheckResults"
import { TableDiceOverlay } from "@/features/campaigns/components/dice/TableDiceOverlay"
import { QUIET_MS } from "@/features/campaigns/checks/queue"
import type { CheckTargetView, CheckView } from "@/features/campaigns/checks/schema"
import { ChecksContext } from "@/features/campaigns/hooks/useCampaignChecks"
import { DiceContext, useCampaignDice } from "@/features/campaigns/hooks/useCampaignDice"
import { SETTLE_MS } from "@/features/campaigns/hooks/useDeliberatePress"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { api } from "@/lib/api"

const toast = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/api", () => ({ api: { get: vi.fn() } }))
// O 3D conclui na hora: aqui importa o tempo do cartão, não a animação.
vi.mock("@/features/dice-roller/visual/shared-surface", () => ({
    mountSharedSurface: (_: unknown, { settled }: { settled: (event: { rollId: string }) => void }) => ({ roll: settled, dispose: vi.fn() }),
}))
const dwellMs = 5000,
    RETRY_MS = 9000

const op = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`
const target = (n: number, extra: Partial<CheckTargetView> = {}): CheckTargetView => ({
    operation: op(n),
    memberId: "lia",
    name: "Thorin",
    status: "pending",
    parts: [
        { label: "Sabedoria", value: 3 },
        { label: "Prof.", value: 2 },
    ],
    ...extra,
})
const check = (n: number, extra: Partial<CheckView> = {}, on: Partial<CheckTargetView> = {}): CheckView => ({
    id: String(n).repeat(24),
    revision: 1,
    createdAt: `2026-01-01T00:0${n}:00.000Z`,
    kind: "skill",
    choice: "Percepção",
    mode: "normal",
    modifierParts: [],
    visibility: "public",
    targets: [target(n, on)],
    ...extra,
})
const initiative = (n: number, extra: Partial<CheckView> = {}, on: Partial<CheckTargetView> = {}) =>
    check(n, { kind: "initiative", choice: "", ...extra }, { parts: [{ label: "Destreza", value: 3 }], ...on })
let sequence = 0
const entry = () => ({
    sequence: ++sequence,
    author: { name: "Thorin", memberId: "lia", primaryColor: "#ffffff" },
    result: rollDice({ terms: [{ dice: "d20", quantity: 1 }], mode: "normal", modifier: 0 }, { randomInt: () => 17 }),
})

const send = vi.fn()
const control = { interrupt: vi.fn(), focus: vi.fn(() => document.getElementById("map")?.focus()) }
let room: TableSession, update: (extra?: ReactNode) => void
/** O que o servidor responde à consulta de pedidos. */
let stored: CheckView[] | Error | Promise<never>
let reads: number
const page = vi.fn()

function setup(role: "owner" | "player" = "player", extra?: ReactNode) {
    const campaign = { id: "c", me: { id: "lia", userId: "u", role, primaryColor: "#eeeeee" }, members: [] } as unknown as Campaign
    const client = new QueryClient()
    room = new TableSession(campaign, "s", 1, client, vi.fn())
    room.send = send
    room.ready = true
    function Dice({ children }: { children: ReactNode }) {
        return <DiceContext.Provider value={useCampaignDice(campaign, room)}>{children}</DiceContext.Provider>
    }
    const Failed = () => <output>{useContext(ChecksContext)?.failed ? "falhou" : ""}</output>
    const ui = (more?: ReactNode) => (
        <QueryClientProvider client={client}>
            <TableContext.Provider value={room}>
                <Dice>
                    <CheckProvider campaign={campaign}>
                        <canvas id="map" tabIndex={0} />
                        <button>Ficha</button>
                        <TableDiceOverlay />
                        <CheckResults />
                        <CheckRequestDialog control={control} />
                        <Failed />
                        {more}
                    </CheckProvider>
                </Dice>
            </TableContext.Provider>
        </QueryClientProvider>
    )
    const { rerender } = render(ui(extra))
    update = (more) => rerender(ui(more))
}
const wait = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Abre a mesa e espera o botão aceitar acionamento. */
async function open(...items: CheckView[]) {
    stored = items
    setup()
    await wait()
    await wait(SETTLE_MS)
}
const receive = async (...events: object[]) => {
    act(() => events.forEach((event) => room.receive(event as never)))
    await wait()
}
const state = (c: CheckView) => ({ type: "check-state", check: c })
/** O que a sala envia quando a rolagem é gravada, na mesma ordem dela. */
async function confirm(c: CheckView, { hidden = false } = {}) {
    const roll = entry()
    const answered = { ...c, revision: c.revision + 1, targets: c.targets.map((t) => ({ ...t, status: "done" as const, ...(hidden ? {} : { result: roll }) })) }
    await receive(...(hidden ? [] : [{ type: "dice-result", entry: roll }]), state(answered), { type: "check-ack", operation: c.targets[0].operation })
    return answered
}
const dialog = () => screen.queryByRole("alertdialog")
const title = () => dialog() && within(dialog()!).getByRole("heading").textContent
const button = () => within(dialog()!).getByRole("button")
const press = () => fireEvent.click(button())
const reconnect = async () => {
    room.ready = false
    update()
    await wait()
    room.ready = true
    room.admission++
    update()
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    reads = 0
    stored = []
    vi.mocked(api.get).mockImplementation(async (url: string) => {
        if (!url.endsWith("/checks")) return { data: { data: { items: [], more: false } } }
        reads++
        const answer = await stored
        if (answer instanceof Error) throw answer
        return { data: { data: { items: answer } } }
    })
    window.addEventListener("keydown", page)
})
afterEach(() => {
    window.removeEventListener("keydown", page)
    cleanup()
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

describe("conteúdo", () => {
    it("mostra tudo o que o jogador pode saber, com uma única ação e sem fechar", async () => {
        await open(check(1, { reason: "Perceber movimentos na floresta.", mode: "advantage", dc: 15, visibility: "private" }))
        expect(title()).toBe("Teste de Percepção")
        for (const text of ["Thorin", "Sabedoria", "Perceber movimentos na floresta.", "1d20 + 5", "Sabedoria +3", "Vantagem", "CD 15", "Só você e o mestre verão o resultado."])
            expect(dialog()).toHaveTextContent(text)
        expect(within(dialog()!).getAllByRole("button")).toHaveLength(1)
        expect(button()).toHaveTextContent("Rolar dados")
        expect(dialog()).not.toHaveTextContent(/\d de \d/)
        expect(screen.queryByRole("region", { name: "Resultados dos testes" })).toBeNull()
    })
    it("sem CD liberada e sem parcelas, não inventa nem sugere nada", async () => {
        await open(check(1, {}, { parts: undefined }))
        expect(dialog()).not.toHaveTextContent(/CD|\+|Vantagem/)
        expect(dialog()).toHaveTextContent("1d20")
    })
    it("a iniciativa avisa que entra na ordem", async () => {
        await open(initiative(1))
        expect(title()).toBe("Iniciativa")
        expect(dialog()).toHaveTextContent(/1d20 \+ 3.*entra na ordem do combate/)
    })
    it("o mestre não recebe o diálogo dos pedidos que fez", async () => {
        stored = [check(1)]
        setup("owner")
        await wait(SETTLE_MS)
        expect(dialog()).toBeNull()
    })
    it("limita a altura: o corpo rola e o botão fica fora dele", async () => {
        await open(check(1))
        const body = dialog()!.querySelector(".overflow-y-auto")!
        expect(body.className).toMatch(/min-h-0.*flex-1/)
        expect(body.parentElement!.className).toMatch(/flex.*max-h-\[calc\(var\(--safe-height.*flex-col/)
        expect(body.contains(button())).toBe(false)
        expect(button().closest("footer")!.className).toContain("shrink-0")
    })
    it("o botão só se move quando a pessoa aceita movimento", async () => {
        await open(check(1))
        expect(button().className).toContain("animate-gradient")
        expect(button().className).toContain("motion-reduce:animate-none")
        // O balanço do ícone fica em `globals.css`, dentro de `prefers-reduced-motion: no-preference`.
        expect(button().querySelector("[data-roll-icon]")).toBeTruthy()
    })
})

describe("obrigatório", () => {
    it("Esc, clique fora e atalhos não dispensam nem chegam à página", async () => {
        await open(check(1))
        for (const key of [{ key: "Escape" }, { key: "k", ctrlKey: true }]) fireEvent.keyDown(document.activeElement!, key)
        fireEvent.pointerDown(document.body)
        fireEvent.click(document.body)
        // Foco perdido para o corpo da página: a tecla também não passa.
        ;(document.activeElement as HTMLElement).blur()
        fireEvent.keyDown(document.body, { key: "k", ctrlKey: true })
        expect(page).not.toHaveBeenCalled()
        expect(document.activeElement).toBe(dialog())
        expect(title()).toBe("Teste de Percepção")
        expect(send).not.toHaveBeenCalled()
        const up = vi.fn()
        window.addEventListener("keyup", up)
        fireEvent.keyUp(button(), { key: "m" })
        window.removeEventListener("keyup", up)
        expect(up).toHaveBeenCalledOnce()
    })
    it("encerra o gesto do mapa, põe o foco no painel e o devolve ao fim, pelo teclado", async () => {
        setup()
        await wait()
        const sheet = screen.getByRole("button", { name: "Ficha" })
        sheet.focus()
        await receive(state(check(1)))
        expect(control.interrupt).toHaveBeenCalled()
        expect(document.activeElement).toBe(dialog())
        await wait(SETTLE_MS)
        button().focus()
        fireEvent.keyDown(button(), { key: "Enter" })
        press()
        expect(send).toHaveBeenCalledExactlyOnceWith({ type: "check-roll", operation: op(1), check: check(1).id })
        // Travado, o botão mantém o foco dentro do diálogo.
        expect(document.activeElement).toBe(button())
        await confirm(check(1))
        expect(dialog()).toBeNull()
        expect(document.activeElement).toBe(sheet)
    })
    it("sem o elemento anterior, o foco vai para o mapa", async () => {
        const gone = document.body.appendChild(document.createElement("button"))
        setup()
        await wait()
        gone.focus()
        await receive(state(check(1)))
        gone.remove()
        await receive(state(check(1, { revision: 2 }, { status: "cancelled" })))
        expect(document.activeElement).toBe(document.getElementById("map"))
    })
    it("abre por cima de outro modal e continua depois que ele fecha", async () => {
        const other = <ConfirmDialog open onOpenChange={() => {}} title="Remover?" confirmLabel="Remover" onConfirm={() => {}} />
        setup("player", other)
        await wait()
        await receive(state(check(1)))
        await wait(SETTLE_MS)
        const mine = screen.getByRole("heading", { name: "Teste de Percepção" }).closest<HTMLElement>("[role=alertdialog]")!
        expect(document.activeElement).toBe(mine)
        update()
        await wait()
        expect(mine.contains(document.activeElement)).toBe(true)
        press()
        expect(send).toHaveBeenCalledOnce()
    })
})

describe("acionamento", () => {
    it("clique duplo envia uma vez e o botão trava até a confirmação", async () => {
        await open(check(1))
        press()
        press()
        expect(send).toHaveBeenCalledOnce()
        expect(button()).toHaveTextContent("Aguardando confirmação…")
        expect(button()).toHaveAttribute("aria-disabled", "true")
        press()
        expect(send).toHaveBeenCalledOnce()
    })
    it("ignora o que já estava em curso quando o diálogo abriu", async () => {
        stored = [check(1)]
        setup()
        await wait()
        press()
        await wait(SETTLE_MS - 1)
        fireEvent.pointerDown(button())
        await wait(1)
        fireEvent.click(button(), { detail: 1 })
        // Soltura no botão de um clique que começou em outro lugar.
        fireEvent.click(button(), { detail: 1 })
        // Tecla segurada desde antes: só chegam repetições, e o navegador não pode transformá-las em clique.
        for (const key of ["Enter", " "]) {
            const held = createEvent.keyDown(button(), { key, repeat: true })
            fireEvent(button(), held)
            expect(held.defaultPrevented).toBe(true)
        }
        fireEvent.keyUp(button(), { key: " " })
        fireEvent.click(button())
        expect(send).not.toHaveBeenCalled()
        fireEvent.pointerDown(button())
        fireEvent.click(button(), { detail: 1 })
        expect(send).toHaveBeenCalledOnce()
    })
    it("a proteção recomeça no pedido seguinte", async () => {
        await open(check(1), check(2, { choice: "Furtividade" }))
        await receive(state(check(1, { revision: 2 }, { status: "cancelled" })))
        expect(title()).toBe("Teste de Furtividade")
        expect(document.activeElement).toBe(dialog())
        press()
        expect(send).not.toHaveBeenCalled()
        await wait(SETTLE_MS)
        press()
        expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ operation: op(2) }))
    })
})

describe("fila", () => {
    it("teste, iniciativa e outro teste: um por vez, cada um depois que o cartão do anterior sai", async () => {
        const all = [check(1), initiative(2), check(3, { choice: "Furtividade" })]
        await open(...[...all].reverse())
        for (const [i, expected] of ["Teste de Percepção", "Iniciativa", "Teste de Furtividade"].entries()) {
            expect(title()).toBe(expected)
            expect(dialog()).toHaveTextContent(`${i + 1} de 3`)
            press()
            await confirm(all[i])
            expect(dialog()).toBeNull()
            expect(document.querySelectorAll("[data-launch]")).toHaveLength(1)
            await wait(dwellMs - 1)
            expect(dialog()).toBeNull()
            await wait(1)
            await wait()
            await wait(SETTLE_MS)
        }
        expect(dialog()).toBeNull()
        expect(send).toHaveBeenCalledTimes(3)
        expect(within(screen.getByRole("region", { name: "Resultados dos testes" })).getAllByRole("article")).toHaveLength(3)
    })
    it("um pedido novo entra no fim sem tocar no atual", async () => {
        await open(check(2))
        const current = button()
        await receive(state(check(1, { choice: "Arcanismo" })))
        expect(title()).toBe("Teste de Percepção")
        expect(button()).toBe(current)
        expect(dialog()).toHaveTextContent("1 de 2")
    })
    it("cancelado pelo mestre, sai na hora sem rolar; a iniciativa do encontro encerrado também libera a mesa", async () => {
        await open(check(1), initiative(2))
        await receive(state(check(1, { revision: 2 }, { status: "cancelled" })))
        expect(toast.info).toHaveBeenLastCalledWith("O mestre cancelou o pedido.")
        expect(title()).toBe("Iniciativa")
        await receive(state(initiative(2, { revision: 2 }, { status: "cancelled" })))
        expect(toast.info).toHaveBeenLastCalledWith("O pedido de iniciativa foi encerrado.")
        expect(dialog()).toBeNull()
        expect(send).not.toHaveBeenCalled()
        expect(screen.queryByRole("region", { name: "Resultados dos testes" })).toBeNull()
    })
    it("em segredo, confirma o envio sem número algum e segue para o próximo", async () => {
        const secret = check(1, { visibility: "secret" })
        await open(secret, check(2, { choice: "Furtividade" }))
        expect(dialog()).toHaveTextContent("Só o mestre verá o resultado.")
        press()
        await confirm(secret, { hidden: true })
        expect(dialog()).toBeNull()
        const card = screen.getByRole("article", { name: "Percepção de Thorin" })
        expect(card).toHaveTextContent("Resultado enviado ao mestre.")
        expect(card.textContent).not.toMatch(/CD|Sucesso|Falha|\d/)
        expect(document.querySelector("[data-launch]")).toBeNull()
        await wait(QUIET_MS)
        expect(title()).toBe("Teste de Furtividade")
    })
    it("com movimento reduzido, avança do mesmo jeito", async () => {
        vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }))
        await open(check(1), check(2, { choice: "Furtividade" }))
        press()
        await confirm(check(1))
        expect(dialog()).toBeNull()
        await wait(dwellMs)
        await wait()
        expect(title()).toBe("Teste de Furtividade")
    })
})

describe("falhas e reconexão", () => {
    it("sem confirmação em 9 s, confere e reenvia a mesma operação", async () => {
        await open(check(1))
        press()
        await wait(RETRY_MS)
        expect(button()).toHaveTextContent("Tentar novamente")
        expect(within(dialog()!).getByRole("alert")).toHaveTextContent(/ela não se repete/)
        const [first] = send.mock.calls[0],
            before = reads
        send.mockClear()
        press()
        await wait()
        expect(button()).toHaveTextContent("Aguardando confirmação…")
        expect(reads).toBe(before + 1)
        expect(send).toHaveBeenCalledExactlyOnceWith(first)
        await confirm(check(1))
        expect(dialog()).toBeNull()
    })
    it("recusado e ainda pendente: confere, explica e deixa tentar de novo", async () => {
        await open(check(1))
        press()
        await receive({ type: "check-refused", operation: op(1) })
        expect(reads).toBe(2)
        expect(button()).toHaveTextContent("Rolar dados")
        expect(within(dialog()!).getByRole("alert")).toHaveTextContent("Peça ao mestre para conferir ou cancelar o pedido")
        expect(toast.error).not.toHaveBeenCalled()
        press()
        expect(send).toHaveBeenCalledTimes(2)
        expect(within(dialog()!).queryByRole("alert")).toBeNull()
    })
    it("recusado porque o mestre cancelou: a consulta libera a mesa", async () => {
        await open(check(1))
        press()
        stored = [check(1, { revision: 2 }, { status: "cancelled" })]
        await receive({ type: "check-refused", operation: op(1) })
        expect(dialog()).toBeNull()
    })
    it("confirmação sem o novo estado não reabre a rolagem: confere antes", async () => {
        await open(check(1))
        press()
        stored = [check(1, { revision: 2 }, { status: "done", result: entry() })]
        await receive({ type: "check-ack", operation: op(1) })
        expect(reads).toBe(2)
        expect(dialog()).toBeNull()
    })
    it("ao reconectar, só libera o botão depois de conferir o pedido", async () => {
        await open(check(1))
        room.ready = false
        update()
        expect(button()).toHaveTextContent("Reconectando à mesa…")
        press()
        let fail!: (error: Error) => void
        stored = new Promise<never>((_, reject) => (fail = reject))
        room.ready = true
        room.admission++
        update()
        await wait()
        expect(button()).toHaveTextContent("Conferindo o pedido…")
        press()
        expect(send).not.toHaveBeenCalled()
        fail(new Error("rede"))
        await wait()
        expect(button()).toHaveTextContent("Tentar novamente")
        expect(within(dialog()!).getByRole("alert")).toHaveTextContent("Não foi possível conferir o pedido")
        stored = [check(1)]
        press()
        expect(button()).toHaveTextContent("Conferindo o pedido…")
        await wait()
        expect(button()).toHaveTextContent("Rolar dados")
        expect(send).not.toHaveBeenCalled()
        press()
        expect(send).toHaveBeenCalledOnce()
    })
    it("queda depois do envio, já gravado: não rola de novo e segue para o próximo", async () => {
        const next = check(2, { choice: "Furtividade" })
        await open(check(1), next)
        press()
        stored = [check(1, { revision: 2 }, { status: "done", result: entry() }), next]
        await reconnect()
        await wait()
        expect(dialog()).toBeNull()
        expect(new Set(send.mock.calls.map(([m]) => m.operation))).toEqual(new Set([op(1)]))
        await receive({ type: "check-ack", operation: op(1) })
        await wait(QUIET_MS)
        expect(title()).toBe("Teste de Furtividade")
    })
    it("recarregar reabre o pendente e não reabre o resolvido", async () => {
        const answered = check(1, { revision: 2 }, { status: "done", result: entry() })
        await open(answered, check(2, { choice: "Furtividade" }))
        expect(title()).toBe("Teste de Furtividade")
        cleanup()
        await open(answered)
        expect(dialog()).toBeNull()
        expect(screen.queryByRole("region", { name: "Resultados dos testes" })).toBeNull()
    })
})
