import { describe, expect, it } from "vitest"
import { alertKey, alertText, clockText, commandTime, legacyPace, nextClock, nextTick, openingPace, paceScenes, playedText, projectionText, readPacing, rowText, suggestedPace, timeOf, tracked, unpredictable, type PaceScene } from "@/features/campaigns/play/pacing"
import { preview, refuse, enqueue, shownSetting, EMPTY_QUEUE, type Pending } from "@/features/campaigns/play/queue"
import { applyPlay, emptyPlay, isFresh, nextScene, renew } from "@/features/campaigns/play/rules"
import type { PaceSettings, PlayCommand, PlayState } from "@/features/campaigns/play/types"
import { emptyBlock } from "@/features/campaigns/session-prep/types"

/** `at(19, 50)`: 19h50 de um dia qualquer. */
const at = (hours: number, minutes = 0) => new Date(2026, 11, 25, hours, minutes).getTime()
const MIN = 60_000
const SCENES: PaceScene[] = [
    { id: "a", title: "Chegada", minutes: 60, required: true },
    { id: "b", title: "Mercado", minutes: 45, required: false },
    { id: "c", title: "Cripta", minutes: 60, required: true },
    { id: "z", title: "Ritual", minutes: 60, required: true },
]
const settings = (over: Partial<PaceSettings> = {}): PaceSettings => ({ on: true, end: { type: "clock", at: at(23) }, climax: "z", reserves: {}, epilogue: 15, ...over })
const start = (over?: Partial<PaceSettings>, from = at(19)): PlayState => ({ ...emptyPlay(), pace: openingPace(from, settings(over)) })
/** Conduz a partida: cada passo é a hora e o que o mestre fez. */
const run = (state: PlayState, ...steps: [number, "go" | "done" | "postponed" | "pause" | "resume", string?][]) =>
    steps.reduce((now, [when, what, id]) => {
        const command: PlayCommand =
            what === "go"
                ? { type: "current", sceneId: id ?? null, revision: now.current.revision, sceneRevision: null }
                : what === "pause" || what === "resume"
                  ? { type: "pace-clock", paused: what === "pause", revision: now.pace!.clockRevision }
                  : { type: "scene", sceneId: id!, mark: what, revision: now.scenes[id!]?.revision ?? 0, currentRevision: null }
        return applyPlay(now, command, when)
    }, state)
const read = (state: PlayState, now: number, scenes = SCENES, endedAt: number | null = null) => readPacing({ pace: state.pace!, marks: state.scenes, scenes, endedAt }, now)
const minutesOf = (ms: number | null | undefined) => (ms === null || ms === undefined ? null : ms / MIN)

describe("projeção e aviso do clímax", () => {
    it.each([
        ["com a primeira em jogo há 50 min", [], at(22, 15), at(23)],
        ["com a primeira concluída", [[at(19, 50), "done", "a"]], at(22, 5), at(22, 50)],
        ["com a terceira também adiada", [[at(19, 50), "done", "a"], [at(19, 50), "postponed", "c"]], at(21, 5), at(21, 50)],
    ] as const)("19h50 %s", (_, steps, projected, withOptional) => {
        const { projected: main, withOptional: all, remaining } = read(run(start(), [at(19), "go", "a"], ...(steps as unknown as [number, "done", string][])), at(19, 50))
        expect(main).toEqual({ at: projected, missing: 0 })
        expect(all).toEqual({ at: withOptional, missing: 0 })
        expect(minutesOf(remaining)).toBe(190)
    })

    it("avisa às 21h45, e não às 21h44, que o clímax precisa começar", () => {
        const state = run(start(), [at(19), "go", "a"], [at(20), "done", "a"], [at(20), "go", "c"])
        const before = read(state, at(21, 44))
        expect(before.alert).toBeNull()
        expect(minutesOf(before.alertIn)).toBe(1)
        const now = read(state, at(21, 45))
        expect(now.alert).toEqual({ kind: "climax", key: "climax:0" })
        expect(minutesOf(now.reserved.ms)).toBe(75)
        expect(alertText("climax", now, "z", 15)).toBe("Hora de começar “Ritual”: 1 h 15 min reservados, com o epílogo.")
    })

    it("não avisa com o clímax em jogo nem depois de resolvido, e uma cena adiada volta à conta ao ser retomada", () => {
        const late = [at(21, 45), "go", "z"] as [number, "go", string]
        expect(read(run(start(), late), at(22)).alert).toBeNull()
        expect(read(run(start(), late, [at(21, 50), "done", "z"]), at(22)).alert).toBeNull()
        const back = run(start(), [at(19), "go", "a"], [at(19, 10), "postponed", "a"])
        expect(read(back, at(19, 10)).projected!.at).toBe(at(21, 25))
        expect(read(run(back, [at(19, 10), "go", "a"]), at(19, 10)).projected!.at).toBe(at(22, 15))
    })

    it("avisa quando o tempo acaba, e o dispensado só volta se o ajuste mudar", () => {
        const state = run(start({ climax: null, epilogue: 0 }), [at(19), "go", "a"])
        expect(read(state, at(22, 59)).alert).toBeNull()
        const { alert } = read(state, at(23))
        expect(alert).toEqual({ kind: "end", key: "end:0" })
        const dismissed = applyPlay(state, { type: "pace-dismiss", key: alert!.key }, at(23))
        expect(read(dismissed, at(23, 30)).alert).toBeNull()
        expect(applyPlay(dismissed, { type: "pace-dismiss", key: alert!.key }, at(23))).toBe(dismissed)
        const changed = applyPlay(dismissed, { type: "pace-set", settings: settings({ climax: null, end: { type: "clock", at: at(23, 15) } }), revision: 0 }, at(23))
        expect(read(changed, at(23, 15)).alert).toEqual({ kind: "end", key: "end:1" })
        expect(applyPlay(changed, { type: "pace-dismiss", key: "end:0" }, at(23))).toBe(changed)
    })

    it("desligado, ou sem término combinado, não avisa nada", () => {
        expect(read(start({ on: false }), at(23, 30)).alert).toBeNull()
        expect(read(start({ end: null }), at(23, 30))).toMatchObject({ alert: null, end: null, remaining: null, alertIn: null })
    })
})

describe("pausa, revisita e reconexão", () => {
    it("em hora fixa a pausa reduz o que resta, e em tempo de jogo empurra o término", () => {
        const steps = [[at(19), "go", "a"], [at(20), "pause"], [at(20, 30), "resume"]] as [number, "go", string][]
        const clock = read(run(start(), ...steps), at(21))
        expect([minutesOf(clock.time.total), clock.end, minutesOf(clock.remaining)]).toEqual([90, at(23), 120])
        const played = read(run(start({ end: { type: "played", minutes: 240 } }), ...steps), at(21))
        expect([minutesOf(played.time.total), played.end, minutesOf(played.remaining)]).toEqual([90, at(23, 30), 150])
    })

    it("pausada em tempo de jogo, o restante fica parado e nenhum aviso chega sozinho", () => {
        const state = run(start({ end: { type: "played", minutes: 120 } }), [at(19), "go", "a"], [at(20), "pause"])
        expect(minutesOf(read(state, at(22)).remaining)).toBe(60)
        expect(read(state, at(22)).alertIn).toBeNull()
        // Em hora fixa o relógio não espera.
        expect(minutesOf(read(run(start(), [at(20), "pause"]), at(21)).alertIn)).toBe(45)
    })

    it("conta uma revisita, sem confundir pausa com volta", () => {
        const state = run(start(), [at(19), "go", "a"], [at(19, 20), "pause"], [at(19, 30), "resume"], [at(19, 40), "go", "c"], [at(20), "go", "a"], [at(20, 10), "go"])
        const time = timeOf(state.pace!, at(20, 25))
        expect([minutesOf(time.scenes.get("a")!.played), time.scenes.get("a")!.visits]).toEqual([40, 2])
        expect([minutesOf(time.scenes.get("c")!.played), time.scenes.get("c")!.visits]).toEqual([20, 1])
        expect([minutesOf(time.idle), minutesOf(time.total)]).toEqual([15, 75])
        expect(rowText(read(state, at(20, 25)).rows[0]!)).toBe("40 min de 1 h · 2ª vez")
    })

    it("concluir uma cena e abrir outra no mesmo instante não cria visita nem tempo sem cena", () => {
        const time = timeOf(run(start(), [at(19), "go", "a"], [at(20), "done", "a"], [at(20), "go", "a"]).pace!, at(21))
        expect(time.scenes.get("a")).toEqual({ played: 120 * MIN, visits: 1 })
        expect(time.idle).toBe(0)
    })

    it("a troca feita sem conexão entra na hora do clique, e nunca antes do que já está na linha", () => {
        const { pace } = run(start(), [at(20), "go", "a"])
        expect(commandTime(pace, at(20, 45), 25 * MIN)).toBe(at(20, 20))
        expect(commandTime(pace, at(20, 45), 90 * MIN)).toBe(at(20))
        expect(commandTime(pace, at(20, 45), -90 * MIN)).toBe(at(20, 45))
        expect(tracked(pace!, { sceneId: "a" }, at(20, 30))).toBe(pace)
    })

    it("a fila mostra a troca já com o relógio do servidor", () => {
        const command: PlayCommand = { type: "current", sceneId: "a", revision: 0, sceneRevision: null }
        const queue = enqueue(EMPTY_QUEUE, { operation: "1", playId: "p", at: at(18, 10), command })
        expect(preview(start(), queue, 60 * MIN).pace!.track.at(-1)).toEqual({ at: at(19, 10), sceneId: "a", paused: false })
    })

    it("pausa e ajuste têm a sua revisão: um recusado não leva o outro nem a cena", () => {
        const state = run(start(), [at(19, 10), "pause"])
        const stale: PlayCommand = { type: "pace-clock", paused: true, revision: 0 }
        expect(isFresh(state, stale)).toBe(false)
        expect(renew(state, stale)).toEqual({ ...stale, revision: 1 })
        expect(isFresh(state, { type: "pace-set", settings: settings(), revision: 0 })).toBe(true)
        const item = (operation: string, command: PlayCommand): Pending => ({ operation, playId: "p", at: 1, command })
        const queue = [item("1", stale), item("2", { type: "pace-set", settings: settings(), revision: 0 }), item("3", { type: "pace-clock", paused: false, revision: 1 }), item("4", { type: "current", sceneId: "a", revision: 0, sceneRevision: null })].reduce(enqueue, EMPTY_QUEUE)
        expect(refuse(queue, "1", "Mudou").pending.map((row) => row.operation)).toEqual(["2", "4"])
    })

    it("reaplicar o ajuste recusado leva só o que o mestre mudou", () => {
        const base = settings({ reserves: { a: 10, c: 20 } })
        const mine: PlayCommand = { type: "pace-set", settings: { ...base, end: { type: "clock", at: at(23, 15) }, reserves: { c: 25 } }, base, revision: 0 }
        const other = settings({ on: false, climax: null, epilogue: 40, reserves: { a: 10, c: 20, z: 50 } })
        const state = applyPlay(start({ reserves: base.reserves }), { type: "pace-set", settings: other, revision: 0 }, at(20))
        expect(renew(state, mine)).toEqual({ type: "pace-set", settings: { ...other, end: { type: "clock", at: at(23, 15) }, reserves: { c: 25, z: 50 } }, base: other, revision: 1 })
        // Ainda sem ajuste nenhum, vale o que foi pedido.
        const none: PlayState = { ...emptyPlay(), pace: openingPace(at(19)) }
        expect(renew(none, mine)).toEqual(mine)
    })

    it("o aviso dispensado sobre um ajuste recusado não esconde o do ajuste de outra janela", () => {
        const item = (operation: string, command: PlayCommand): Pending => ({ operation, playId: "p", at: at(21), command })
        const mine = settings({ epilogue: 60 })
        const set = item("set", { type: "pace-set", settings: mine, base: settings(), revision: 0 })
        const dismiss = item("dismiss", { type: "pace-dismiss", key: "climax:1", setting: shownSetting(start(), enqueue(EMPTY_QUEUE, set)) })
        const queue = [item("before", { type: "pace-dismiss", key: "climax:0" }), set, dismiss, item("scene", { type: "current", sceneId: "a", revision: 0, sceneRevision: null })].reduce(enqueue, EMPTY_QUEUE)
        expect(preview(start(), queue).pace!.dismissed).toEqual(["climax:1"])
        const theirs = applyPlay(start(), { type: "pace-set", settings: settings({ epilogue: 90 }), revision: 0 }, at(21))
        // Antes mesmo da recusa, a tela já mostra o aviso do ajuste que valeu.
        expect(preview(theirs, queue).pace!.dismissed).toEqual([])
        const next = refuse(queue, "set", "Mudou")
        expect([next.pending.map((row) => row.operation), next.refused.map((row) => row.operation)]).toEqual([["before", "scene"], ["set"]])
        // O ajuste já valeu e só a confirmação não chegou: a dispensa continua sendo dele.
        const saved = applyPlay(start(), set.command, at(21))
        expect(preview(saved, queue).pace!.dismissed).toEqual(["climax:1"])
    })

    it("o aviso do ajuste já salvo por outra janela, dispensado antes da recusa do daqui, continua dispensado", () => {
        const item = (operation: string, command: PlayCommand): Pending => ({ operation, playId: "p", at: at(21), command })
        const waiting = enqueue(EMPTY_QUEUE, item("set", { type: "pace-set", settings: settings({ epilogue: 60 }), base: settings(), revision: 0 }))
        expect(shownSetting(start(), waiting)).toBe("set")
        const theirs = applyPlay(start(), { type: "pace-set", settings: settings({ epilogue: 90 }), revision: 0 }, at(21))
        expect(shownSetting(theirs, waiting)).toBeUndefined()
        const queue = enqueue(waiting, item("dismiss", { type: "pace-dismiss", key: "climax:1", setting: shownSetting(theirs, waiting) }))
        expect(preview(theirs, queue).pace!.dismissed).toEqual(["climax:1"])
        const next = refuse(queue, "set", "Mudou")
        expect([next.pending.map((row) => row.operation), next.refused.map((row) => row.operation)]).toEqual([["dismiss"], ["set"]])
        expect(preview(theirs, next).pace!.dismissed).toEqual(["climax:1"])
    })

    it("com dois ajustes na fila, a dispensa é do último, e sai com ele quando o primeiro é recusado", () => {
        const item = (operation: string, command: PlayCommand): Pending => ({ operation, playId: "p", at: at(21), command })
        const sets = [item("one", { type: "pace-set", settings: settings({ epilogue: 60 }), revision: 0 }), item("two", { type: "pace-set", settings: settings({ epilogue: 70 }), revision: 1 })].reduce(enqueue, EMPTY_QUEUE)
        expect(shownSetting(start(), sets)).toBe("two")
        const next = refuse(enqueue(sets, item("dismiss", { type: "pace-dismiss", key: "climax:2", setting: "two" })), "one", "Mudou")
        expect([next.pending, next.refused.map((row) => row.operation)]).toEqual([[], ["one", "two"]])
    })
})

describe("cálculo", () => {
    it("a reserva fica no lugar da estimativa, sem somar as duas", () => {
        const state = run(start({ reserves: { z: 90, c: 30 }, epilogue: 0 }), [at(19), "go", "a"])
        const { rows, reserved, projected } = read(state, at(19))
        expect(rows.map((row) => minutesOf(row.left))).toEqual([60, 45, 30, 90])
        expect(minutesOf(reserved.ms)).toBe(120)
        expect(projected!.at).toBe(at(22))
    })

    it("sem estimativa diz o mínimo, e sem nenhuma não projeta", () => {
        const open = [SCENES[0]!, { ...SCENES[2]!, minutes: null }, { ...SCENES[3]!, minutes: null }]
        const { projected } = read(start({ epilogue: 0 }), at(19), open)
        expect(projectionText(projected!, at(19))).toBe("Pelo menos até 20h00 · 2 cenas sem estimativa")
        const blind = read(start(), at(19), open.slice(1))
        expect([blind.projected, unpredictable(blind)]).toEqual([null, true])
        const empty = read(start(), at(19), [])
        expect([empty.projected, unpredictable(empty)]).toEqual([null, false])
        // Sem cena por jogar não falta estimativa: resta o epílogo.
        const over = read(run(start(), [at(19), "done", "c"], [at(19), "done", "z"]), at(19), open.slice(1))
        expect([over.projected?.at, unpredictable(over)]).toEqual([at(19, 15), false])
    })

    it("a cena que passou do previsto não devolve tempo", () => {
        const { rows, projected } = read(run(start({ epilogue: 0 }), [at(19), "go", "a"]), at(20, 20))
        expect([minutesOf(rows[0]!.left), rowText(rows[0]!)]).toEqual([0, "1 h 20 min de 1 h"])
        expect(projected!.at).toBe(at(22, 20))
    })

    it("a partida antiga conta o total desde o começo, e o tempo por cena da primeira mudança em diante", () => {
        const state: PlayState = { ...emptyPlay(), current: { sceneId: "a", revision: 1 }, pace: legacyPace(at(19)) }
        const time = timeOf(run(state, [at(20), "go", "c"]).pace!, at(20, 30))
        expect([minutesOf(time.total), minutesOf(time.unknown), time.idle, minutesOf(time.scenes.get("c")!.played)]).toEqual([90, 60, 0, 30])
        expect(time.scenes.has("a")).toBe(false)
        // Ficar sem cena também é a primeira mudança.
        const idle = timeOf(run(state, [at(20), "go"]).pace!, at(20, 30))
        expect([minutesOf(idle.unknown), minutesOf(idle.idle)]).toEqual([60, 30])
    })

    it("encerrada, não projeta, não avisa e para no fim", () => {
        const reading = read(run(start(), [at(19), "go", "a"]), at(23, 59), SCENES, at(22))
        expect(reading).toMatchObject({ now: at(22), closed: true, projected: null, withOptional: null, alert: null })
        expect([minutesOf(reading.time.total), minutesOf(reading.remaining), nextTick(reading)]).toEqual([180, 60, null])
    })

    it("a tela volta a contar no próximo minuto ou no instante do aviso", () => {
        expect(nextTick(read(start(), at(19) + 20_000))).toBe(40_000)
        // Começou aos 30 s: o minuto jogado muda antes do minuto do relógio.
        expect(nextTick(read(start({}, at(19) + 30_000), at(19, 1) + 10_000))).toBe(20_000)
        const alert = run(start({ end: { type: "clock", at: at(23) + 5_000 } }))
        expect(nextTick(read(alert, at(21, 45)))).toBe(5_000)
    })

    it("lê o tempo previsto do roteiro", () => {
        const block = (sceneId: string, over: object, removed = false) => ({ sceneId, removed, content: { ...emptyBlock("pace"), ...over } as never })
        expect(paceScenes([{ id: "a", title: "A" }, { id: "b", title: "B" }], [block("a", { minutes: 20, required: false }), block("b", { minutes: 30 }, true)])).toEqual([
            { id: "a", title: "A", minutes: 20, required: false },
            { id: "b", title: "B", minutes: null, required: true },
        ])
    })

    it("sugere o clímax só na última sessão de uma one-shot", () => {
        const scenes = [...SCENES, { id: "x", title: "Festa", minutes: 10, required: false }]
        expect(suggestedPace({ format: "one_shot", minutes: 240, last: true, scenes })).toEqual({ on: true, end: { type: "played", minutes: 240 }, climax: "z", reserves: {}, epilogue: 0 })
        expect(suggestedPace({ format: "one_shot", minutes: 240, last: false, scenes }).climax).toBeNull()
        expect(suggestedPace({ format: "campaign", minutes: null, last: true, scenes })).toMatchObject({ climax: null, end: null })
    })
})

describe("textos", () => {
    it("diz o dia quando não é hoje, e um horário que passou é o de amanhã", () => {
        expect(nextClock("23:00", at(19))).toBe(at(23))
        const tomorrow = nextClock("01:15", at(19))
        expect(tomorrow).toBe(new Date(2026, 11, 26, 1, 15).getTime())
        expect(clockText(tomorrow, at(19))).toBe("01h15 de amanhã")
        expect(clockText(new Date(2026, 11, 27, 9).getTime(), at(19))).toBe("09h00 de 27/12")
    })
    it("mostra só os minutos completos", () => {
        expect(playedText(80 * MIN + 59_000)).toBe("1 h 20 min")
        expect(alertKey("end", { settingsRevision: 3 })).toBe("end:3")
    })
})

describe("num caminho de duração (DND-175)", () => {
    it("conta o tempo dele e deixa as cenas de fora fora da conta", () => {
        const blocks = [{ sceneId: "a", content: { ...emptyBlock("pace"), minutes: 60, required: true } }, { sceneId: "b", content: { ...emptyBlock("pace"), minutes: 45, required: false } }] as Parameters<typeof paceScenes>[1]
        const scenes = [{ id: "a", title: "Chegada" }, { id: "b", title: "Mercado" }, { id: "c", title: "Cripta" }]
        const route = [{ id: "a", out: false, minutes: 25 }, { id: "b", out: true, minutes: null }, { id: "c", out: false, minutes: null }]
        expect(paceScenes(scenes, blocks, route)).toEqual([{ id: "a", title: "Chegada", minutes: 25, required: true }, { id: "c", title: "Cripta", minutes: null, required: true }])
        expect(nextScene(emptyPlay(), ["b", "a", "c"], new Set(["b"]))).toBe("a")
    })
})
