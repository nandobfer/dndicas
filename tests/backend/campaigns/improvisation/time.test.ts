import { describe, expect, it } from "vitest"
import { timeNotes } from "@/features/campaigns/improvisation/rules"
import { byRequest, clockLimit, estimateChange, fitOf, fitText, forgotten, freshness, minutesLeft, redone, requestText, reviewed, TIME_ACTIONS, TOLD, totalOf, type TimeAction, type TimeBasis, type TimePlanParts, type TimeSituation } from "@/features/campaigns/improvisation/time"
import { openingPace, paceScenes, readPacing } from "@/features/campaigns/play/pacing"
import type { PaceSettings } from "@/features/campaigns/play/types"
import { emptyBlock } from "@/features/campaigns/session-prep/types"

const MIN = 60_000
const START = 1_000_000_000
const pace = (sceneId: string, minutes: number, required = true) => ({ sceneId, content: { ...emptyBlock("pace"), minutes, required } })
const scenes = paceScenes([{ id: "gate", title: "Portão" }, { id: "altar", title: "Altar" }], [pace("gate", 60), pace("altar", 60)])
/** Quatro horas combinadas, com o clímax no Altar e 15 min de epílogo. */
const at = (minutes: number, over: Partial<PaceSettings> = {}) =>
    readPacing({ pace: openingPace(START, { on: true, end: { type: "played", minutes: 240 }, climax: "altar", reserves: {}, epilogue: 15, ...over }), marks: {}, scenes, endedAt: null }, START + minutes * MIN)

describe("quanto o relógio deixa para cada pedido", () => {
    it("o que vai até o fim usa tudo; o resto não toca no tempo guardado", () => {
        const reading = at(120)
        const limits = Object.fromEntries(TIME_ACTIONS.map((action) => [action, clockLimit(action, reading, "gate")]))
        expect(limits).toMatchObject({ end: 120, climax: 120, adapt: 120, shorten: 45, peace: 45, clue: 45 })
        // A folga ainda desconta a cena obrigatória que falta.
        expect(limits.fill).toBe(0)
        // A reserva da cena do pedido é dela mesma.
        expect(clockLimit("shorten", reading, "altar")).toBe(105)
    })
    it("sem partida, sem término ou com o tempo acabado, não inventa minutos", () => {
        expect(clockLimit("end", null, null)).toBeNull()
        expect(clockLimit("end", at(10, { end: null }), null)).toBeNull()
        expect(clockLimit("end", at(300), null)).toBe(0)
    })
    it("a duração dita pelo mestre vence o relógio e só corre com tempo jogado", () => {
        const basis = { asked: 30, action: "end" as const, played: 10 * MIN }
        expect(minutesLeft(basis, { reading: at(238), played: 10 * MIN }, null)).toBe(30)
        expect(minutesLeft(basis, { reading: at(238), played: 22 * MIN }, null)).toBe(18)
        expect(minutesLeft(basis, { reading: null, played: 90 * MIN }, null)).toBe(0)
    })
    it("soma os passos e diz se cabe", () => {
        expect(totalOf([{ minutes: 10 }, { minutes: 20 }])).toBe(30)
        expect([fitText(fitOf(30, 30)), fitText(fitOf(45, 30)), fitText(fitOf(45, null))]).toEqual(["Cabe", "Passa 15 min", "Sem tempo combinado"])
    })
    it("o clímax e o epílogo esquecidos no plano continuam contando, uma vez cada, a não ser que o plano os cite ou deixe de fora", () => {
        const step = (sceneId: string | null) => ({ id: "s", text: "x", minutes: 5, sceneId })
        const out = { sceneId: "altar", minutes: 60, required: false, before: { minutes: 60, required: true } }
        const ending = { ...step(null), epilogue: true }
        const missing = (action: TimeAction, plan: Partial<TimePlanParts>) => forgotten(action, at(120), { steps: [], scenes: [], ...plan }).map(({ title, minutes }) => [title, minutes])
        for (const action of ["climax", "adapt", "end"] as const) {
            expect(missing(action, {})).toEqual([["Altar", 60], ["Epílogo", 15]])
            expect(missing(action, { steps: [step("altar")] })).toEqual([["Epílogo", 15]])
            expect(missing(action, { scenes: [out], steps: [ending] })).toEqual([])
        }
        for (const action of ["shorten", "peace", "clue", "fill"] as const) expect(missing(action, {})).toEqual([])
    })
})

describe("quando um rascunho envelhece", () => {
    const basis: TimeBasis = { requestId: "r", option: 0, action: "end", asked: 30, told: "", limit: 30, impasse: "", played: 0, sceneId: "gate", notes: 1, party: "p", fight: null, checkedAt: 0 }
    const plan: TimePlanParts = { steps: [{ id: "a", text: "Fecham o portão.", minutes: 25, sceneId: "altar" }], scenes: [{ sceneId: "altar", minutes: 20, required: true, before: { minutes: 60, required: true } }], facts: [{ key: "nota:1@a", text: "Fizeram as pazes" }, { key: TOLD, text: "Querem ir embora" }] }
    const now = (over: Partial<TimeSituation> = {}): TimeSituation => ({ playId: "p1", sceneId: "gate", reading: null, played: 0, resolved: new Set(), facts: new Map([["nota:1@a", "Fizeram as pazes"]]), estimates: new Map([["altar", { minutes: 60, required: true }]]), notes: 1, party: "p", fight: null, ...over })
    const fresh = (over: Partial<TimeSituation> = {}, playId: string | null = "p1") => freshness({ basis, playId, sceneId: "gate", plan }, now(over))

    it("nada mudou: continua valendo", () => expect(fresh()).toEqual({ reasons: [], notices: [], left: 30, canRevalidate: true }))
    it.each<[string, Partial<TimeSituation>, string]>([
        ["outra cena em jogo", { sceneId: "altar" }, "scene"],
        ["cena do plano concluída", { resolved: new Set(["altar"]) }, "resolved"],
        ["fato desfeito", { facts: new Map() }, "fact"],
        ["fato corrigido", { facts: new Map([["nota:1@b", "Não fizeram as pazes"]]) }, "fact"],
        ["duração da cena mudou no roteiro", { estimates: new Map([["altar", { minutes: 30, required: true }]]) }, "estimate"],
        ["o tempo passou", { played: 11 * MIN }, "time"],
    ])("vence: %s", (_name, over, reason) => expect(fresh(over)).toMatchObject({ reasons: [reason], canRevalidate: true }))
    it("tolera cinco minutos a menos", () => expect(fresh({ played: 10 * MIN }).reasons).toEqual([]))
    it("a opção que já passava do tempo só vence pelo que encurtou desde então", () => {
        const long = { ...plan, steps: [{ ...plan.steps[0]!, minutes: 45 }] }
        const over = (played: number) => freshness({ basis, playId: "p1", sceneId: "gate", plan: long }, now({ played: played * MIN })).reasons
        expect([over(5), over(6)]).toEqual([[], ["time"]])
    })
    it("anotação, vida e combate só avisam", () => expect(fresh({ notes: 2, party: "q", fight: "f" })).toMatchObject({ reasons: [], notices: ["notes", "party", "fight"] }))
    it("aumentar o tempo guardado vence o plano que vai até o fim; o que ele deixa de fora, ou diminuir, não", () => {
        const guarded = { ...basis, reserves: [{ sceneId: "altar", minutes: 60 }, { sceneId: null, minutes: 15 }] }
        const reasons = (over: Partial<PaceSettings>, changes: Partial<TimeBasis> = {}, scenes = plan.scenes) => freshness({ basis: { ...guarded, ...changes }, playId: "p1", sceneId: "gate", plan: { ...plan, scenes } }, now({ reading: at(120, over) })).reasons
        expect([reasons({}), reasons({ epilogue: 5 }), reasons({ epilogue: 20 }), reasons({ reserves: { altar: 90 } }), reasons({ reserves: { gate: 200 } })]).toEqual([[], [], ["reserve"], ["reserve"], ["reserve"]])
        expect(reasons({ reserves: { altar: 90 } }, {}, [{ ...plan.scenes[0]!, required: false }])).toEqual([])
        expect(reasons({ epilogue: 20 }, { action: "shorten" })).toEqual([])
    })
    it("conferir atualiza o passo do tempo guardado e soma o que foi guardado depois, sem mexer no que o plano já dizia", () => {
        const kept = { id: "r", text: "Epílogo, com o tempo guardado para ele.", minutes: 15, sceneId: null, epilogue: true, reserved: true }
        const with_ = { ...plan, scenes: [], steps: [...plan.steps, kept] }
        const guarded = { ...basis, reserves: [{ sceneId: "altar", minutes: 60 }, { sceneId: null, minutes: 15 }] }
        const steps = (over: Partial<PaceSettings>, from: TimePlanParts = with_, known: Pick<TimeBasis, "action" | "reserves"> = guarded) => reviewed(from, now({ reading: at(120, over) }), known, () => "novo").steps.map(({ id, minutes }) => [id, minutes])
        expect(steps({ epilogue: 20 })).toEqual([["a", 25], ["r", 20]])
        expect(steps({ epilogue: 0 })).toEqual([["a", 25]])
        expect(steps({ reserves: { gate: 200 } })).toEqual([["a", 25], ["r", 15], ["novo", 200]])
        // O epílogo escrito pelo agente é dele: conferir não muda os minutos.
        expect(steps({ epilogue: 20 }, { ...with_, steps: [...plan.steps, { ...kept, reserved: false }] })).toEqual([["a", 25], ["r", 15]])
        expect(steps({ epilogue: 20 }, { ...with_, steps: plan.steps }, { action: "end", reserves: [{ sceneId: "altar", minutes: 60 }] })).toEqual([["a", 25], ["novo", 20]])
    })
    it("a partida encerrada não volta; a que começou depois pode ser conferida", () => {
        expect(fresh({ playId: null })).toMatchObject({ reasons: ["ended"], canRevalidate: false })
        expect(fresh({ playId: "p2" })).toMatchObject({ reasons: ["ended"], canRevalidate: false })
        expect(fresh({}, null)).toMatchObject({ reasons: ["play"], canRevalidate: true })
    })
    it("conferir tira o que não vale mais e parte da estimativa de agora", () => {
        expect(reviewed(plan, now({ resolved: new Set(["altar"]), facts: new Map() }), basis, () => "novo")).toMatchObject({ steps: [{ sceneId: null }], scenes: [], facts: [{ key: TOLD }] })
        expect(reviewed(plan, now({ estimates: new Map([["altar", { minutes: 30, required: true }]]) }), basis, () => "novo").scenes[0]!.before).toEqual({ minutes: 30, required: true })
        // O fato corrigido passa a ser o de agora.
        expect(reviewed(plan, now({ facts: new Map([["nota:1@b", "Não fizeram as pazes"]]) }), basis, () => "novo").facts[0]).toEqual({ key: "nota:1@b", text: "Não fizeram as pazes" })
    })
})

describe("o pedido", () => {
    it("diz a duração, o que aconteceu e se é para refazer", () => {
        const request = { requestId: "r", action: "end" as const, minutes: 30, told: "Fizeram as pazes", place: { sessionId: "s", sceneId: "gate" } }
        expect(requestText(request)).toBe("Encerre a sessão com um final coerente com o que aconteceu. Tenho 30 min. O que aconteceu: Fizeram as pazes")
        expect(requestText({ ...request, minutes: null, told: "" })).toContain("Use o tempo que resta.")
        expect(redone({ requestId: "r", action: "end", asked: 30, left: 12, place: request.place }, "", "novo")).toEqual({ requestId: "novo", action: "end", place: request.place, minutes: 12, told: "", replaces: "r" })
        expect(redone({ requestId: "r", action: "end", asked: 30, left: 1, place: null }, "", "novo").minutes).toBe(5)
        expect(redone({ requestId: "r", action: "end", asked: null, left: 12, place: null }, "", "novo").minutes).toBeNull()
    })
    it("junta as opções do mesmo pedido sem mexer no resto", () => {
        const item = (id: string, requestId?: string, option = 0) => ({ id, time: requestId ? { requestId, option } : null })
        const rows = byRequest([item("b", "r", 1), item("x"), item("a", "r", 0)])
        expect(rows.map((row) => (Array.isArray(row) ? row.map(({ id }) => id) : row.id))).toEqual([["a", "b"], "x"])
    })
    it("o plano grande vira notas em sequência, sem perder nenhum passo", () => {
        const steps = Array.from({ length: 30 }, (_, at) => ({ id: `s${at}`, text: `Passo ${at + 1}. ${"x".repeat(280)}`, minutes: 1, sceneId: null }))
        const notes = timeNotes({ title: "O acordo", time: { transition: "Saem.", steps, consequences: "Fim.", scenes: [], facts: [] } })
        const texts = notes.map((note) => (note.kind === "notes" ? note.text : ""))
        expect(texts.length).toBeGreaterThan(1)
        expect(texts.every((text) => text.length <= 6000)).toBe(true)
        expect(texts.join("\n").match(/Passo \d+\./g)).toHaveLength(30)
        expect(timeNotes({ title: "O acordo", time: { transition: "Saem.", steps: steps.slice(0, 2).map((step) => ({ ...step, text: "Vão." })), consequences: "Fim.", scenes: [], facts: [] } })).toEqual([{ kind: "notes", title: "O acordo · 2 min", text: "Saem.\n\n- **1 min** Vão.\n- **1 min** Vão.\n\n**Consequências**\n\nFim." }])
    })
    it("mostra a duração de antes e a de depois", () => expect(estimateChange({ sceneId: "a", minutes: null, required: false, before: { minutes: 60, required: true } })).toBe("1 h → 1 h, opcional"))
})
