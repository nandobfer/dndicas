import { describe, expect, it } from "vitest"
import { agendaOf, monthOf } from "@/features/campaigns/arcs/agenda"
import { CALENDAR_PRESETS, certainDate, dateText, durationText, hoursOf, isDate, momentOf, stepPeriod, storyDate, type StoryCalendar } from "@/features/campaigns/arcs/calendar"
import { clockState, decidedEvents } from "@/features/campaigns/arcs/clocks"
import { completionEffects, conflictOf, outcomeOf, propose } from "@/features/campaigns/arcs/propose"
import { calendarSchema, storyDateSchema } from "@/features/campaigns/arcs/schema"
import type { Clock, Proposal, StoryInput, StoryMove, TimeSpan, Trigger } from "@/features/campaigns/arcs/types"

const DAY = 24
const preset = (id: string) => structuredClone(CALENDAR_PRESETS.find((row) => row.id === id)!.calendar)
const start = (calendar: StoryCalendar, over: Partial<StoryCalendar["start"]>) => ({ ...calendar, start: { ...calendar.start, hour: 0, ...over } })

describe("calendário", () => {
    it("vira o mês e o ano nos dois sentidos", () => {
        const calendar = start(preset("simples"), { year: 100, period: 11, day: 30 })
        expect(dateText(calendar, 0)).toBe("30 de Mês 12 de 100")
        expect(dateText(calendar, DAY)).toBe("1 de Mês 1 de 101")
        expect(dateText(calendar, 23)).toBe("30 de Mês 12 de 100")
        expect(dateText(calendar, -30 * DAY)).toBe("30 de Mês 11 de 100")
        expect(momentOf(calendar, -1)).toMatchObject({ year: 100, period: 11, day: 29, hour: 23 })
        expect(stepPeriod(calendar, { year: 100, period: 11 }, 1)).toEqual({ year: 101, period: 0 })
        expect(stepPeriod(calendar, { year: 100, period: 0 }, -1)).toEqual({ year: 99, period: 11 })
    })

    it("segue o calendário gregoriano de verdade, inclusive em 1900 e 2000", () => {
        const calendar = start(preset("gregoriano"), {})
        const zero = Date.UTC(2000, 0, 1)
        const names = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"]
        for (let days = -60_000; days <= 60_000; days += 197) {
            const real = new Date(zero + days * 86_400_000)
            const moment = momentOf(calendar, days * DAY)
            expect([moment.year, moment.period, moment.day, names[moment.weekday!]]).toEqual([real.getUTCFullYear(), real.getUTCMonth(), real.getUTCDate(), names[real.getUTCDay()]])
            expect(hoursOf(calendar, moment)).toBe(days * DAY)
        }
        expect(isDate(calendar, { year: 1900, period: 1, day: 29 })).toBe(false)
        expect(isDate(calendar, { year: 2000, period: 1, day: 29 })).toBe(true)
    })

    it("dias fora de mês não contam na semana", () => {
        const simple = preset("simples")
        const calendar = start({ ...simple, era: "EV", periods: [{ name: "Marte", days: 7, loose: false }, { name: "Festival do Inverno", days: 1, loose: true }, { name: "Alto Verão", days: 2, loose: true }, { name: "Flor", days: 7, loose: false }] }, { year: 1492, day: 7, weekday: 3 })
        expect(dateText(calendar, 0, { weekday: true })).toBe("7 de Marte de 1492 EV, Quarta-feira")
        expect(dateText(calendar, DAY, { weekday: true })).toBe("Festival do Inverno de 1492 EV")
        expect(dateText(calendar, 3 * DAY)).toBe("2º dia de Alto Verão de 1492 EV")
        expect(dateText(calendar, 4 * DAY, { weekday: true })).toBe("1 de Flor de 1492 EV, Quinta-feira")
    })

    it("trocar o calendário só muda como as horas são escritas", () => {
        const at = 45 * DAY
        expect(dateText(start(preset("simples"), {}), at)).toBe("16 de Mês 2 de 1")
        expect(dateText(start(preset("gregoriano"), {}), at)).toBe("15 de Fevereiro de 2000")
        expect(storyDate(null, at)).toBe("45 dias depois do começo")
    })

    it("escreve durações e datas incertas", () => {
        expect([durationText(1), durationText(24), durationText(54), durationText(0)]).toEqual(["1 hora", "1 dia", "2 dias e 6 horas", "0 horas"])
        const calendar = start(preset("simples"), {})
        expect(certainDate(calendar, 0, 5, "exact")).toBe("1 de Mês 1 de 1")
        expect(certainDate(calendar, 0, 3 * DAY, "approximate")).toBe("por volta de 1 de Mês 1 de 1 até 4 de Mês 1 de 1")
        expect(certainDate(calendar, null, null, "unknown")).toBe("data desconhecida")
    })

    it("recusa uma data inicial que não existe e uma data sem hora que se diz certa", () => {
        const calendar = preset("gregoriano")
        expect(CALENDAR_PRESETS.slice(0, 2).every((row) => calendarSchema.safeParse(row.calendar).success)).toBe(true)
        expect(calendarSchema.safeParse(start(calendar, { year: 1900, period: 1, day: 29 })).success).toBe(false)
        expect(calendarSchema.safeParse({ ...calendar, leap: { ...calendar.leap, period: 40 } }).success).toBe(false)
        const date = { title: "Lua cheia", start: null, end: null, certainty: "exact", note: "", entryId: null, nodeId: null }
        expect(storyDateSchema.safeParse(date).success).toBe(false)
        expect(storyDateSchema.safeParse({ ...date, certainty: "unknown" }).success).toBe(true)
    })
})

const span = (order: number, hours: number | null, over: Partial<TimeSpan> = {}): TimeSpan => ({ id: `s${order}`, kind: "travel", title: "", hours, certainty: "exact", note: "", playId: null, playedAt: null, entryId: null, routeId: null, order, revision: 1, updatedAt: 0, ...over })
const clock = (id: string, triggers: Trigger[], over: Partial<Clock> = {}): Clock => ({ id, arcId: null, title: id, note: "", segments: 4, effect: "", deadline: null, triggers, revision: 1, createdAt: 0, ...over })
const input = (over: Partial<StoryInput>): StoryInput => ({ clocks: [], spans: [], dates: [], moves: [], facts: new Map(), plays: [], readings: { triggers: [], times: [], unmatched: [] }, ...over })
let made = 0
const decide = (row: Proposal, over: Partial<StoryMove> = {}): StoryMove => ({ id: `m${++made}`, key: row.key, source: row.source, verdict: "accepted", clockId: row.clockId, arcId: null, stepId: null, triggerId: row.triggerId, unit: row.unit, factId: row.factId, delta: row.delta, at: row.at, until: null, note: "", entryId: null, outcome: null, createdAt: made, active: true, ...over })
const undo = (moves: readonly StoryMove[], id: string) => moves.map((move) => (move.id === id ? { ...move, active: false } : move))
const every2: Trigger = { id: "t", kind: "time", every: 2 * DAY, step: 1, since: 0, at: 0 }
const ritual = clock("Ritual", [every2])
const brief = (rows: readonly Proposal[]) => rows.map((row) => [row.kind, row.unit, row.from, row.to, row.at / DAY])
const value = (moves: readonly StoryMove[], of = ritual) => clockState(of, moves).value

describe("relógios", () => {
    it("o ritual do plano: viajar, repetir, corrigir e somar um dia", () => {
        const trip = input({ clocks: [ritual], spans: [span(1, 4 * DAY)] })
        const first = propose(trip)
        expect(brief(first)).toEqual([["move", 1, 0, 1, 2], ["move", 2, 0, 1, 4]])
        expect(first[0]!.why).toBe("Passaram 4 dias desde que o gatilho começou a contar. A cada 2 dias, avança 1 segmento: esta é a 1ª vez.")
        let moves = first.map((row) => decide(row))
        expect(value(moves)).toBe(2)
        expect(propose({ ...trip, moves })).toEqual([])

        const short = { ...trip, spans: [span(1, 3 * DAY)], moves }
        const [back, ...rest] = propose(short)
        expect(rest).toEqual([])
        expect(back).toMatchObject({ kind: "revert", moveId: moves[1]!.id, from: 2, to: 1, delta: -1 })
        moves = undo(moves, back!.moveId!)
        expect(value(moves)).toBe(1)
        expect(propose({ ...short, moves })).toEqual([])

        const again = propose({ ...short, spans: [...short.spans, span(2, DAY)], moves })
        expect(brief(again)).toEqual([["move", 2, 1, 2, 4]])
    })

    it("três trechos de 8 horas somam um dia, e a sobra espera o próximo", () => {
        const daily = clock("Sede", [{ ...every2, every: DAY }])
        const spans = [span(1, 8), span(2, 8)]
        expect(propose(input({ clocks: [daily], spans }))).toEqual([])
        expect(brief(propose(input({ clocks: [daily], spans: [...spans, span(3, 8), span(4, 20)] })))).toEqual([["move", 1, 0, 1, 1]])
    })

    it("um período desconhecido não move nada até a resposta", () => {
        expect(propose(input({ clocks: [ritual], spans: [span(1, null)] }))).toEqual([])
        expect(propose(input({ clocks: [ritual], spans: [span(1, 2 * DAY)] }))).toHaveLength(1)
    })

    it("o tempo de antes do gatilho não conta, nem quando é corrigido", () => {
        const late = clock("Tarde", [{ ...every2, since: 1 }])
        const spans = (before: number, after: number) => input({ clocks: [late], spans: [span(1, before), span(2, after)] })
        expect(propose(spans(40 * DAY, DAY))).toEqual([])
        expect(brief(propose(spans(60 * DAY, 2 * DAY)))).toEqual([["move", 1, 0, 1, 62]])
    })

    it("o tempo de uma partida de antes do relógio, registrado só agora, não o move", () => {
        const late = clock("Tarde", [{ ...every2, at: 100 }])
        const played = (playedAt: number) => propose(input({ clocks: [late], spans: [span(1, 4 * DAY, { playId: "p", playedAt }), span(2, 2 * DAY)] }))
        expect(brief(played(50))).toEqual([["move", 1, 0, 1, 6]])
        expect(played(150)).toHaveLength(3)
    })

    it("não passa do limite e só propõe a conclusão uma vez", () => {
        const rows = propose(input({ clocks: [{ ...ritual, effect: "O portal abre." }], spans: [span(1, 40 * DAY)] }))
        expect(rows).toHaveLength(4)
        expect(rows.map((row) => row.completes)).toEqual([false, false, false, false])
        expect(outcomeOf(ritual, [], rows)).toEqual({ from: 0, to: 4, completes: true })
        const [last] = propose(input({ clocks: [{ ...ritual, effect: "O portal abre." }], spans: [span(1, 40 * DAY)], moves: rows.slice(0, 3).map((row) => decide(row)) }))
        expect(last).toMatchObject({ from: 3, to: 4, completes: true, effects: ["Completa o relógio: O portal abre."] })
        const moves = rows.map((row) => decide(row))
        expect(propose(input({ clocks: [ritual], spans: [span(1, 90 * DAY)], moves }))).toEqual([])
    })

    it("gatilhos que coincidem aparecem em ordem de data, cada um com a sua explicação", () => {
        const both = clock("Cerco", [every2, { id: "r", kind: "time", every: 3 * DAY, step: -1, since: 0, at: 0 }])
        const rows = propose(input({ clocks: [both], spans: [span(1, 6 * DAY)] }))
        expect(brief(rows)).toEqual([["move", 1, 0, 1, 2], ["move", 1, 0, 0, 3], ["move", 2, 0, 1, 4], ["move", 2, 0, 0, 6], ["move", 3, 0, 1, 6]])
        expect(rows[1]!.why).toContain("recua 1 segmento")
        expect(conflictOf(rows)).toMatch(/opostas/)
        expect(conflictOf(rows.filter((row) => row.delta > 0))).toBeNull()
    })

    it("descartar não volta; adiar volta na hora marcada; desfazer devolve a proposta", () => {
        const trip = input({ clocks: [ritual], spans: [span(1, 4 * DAY)] })
        const [one, two] = propose(trip) as [Proposal, Proposal]
        const later = { verdict: "postponed" as const, until: 6 * DAY }
        const moves = [decide(one, { verdict: "dismissed" }), decide(two, later)]
        expect(propose({ ...trip, moves })).toEqual([])
        expect(value(moves)).toBe(0)
        expect(propose({ ...trip, spans: [span(1, 6 * DAY)], moves }).map((row) => row.unit)).toEqual([2, 3])
        const accepted = decide(one)
        expect(propose({ ...trip, moves: undo([accepted], accepted.id) })).toHaveLength(2)
    })

    it("prazo vencido propõe completar", () => {
        const late = clock("Eclipse", [], { deadline: 3 * DAY })
        expect(propose(input({ clocks: [late], spans: [span(1, 2 * DAY)] }))).toEqual([])
        const [row] = propose(input({ clocks: [late], spans: [span(1, 3 * DAY)] }))
        expect(row).toMatchObject({ kind: "deadline", from: 0, to: 4, completes: true })
        expect(propose(input({ clocks: [late], spans: [span(1, 9 * DAY)], moves: [decide(row!)] }))).toEqual([])
    })

    it("a prévia de cada proposta é a de aceitar só ela; a do conjunto é a do conjunto", () => {
        const short = clock("Curto", [every2], { segments: 2 })
        const base = input({ clocks: [short], spans: [span(1, 4 * DAY)] })
        const rows = propose(base)
        const second = rows[1]!
        expect(second).toMatchObject({ from: 0, to: 1, completes: false, effects: [] })
        const moves = [decide(second)]
        expect(clockState(short, moves)).toMatchObject({ value: 1, completedAt: null })
        expect(outcomeOf(short, [], rows)).toEqual({ from: 0, to: 2, completes: true })
        // A outra passa a completar, porque a segunda já vale.
        expect(propose({ ...base, moves })).toMatchObject([{ unit: 1, from: 1, to: 2, completes: true }])
        expect(outcomeOf(short, decidedEvents(short, moves), propose({ ...base, moves }))).toEqual({ from: 1, to: 2, completes: true })
    })

    it("prazo aceito que deixou de vencer propõe a correção; trocar o prazo depois, não", () => {
        const late = clock("Eclipse", [], { deadline: 3 * DAY })
        const trip = (hours: number, moves: StoryMove[] = [], over: Partial<Clock> = {}) => propose(input({ clocks: [{ ...late, ...over }], spans: [span(1, hours)], moves }))
        const moves = [decide(trip(4 * DAY)[0]!)]
        expect(trip(3 * DAY, moves)).toEqual([])
        const [back] = trip(2 * DAY, moves)
        expect(back).toMatchObject({ kind: "revert", moveId: moves[0]!.id, from: 4, to: 0 })
        expect(trip(4 * DAY, moves, { deadline: 9 * DAY })).toEqual([])
        expect(trip(4 * DAY, undo(moves, moves[0]!.id))).toMatchObject([{ kind: "deadline" }])
    })

    it("um relógio que completa move outro, e a correção volta em cadeia", () => {
        const war = clock("Guerra", [{ id: "g", kind: "clock", clockId: "Ritual", step: 2 }])
        const base = input({ clocks: [ritual, war], spans: [span(1, 8 * DAY)] })
        const first = propose(base)
        expect(completionEffects(ritual, base.clocks)).toContain("Pode mover “Guerra”.")
        const filled = first.map((row) => decide(row))
        const [next] = propose({ ...base, moves: filled })
        expect(next).toMatchObject({ source: "clock", clockId: "Guerra", from: 0, to: 2, at: 8 * DAY })
        const moves = [...filled, decide(next!)]
        expect(propose({ ...base, moves: undo(moves, filled[3]!.id) }).map((row) => [row.kind, row.clockId])).toEqual([["revert", "Guerra"], ["move", "Ritual"]])
    })
})

describe("fatos e leituras", () => {
    const spy: Trigger = { id: "f", kind: "fact", text: "O grupo ajuda a facção rival", step: 1, known: ["antigo"] }
    const guild = clock("Guilda", [spy])
    const fact = (id: string) => [id, { id, title: id, createdAt: 1, revision: 1 }] as const
    const seen = (factId: string) => ({ clockId: "Guilda", triggerId: "f", factId, quote: "Entregaram o mapa.", why: "O grupo ajudou os rivais.", confidence: "sure" as const })

    it("só um fato novo e ainda confirmado move o relógio; desmarcado, propõe o recuo", () => {
        const base = input({ clocks: [guild], facts: new Map([fact("novo"), fact("antigo")]), readings: { triggers: [seen("novo"), seen("antigo"), seen("sumiu")], times: [], unmatched: [] } })
        const rows = propose(base)
        expect(rows.map((row) => [row.factId, row.quote])).toEqual([["novo", "Entregaram o mapa."]])
        const moves = [decide(rows[0]!)]
        expect(propose({ ...base, moves })).toEqual([])
        expect(propose({ ...base, facts: new Map(), moves })).toMatchObject([{ kind: "revert", from: 1, to: 0 }])
        // Relido e sem correspondência, também; a releitura que ainda não terminou não derruba nada.
        const gone = { triggers: [], times: [] }
        expect(propose({ ...base, moves, readings: { ...gone, unmatched: [] } })).toEqual([])
        expect(propose({ ...base, moves, readings: { ...gone, unmatched: [{ triggerId: "f", factId: "novo" }] } })).toMatchObject([{ kind: "revert", from: 1, to: 0 }])
    })

    it("a entrada escrita por um relógio não move ele mesmo", () => {
        const base = input({ clocks: [guild], facts: new Map([fact("dele")]), readings: { triggers: [seen("dele")], times: [], unmatched: [] } })
        const own = decide({ ...propose(base)[0]!, key: "manual:1", source: "manual", factId: null }, { entryId: "dele" })
        expect(propose({ ...base, moves: [own] })).toEqual([])
    })

    it("o tempo lido numa sessão vira proposta; se ela já tem tempo, vira correção, nunca soma", () => {
        const plays = [{ id: "p1", title: "Noite 1", startedAt: 1 }]
        const read = { playId: "p1", hours: 4 * DAY, certainty: "approximate" as const, factId: null, quote: "Quatro dias depois…", why: "A viagem levou quatro dias.", confidence: "sure" as const, createdAt: 10 }
        const base = input({ plays, readings: { triggers: [], times: [read], unmatched: [] } })
        expect(propose(base)).toMatchObject([{ kind: "time", hours: 96, current: null }])
        const held = (hours: number | null, updatedAt: number) => propose({ ...base, spans: [span(1, hours, { playId: "p1", updatedAt })] })
        expect(held(96, 0)).toEqual([])
        expect(held(72, 5)).toMatchObject([{ hours: 96, current: 72, effects: ["Hoje a sessão conta 3 dias. O valor é trocado, não somado."] }])
        // O mestre escreveu depois da leitura: a palavra é dele.
        expect(held(72, 20)).toEqual([])
        expect(held(null, 20)).toHaveLength(1)
        expect(propose({ ...base, plays: [] })).toEqual([])
    })
})

describe("agenda do mês", () => {
    const calendar = start(preset("simples"), {})
    const told = (from: number, to: number) => ({ spans: [{ id: "s", kind: "travel" as const, title: "Viagem", hours: to - from, certainty: "exact" as const, note: "", playId: null, playedAt: null, entryId: null, routeId: null, order: 1, revision: 1, updatedAt: 0, from, to }], dates: [], clocks: [], plays: [] })
    const daysWith = (from: number, to: number) => monthOf(calendar, { year: 1, period: 0 }, agendaOf(told(from, to)), to).days.filter((day) => day.items.length).map((day) => day.day)

    it("um trecho ocupa os dias que tocou, sem entrar no dia em que acabou à meia-noite", () => {
        expect(daysWith(0, 2 * DAY)).toEqual([1, 2])
        expect(daysWith(20, 28)).toEqual([1, 2])
    })
    it("um período sem duração não é desenhado, e o mês começa no dia da semana certo", () => {
        expect(agendaOf({ ...told(0, 0), spans: [{ ...told(0, 0).spans[0]!, hours: null }] })).toEqual([])
        expect(monthOf(calendar, { year: 1, period: 1 }, [], 0).lead).toBe(2)
    })
})
