/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MoveBlocked } from "@/features/campaigns/barriers/blocked"
import { CommandRefused, UnconfirmedOperation } from "@/features/campaigns/table/realtime/errors"
import { COMMAND_EVERY, RENDER_EVERY, TableSignals, WAIT_LIMIT } from "@/features/campaigns/table/telemetry"

const record = vi.fn()
let signals: TableSignals, leave: () => void
const table = (over: Partial<Parameters<TableSignals["table"]>[0]> = {}) => signals.table({ scene: "a:1", lost: false, disconnected: false, ...over })
const sent = () => record.mock.calls.map(([operation, { outcome, errorType, durationMs }]) => [operation, errorType ?? outcome, durationMs])
function hide(value: boolean) {
    vi.spyOn(document, "hidden", "get").mockReturnValue(value)
    signals.visibility()
}

beforeEach(() => {
    vi.useFakeTimers()
    record.mockClear()
    signals = new TableSignals({ record })
    leave = signals.enter()
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe("espera à vista", () => {
    it("abrir a mesa dura do pedido até a primeira ação, uma vez só", () => {
        vi.advanceTimersByTime(1_200)
        table()
        vi.advanceTimersByTime(300)
        signals.usable()
        signals.usable()
        expect(sent()).toEqual([["campaigns.table.open", "ok", 1_500]])
    })
    it("outra cena ou publicação depois de aberta é troca; antes, ainda é a abertura", () => {
        table()
        table({ scene: "b:2" })
        vi.advanceTimersByTime(100)
        signals.usable()
        table({ scene: "b:3" })
        vi.advanceTimersByTime(250)
        signals.usable()
        expect(sent()).toEqual([["campaigns.table.open", "ok", 100], ["campaigns.table.scene", "ok", 250]])
    })
    it("a queda depois de pronta é reconexão, e avisos repetidos não a reiniciam", () => {
        table()
        signals.usable()
        signals.dropped()
        vi.advanceTimersByTime(400)
        signals.dropped()
        table({ disconnected: true })
        vi.advanceTimersByTime(100)
        signals.usable()
        expect(sent().at(-1)).toEqual(["campaigns.table.reconnect", "ok", 500])
        expect(record).toHaveBeenCalledTimes(2)
    })
    it("sem cena publicada não há o que esperar, nem ao sair", () => {
        table({ scene: null })
        vi.advanceTimersByTime(WAIT_LIMIT * 2)
        signals.dropped()
        signals.leave()
        expect(record).not.toHaveBeenCalled()
    })
    it("a primeira cena depois da mesa vazia conta como troca", () => {
        table({ scene: null })
        table()
        vi.advanceTimersByTime(50)
        signals.usable()
        expect(sent()).toEqual([["campaigns.table.scene", "ok", 50]])
    })
    it("o prazo esgotado é falha, a perda de acesso tem a própria categoria e sair cancela", () => {
        vi.advanceTimersByTime(WAIT_LIMIT)
        expect(sent()).toEqual([["campaigns.table.open", "timeout", WAIT_LIMIT]])
        signals = new TableSignals({ record })
        table({ lost: true })
        expect(sent().at(-1)).toEqual(["campaigns.table.open", "unauthorized", 0])
        signals = new TableSignals({ record })
        signals.leave()
        expect(sent().at(-1)).toEqual(["campaigns.table.open", "cancelled", 0])
        vi.advanceTimersByTime(WAIT_LIMIT * 2)
        expect(record).toHaveBeenCalledTimes(3)
    })
    it("a página oculta não soma espera nem esgota o prazo", () => {
        table()
        hide(true)
        vi.advanceTimersByTime(WAIT_LIMIT * 3)
        expect(record).not.toHaveBeenCalled()
        hide(false)
        vi.advanceTimersByTime(700)
        signals.usable()
        expect(sent()).toEqual([["campaigns.table.open", "ok", 700]])
    })
})

it("mede no máximo uma confirmação por intervalo, escolhida no envio, e classifica a falha", () => {
    const errors: [unknown, string][] = [
        [undefined, "ok"],
        [new MoveBlocked(), "validation"],
        [new CommandRefused("x"), "conflict"],
        [new UnconfirmedOperation(), "timeout"],
    ]
    for (const [error] of errors) {
        const done = signals.command()!
        expect(signals.command()).toBeUndefined()
        vi.advanceTimersByTime(80)
        done(error)
        vi.advanceTimersByTime(COMMAND_EVERY)
    }
    expect(sent()).toEqual(errors.map(([, result]) => ["campaigns.table.command", result, 80]))
})

it("resume o desenho pelo quadro mais lento de cada janela, sem um sinal por quadro", () => {
    table()
    signals.usable()
    record.mockClear()
    for (const ms of [4, 21, 7]) signals.drawn(ms)
    expect(record).not.toHaveBeenCalled()
    vi.advanceTimersByTime(RENDER_EVERY)
    signals.drawn(3)
    signals.leave()
    signals.leave()
    expect(sent()).toEqual([["campaigns.table.render", "ok", 21], ["campaigns.table.render", "ok", 3]])
})
it("o coletor fora do ar não interrompe o desenho, e a janela seguinte começa limpa", () => {
    table()
    signals.usable()
    record.mockClear()
    signals.drawn(40)
    vi.advanceTimersByTime(RENDER_EVERY)
    record.mockImplementationOnce(() => {
        throw Error("fora do ar")
    })
    expect(() => signals.drawn(3)).not.toThrow()
    vi.advanceTimersByTime(RENDER_EVERY)
    signals.drawn(1)
    expect(sent()).toEqual([["campaigns.table.render", "ok", 40], ["campaigns.table.render", "ok", 3]])
})
