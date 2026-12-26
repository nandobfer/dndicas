import { describe, expect, it } from "vitest"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { adaptBoard, adaptRoute, adviceOf, carriedRoute, clueHomes, clueMoves, clueNeeds, clueTargets, offeredOptions, offeredTypes, openScenes, previewOf, resourceFates, strandedClues, switchTo, toggleChoice, undoRoute, type AdaptInput, type AdaptRecord, type ClueKnown } from "@/features/campaigns/play/adapt"
import { openingPace, paceScenes, readPacing, tracked } from "@/features/campaigns/play/pacing"
import type { PlayState } from "@/features/campaigns/play/types"
import type { PrepResource } from "@/features/campaigns/session-prep/resources"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock, type PrepBlock } from "@/features/campaigns/session-prep/types"
import { checkRoute, isBlocked } from "@/features/campaigns/session-routes/check"
import { placedBlocks, routeScenes, scenePrint, skippedIn } from "@/features/campaigns/session-routes/effective"
import { emptyRoute, PLANNED, type Route, type RoutePlan, type ScriptScene } from "@/features/campaigns/session-routes/types"
import { add, all, any, nameOf, P, plan } from "../plan/build"
import { block, clue, extra, paces, route, row, TIMES, way } from "../session-routes/build"

const MIN = 60_000
const START = 1_000_000 * MIN
const MIRA = "a".repeat(24)
const REF = { type: "entry" as const, id: MIRA }
const carta = (over: object = {}, block_: Partial<PrepBlock> = {}) => block("carta", "Cripta", 1, clue("A carta", { ways: [way("lareira"), way("Mira", null, REF)], ...over }), block_)
const story = (...commands: PlanCommand[]) => plan(add("Cap", "chapter"), add("Noite 1", "session", "Cap"), ...TIMES.map(([name]) => add(name, "scene", "Noite 1")), ...commands)
const scenes = (): ScriptScene[] => TIMES.map(([name]) => ({ id: P(name), title: name, summary: "", involved: name === "Salão" ? [MIRA] : [], played: false }))

interface Setup {
    blocks?: PrepBlock[]
    essential?: Partial<RoutePlan>
    extended?: Partial<RoutePlan>
    at?: Route
    /** Cenas em jogo, na ordem, e há quantos minutos cada uma começou depois da partida. */
    track?: [string, number][]
    marks?: Record<string, "done" | "skipped" | "postponed">
    found?: string[]
    end?: number | null
    climax?: string | null
    content?: ReturnType<typeof story>
    gone?: string[]
    added?: string[]
    locked?: string[]
    partial?: Record<string, ClueKnown>
    last?: AdaptRecord | null
}
/** Portão 60, Salão 60, Cripta 45 (opcional, com a carta) e Ritual 75: quatro horas. */
function setup({ blocks = [carta()], essential = {}, extended = {}, at = PLANNED, track = [["Portão", 0]], marks = {}, found = [], end = 240, climax = "Ritual", content = story(), gone = [], added = [], locked = [], partial = {}, last = null }: Setup = {}, minute = 0) {
    const script = { scenes: scenes(), blocks: [...paces(), ...blocks] }
    let pace = openingPace(START, { on: true, end: end === null ? null : { type: "clock", at: START + end * MIN }, climax: climax && P(climax), reserves: {}, epilogue: 0 })
    for (const [name, minutes] of track) pace = tracked(pace, { sceneId: P(name) }, START + minutes * MIN)
    const state = {
        current: { sceneId: pace.track.at(-1)!.sceneId, revision: 1 },
        scenes: Object.fromEntries(Object.entries(marks).map(([name, mark]) => [P(name), { mark, at: START, revision: 1 }])),
        clues: Object.fromEntries(found.map((name) => [P(name), { found: true, revision: 1 }])),
        notes: [], pace,
    } as unknown as PlayState
    const input: AdaptInput = { script, route: at, drafts: { essential: { ...emptyRoute(), ...essential }, extended: { ...emptyRoute(), ...extended } }, added: added.map(P), state, content, gone: new Set(gone), locked: new Set(locked.map(P)), partial: new Map(Object.entries(partial).map(([name, known]) => [P(name), known])), last }
    const board = adaptBoard(input)
    const used = at.key === "planned" && !at.adapted ? undefined : routeScenes(script, at)
    const reading = readPacing({ pace, marks: state.scenes, scenes: paceScenes(script.scenes, script.blocks, used), endedAt: null }, START + minute * MIN)
    return { input, board, reading, script }
}
const id = (type: string, name: string) => `${type}:${P(name)}`
const names = (rows: readonly { id: string }[]) => rows.map((option) => [option.id.split(":")[0], nameOf(option.id.split(":")[1]!)].join(" "))
const applied = (result: ReturnType<typeof adaptRoute>) => {
    if ("problem" in result) throw new Error(result.problem)
    return result
}
const SHORT: Partial<RoutePlan> = { scenes: [row("Portão", "condense", { minutes: 25 }), row("Salão", "condense", { minutes: 35, how: "Vá ao duelo." }), row("Cripta", "skip", { transition: "O zelador conta." }), row("Ritual", "condense", { minutes: 60 })], clues: [{ id: P("carta"), sceneId: P("Salão"), text: "Mira confessa.", source: REF }] }

describe("critérios de aceite", () => {
    it("com 40 minutos de atraso, tira o encontro opcional e leva a pista para uma cena que ainda vai acontecer", () => {
        // O Portão levou 100 minutos no lugar de 60.
        const { input, board, reading, script } = setup({ track: [["Portão", 0], ["Salão", 100]], marks: { Portão: "done" }, blocks: [carta({ ways: [way("lareira"), way("Mira", null, REF)] }), block("Mira no Ritual", "Ritual", 1, clue("Outra", { ref: REF, ways: [way("altar")] }))] }, 100)
        expect(adviceOf(reading)).toBe("late")
        expect(names(offeredOptions(board, reading).gain)).toEqual(["skip Cripta"])
        const choices = [id("skip", "Cripta")]
        expect(previewOf(board, choices, reading)).toEqual({ at: START + 235 * MIN, missing: 0 })
        const needs = clueNeeds(board, choices)
        expect(needs).toMatchObject([{ clue: { id: P("carta") }, must: true, suggested: P("Salão") }])
        expect(needs[0]!.places.map((place) => place.title)).toEqual(["Salão", "Ritual"])
        const { route: next, extras } = applied(adaptRoute(input, board, { choices, clues: clueTargets(needs, {}) }))
        expect(extras).toEqual([])
        expect(next).toMatchObject({ key: "planned", adapted: true })
        expect([...skippedIn(script, next)].map(nameOf)).toEqual(["Cripta"])
        expect(placedBlocks(script, next).find((item) => item.id === P("carta"))).toMatchObject({ sceneId: P("Salão"), content: { ways: [{ text: "Por Mira.", source: REF }] } })
    })
    it("adiantado, só oferece o preparado que cabe na folga, com o término de cada conta", () => {
        const extended = { scenes: [row("Salão", "expand", { minutes: 90 }), row("Ritual", "expand", { minutes: 200 })], extras: [extra("Moinho", "Salão"), extra("Baile", "Cripta", { minutes: 120 })] }
        const { board, reading } = setup({ extended, marks: { Portão: "done" }, track: [["Portão", 0], ["Salão", 20]] }, 20)
        expect(adviceOf(reading)).toBe("spare")
        const { gain, add: more } = offeredOptions(board, reading)
        expect(gain).toEqual([])
        // Sobram 40: o Ritual ampliado pede 125 e o Baile, 120. O Salão está em jogo e não muda.
        expect(names(more)).toEqual(["extra Moinho"])
        expect(previewOf(board, [id("extra", "Moinho")], reading)!.at).toBe(START + 230 * MIN)
    })
})

describe("o que já aconteceu", () => {
    it("cena em jogo, visitada ou marcada não tem mudança, nem o clímax sai", () => {
        const { board } = setup({ essential: { scenes: [...SHORT.scenes!.slice(0, 3), row("Ritual", "skip")] }, track: [["Portão", 0], ["Salão", 10]], marks: {} }, 20)
        expect(names(board.options)).toEqual(["skip Cripta"])
        expect(names(setup({ marks: { Cripta: "done" }, track: [] }).board.options)).toEqual([])
    })
    it("uma cena que ficou para trás não volta nem é acrescentada", () => {
        const at: Route = { ...route("planned"), plan: { ...emptyRoute(), scenes: [row("Salão", "skip"), row("Ritual", "skip")] }, adapted: true }
        const { board } = setup({ at, extended: { extras: [extra("Prólogo", null), extra("Moinho", "Cripta")] }, track: [["Cripta", 0]] })
        expect(names(board.options)).toEqual(["restore Ritual", "extra Moinho"])
    })
    it("a pista encontrada não pede lugar", () => {
        const { input, board } = setup({ found: ["carta"] })
        expect(clueNeeds(board, [id("skip", "Cripta")])).toEqual([])
        expect(applied(adaptRoute(input, board, { choices: [id("skip", "Cripta")], clues: [] })).route.plan!.clues).toEqual([])
    })
})

describe("opções", () => {
    it("vêm na ordem: condensar, tirar o opcional, o que o Essencial tira; e a proposta para outro texto não vale", () => {
        const { board, script } = setup({ essential: { scenes: [row("Salão", "skip", { transition: "Corte." }), row("Ritual", "condense", { minutes: 60 })] } })
        expect(names(board.options)).toEqual(["condense Ritual", "skip Cripta", "skip Salão"])
        const print = scenePrint(script.scenes[3]!, script.blocks)
        expect(names(setup({ essential: { scenes: [row("Ritual", "condense", { minutes: 60, print })] } }).board.options)).toContain("condense Ritual")
        expect(names(setup({ essential: { scenes: [row("Ritual", "condense", { minutes: 60, print: "outra" })] } }).board.options)).not.toContain("condense Ritual")
    })
    it("trecho bloqueado impede encolher e tirar; dependência impede tirar, com o motivo", () => {
        const locked = block("runas", "Cripta", 2, clue("Runas"), { locked: true })
        expect(names(setup({ blocks: [carta(), locked] }).board.options)).toEqual([])
        const content = plan(add("Cap", "chapter"), add("Noite 1", "session", "Cap"), ...TIMES.map(([name]) => add(name, "scene", "Noite 1", name === "Ritual" ? { requires: [all("Cripta")] } : {})))
        const { input, board } = setup({ content })
        expect(board.options).toMatchObject([{ type: "skip", blocked: expect.stringContaining("Ritual") }])
        expect(adaptRoute(input, board, { choices: [id("skip", "Cripta")], clues: [{ id: P("carta"), sceneId: P("Salão") }] })).toMatchObject({ problem: expect.stringContaining("depende") })
    })
    it("cada cena tem uma mudança só, e o caminho inteiro marca tudo o que serve", () => {
        const { input, board } = setup({ essential: SHORT, extended: { scenes: [row("Salão", "expand", { minutes: 90 })] } })
        expect(names(switchTo(board, "essential").map((value) => ({ id: value })))).toEqual(["condense Salão", "condense Ritual", "skip Cripta"])
        expect(toggleChoice(board, [id("condense", "Salão")], id("expand", "Salão"))).toEqual([id("expand", "Salão")])
        expect(adaptRoute(input, board, { choices: [id("condense", "Salão"), id("expand", "Salão")], clues: [] })).toHaveProperty("problem")
        expect(adaptRoute(input, board, { choices: [id("skip", "Portão")], clues: [] })).toHaveProperty("problem")
        expect(adaptRoute(input, board, { choices: [], clues: [] })).toHaveProperty("problem")
    })
    it("trocar para o Essencial no restante leva a pista para o destino que ele já tinha", () => {
        const { input, board, script } = setup({ essential: SHORT })
        const choices = switchTo(board, "essential")
        const next = applied(adaptRoute(input, board, { choices, clues: clueTargets(clueNeeds(board, choices), {}) })).route
        expect(routeScenes(script, next).map(({ title, mode, minutes, how }) => [title, mode, minutes, how])).toEqual([["Portão", "keep", 60, ""], ["Salão", "condense", 35, "Vá ao duelo."], ["Cripta", "skip", null, ""], ["Ritual", "condense", 60, ""]])
        expect(next.plan!.clues).toEqual(SHORT.clues)
        expect(isBlocked(checkRoute({ script, content: story(), minutes: 240, oneShot: true, others: [], pending: new Map() }, next))).toBe(false)
    })
    it("devolver a cena devolve a pista dela", () => {
        const first = setup()
        const at = applied(adaptRoute(first.input, first.board, { choices: [id("skip", "Cripta")], clues: [{ id: P("carta"), sceneId: P("Salão") }] })).route
        const { input, board, script } = setup({ at })
        expect(names(board.options)).toEqual(["restore Cripta"])
        const back = applied(adaptRoute(input, board, { choices: [id("restore", "Cripta")], clues: [] })).route
        expect(back.plan!.clues).toEqual([])
        expect(clueHomes(script, back).get(P("carta"))).toEqual([P("Cripta")])
    })
})

describe("pistas", () => {
    it("sem destino, ou com um que não vai acontecer, não aplica; a bloqueada nunca muda de cena", () => {
        const { input, board } = setup({ blocks: [carta({ ways: [] })], marks: { Portão: "done" }, track: [["Portão", 0], ["Salão", 60]] })
        const choices = [id("skip", "Cripta")]
        expect(clueNeeds(board, choices)[0]).toMatchObject({ must: true, suggested: null })
        for (const clues of [[], [{ id: P("carta"), sceneId: P("Portão") }], [{ id: P("carta"), sceneId: P("Cripta") }]]) expect(adaptRoute(input, board, { choices, clues })).toMatchObject({ problem: expect.stringContaining("A carta") })
        const moved = applied(adaptRoute(input, board, { choices, clues: [{ id: P("carta"), sceneId: P("Ritual") }] }))
        expect(moved.route.plan!.clues).toEqual([{ id: P("carta"), sceneId: P("Ritual"), text: "Uma carta queimada.", source: null }])
    })
    it("fonte morta ou destruída não é sugerida", () => {
        expect(clueNeeds(setup({ gone: [MIRA], essential: { clues: SHORT.clues } }).board, [id("skip", "Cripta")])[0]!.suggested).toBeNull()
    })
    it("a que o mestre já pulou na mesa pode ir para outro lugar, sem ser obrigatório", () => {
        const { input, board, script } = setup({ marks: { Cripta: "skipped" } })
        const needs = clueNeeds(board, [])
        expect(needs).toMatchObject([{ must: false, suggested: P("Salão") }])
        expect(clueTargets(needs, {})).toEqual([])
        const { route: next } = applied(adaptRoute(input, board, { choices: [], clues: clueTargets(needs, { [P("carta")]: P("Salão") }) }))
        expect(clueHomes(script, next).get(P("carta"))).toContain(P("Salão"))
    })
    it("a pista com outra forma de descobrir por jogar não pede nada", () => {
        expect(clueNeeds(setup({ blocks: [carta({ ways: [way("lareira"), way("livro", "Ritual")] })] }).board, [id("skip", "Cripta")])).toEqual([])
    })
    it("o roteiro novo que deixaria a pista sem lugar é percebido", () => {
        const { input, board, script } = setup()
        const at = applied(adaptRoute(input, board, { choices: [id("skip", "Cripta")], clues: [{ id: P("carta"), sceneId: P("Salão") }] })).route
        const without = { ...script, scenes: script.scenes.filter((scene) => scene.id !== P("Salão")) }
        const sight = (of: typeof script, by: Route) => ({ homes: clueHomes(of, by), open: openScenes(of, by, input.state) })
        const settled = () => false
        expect(strandedClues(sight(script, at), sight(script, carriedRoute(at, script, [])), settled)).toEqual([])
        expect(strandedClues(sight(script, at), sight(without, carriedRoute(at, without, [])), settled)).toEqual([P("carta")])
    })
})

describe("tempo", () => {
    it("só sugere com folga suficiente, e nunca acréscimo sem estimativa", () => {
        const at = (end: number) => adviceOf(setup({ end }).reading)
        expect([236, 235, 254, 255].map(at)).toEqual([null, "late", null, "spare"])
        const blank = setup({ blocks: [carta()], end: 400, extended: { extras: [extra("Moinho", "Salão")] } })
        const rows = blank.reading.rows.map((item) => (item.id === P("Salão") ? { ...item, minutes: null, left: null } : item))
        const reading = { ...blank.reading, rows, withOptional: { at: START + 180 * MIN, missing: 1 } }
        expect(adviceOf(reading)).toBeNull()
        expect(offeredOptions(blank.board, reading).add).toEqual([])
    })
    it("sem término combinado não sugere sozinho, mas mostra o que há", () => {
        const { board, reading } = setup({ end: null, extended: { extras: [extra("Moinho", "Salão")] } })
        expect(adviceOf(reading)).toBeNull()
        const { gain, add: more } = offeredOptions(board, reading)
        expect([names(gain), names(more)]).toEqual([["skip Cripta"], ["extra Moinho"]])
    })
})

describe("a mesma regra de alcance", () => {
    // A carta também se descobre no Portão, que já acabou, e no Ritual.
    const blocks = [carta({ ways: [way("lareira"), way("guarda", "Portão"), way("altar", "Ritual")] })]
    const done = { blocks, marks: { Portão: "done" as const }, track: [["Portão", 0], ["Salão", 60]] as [string, number][] }
    it("a pista da cena cortada aparece na forma que ainda pode acontecer, e não na da cena concluída", () => {
        const { input, board, script } = setup(done)
        const choices = [id("skip", "Cripta")]
        expect(clueNeeds(board, choices)).toEqual([])
        expect(clueMoves(board, choices)).toMatchObject([{ clue: { id: P("carta") }, place: { id: P("Ritual") } }])
        const { route: next, record } = applied(adaptRoute(input, board, { choices, clues: [] }))
        expect(placedBlocks(script, next).find((item) => item.id === P("carta"))).toMatchObject({ sceneId: P("Ritual"), content: { ways: expect.arrayContaining([expect.objectContaining({ text: "Por altar." })]) } })
        expect(record.clues).toMatchObject([{ id: P("carta"), before: null, after: { sceneId: P("Ritual") } }])
    })
    it("a pista que não foi tocada continua onde estava, mesmo com a cena dela concluída", () => {
        const { input, board, script } = setup({ ...done, marks: { Cripta: "done" }, track: [], essential: { scenes: [row("Salão", "skip")] } })
        const next = applied(adaptRoute(input, board, { choices: [id("skip", "Salão")], clues: [] })).route
        expect(placedBlocks(script, next).find((item) => item.id === P("carta"))).toMatchObject({ sceneId: P("Cripta") })
    })
})

describe("o que a mesa já decidiu conta para as dependências", () => {
    const either = plan(add("Cap", "chapter"), add("Noite 1", "session", "Cap"), ...TIMES.map(([name]) => add(name, "scene", "Noite 1", name === "Ritual" ? { requires: [any("Portão", "Cripta")] } : {})))
    it.each([["skipped", true], ["postponed", true], ["done", false]] as const)("com o Portão %s, tirar a Cripta é impedido: %s", (mark, stuck) => {
        const { input, board } = setup({ content: either, blocks: [], marks: { Portão: mark }, track: [["Salão", 0]] })
        expect(board.options.find((option) => option.id === id("skip", "Cripta"))!.blocked !== null).toBe(stuck)
        expect("problem" in adaptRoute(input, board, { choices: [id("skip", "Cripta")], clues: [] })).toBe(stuck)
    })
})

describe("trava posta depois", () => {
    it("na preparação de agora, impede encolher e tirar a cena, e a pista não muda de lugar", () => {
        expect(names(setup({ essential: SHORT, locked: ["Cripta", "Salão"] }).board.options)).toEqual(["condense Ritual"])
        expect(clueNeeds(setup({ locked: ["carta"] }).board, [id("skip", "Cripta")])).toMatchObject([{ clue: { locked: true }, places: [], suggested: null }])
    })
    // A carta é do Portão, que já acabou, e também se descobre na Cripta e no Ritual.
    const fromGate = { blocks: [block("carta", "Portão", 1, clue("A carta", { ways: [way("guarda"), way("lareira", "Cripta"), way("altar", "Ritual")] }))], marks: { Portão: "done" as const }, track: [["Portão", 0], ["Salão", 60]] as [string, number][] }
    it("a pista travada não é levada sozinha para a cena que sobra: o corte que pediria isso é recusado", () => {
        const choices = [id("skip", "Cripta")]
        const free = setup(fromGate)
        expect(applied(adaptRoute(free.input, free.board, { choices, clues: [] })).route.plan!.clues).toMatchObject([{ sceneId: P("Ritual") }])
        const { input, board } = setup({ ...fromGate, locked: ["carta"] })
        expect(clueMoves(board, choices)).toEqual([])
        expect(clueNeeds(board, choices)).toMatchObject([{ clue: { locked: true }, must: true, places: [], suggested: null }])
        for (const clues of [[], [{ id: P("carta"), sceneId: P("Ritual") }]]) expect(adaptRoute(input, board, { choices, clues })).toMatchObject({ problem: expect.stringContaining("bloqueada") })
        // Já encontrada, ela não impede o corte nem muda de lugar.
        const known = setup({ ...fromGate, locked: ["carta"], found: ["carta"] })
        expect(applied(adaptRoute(known.input, known.board, { choices, clues: [] })).route.plan!.clues).toEqual([])
    })
    it("a pista travada fica onde o ajuste anterior a pôs, mesmo que a cena dela volte", () => {
        const at: Route = { ...route("planned"), plan: { ...emptyRoute(), scenes: [row("Cripta", "skip")], clues: [{ id: P("carta"), sceneId: P("Salão"), text: "Mira confessa.", source: REF }] }, adapted: true }
        const placeOf = (locked: string[]) => {
            const { input, board, script } = setup({ at, locked })
            return placedBlocks(script, applied(adaptRoute(input, board, { choices: [id("restore", "Cripta")], clues: [] })).route).find((item) => item.id === P("carta"))!.sceneId
        }
        expect([placeOf([]), placeOf(["carta"])]).toEqual([P("Cripta"), P("Salão")])
    })
})

describe("pista que só parte do grupo conhece", () => {
    it("ainda precisa de lugar, com o nome de quem falta; a do grupo todo não", () => {
        const known = { by: ["Bruno"], missing: ["Clara"] }
        const { input, board } = setup({ found: ["carta"], partial: { carta: known }, blocks: [carta({ ways: [] })] })
        expect(clueNeeds(board, [id("skip", "Cripta")])).toMatchObject([{ must: true, clue: { partial: known } }])
        expect(adaptRoute(input, board, { choices: [id("skip", "Cripta")], clues: [] })).toMatchObject({ problem: expect.stringContaining("A carta") })
    })
})

describe("recursos da cena que sai", () => {
    const resource = (key: string, label: string, over: Partial<PrepResource> = {}): PrepResource => ({ key, kind: "document", label, state: "linked", note: "", options: [], ...over })
    const none = { sceneId: null, imageId: null }
    it("mapas e imagens de mesmo nome só são o mesmo quando o vínculo é o mesmo", () => {
        const visuals = [resource("scene", "Ruínas", { kind: "scene" }), resource("image", "Ruínas", { kind: "image" })]
        const rows = (sceneId: string, imageId: string) => [{ id: "a", title: "Cripta", sceneId: "m1", imageId: "i1", resources: visuals }, { id: "b", title: "Ritual", sceneId, imageId, resources: visuals }]
        const places = (sceneId: string, imageId: string) => resourceFates(rows(sceneId, imageId), [], "a", [{ id: "b" }]).map(({ kind, at }) => [kind, at])
        expect(places("m2", "i2")).toEqual([["Cena da mesa", null], ["Imagem", null]])
        expect(places("m1", "i2")).toEqual([["Cena da mesa", "Ritual"], ["Imagem", null]])
        expect(places("m2", "i1")).toEqual([["Cena da mesa", null], ["Imagem", "Ritual"]])
    })
    it("diz o que continua em outra cena por jogar e o que fica de fora", () => {
        const letter = resource("document:1", "Selo")
        const rows = [{ id: "a", title: "Cripta", ...none, resources: [letter, resource("npc:2", "Mira", { kind: "npc" }), resource("scene", "Cena da mesa", { kind: "scene", state: "pending" })] }, { id: "b", title: "Ritual", ...none, resources: [letter] }, { id: "c", title: "Portão", ...none, resources: [resource("npc:2", "Mira", { kind: "npc" })] }]
        expect(resourceFates(rows, [], "a", [{ id: "b" }])).toEqual([{ label: "Selo", kind: "Item ou documento", at: "Ritual" }, { label: "Mira", kind: "NPC", at: null }])
    })
    it("moedas e prêmios narrativos também saem com a cena", () => {
        const coins = { pp: 0, gp: 500, ep: 0, sp: 0, cp: 0 }
        const reward = (sceneId: string, name: string) => ({ sceneId, content: { ...emptyBlock("reward"), items: [{ id: P(name), name, ref: null, count: 1, type: "narrative" }], coins } as PrepContent })
        expect(resourceFates([], [reward("a", "O favor do duque"), reward("b", "Outro")], "a", [{ id: "b" }])).toEqual([{ label: "O favor do duque", kind: "Recompensa", at: null }, { label: expect.stringContaining("500"), kind: "Recompensa", at: null }])
    })
})

describe("desfazer", () => {
    /** Aplica e devolve a partida como ela fica depois. */
    const after = (first: Setup, choices: string[], clues: { id: string; sceneId: string }[] = [], then: Setup = {}) => {
        const start = setup(first)
        const { route: at, record } = applied(adaptRoute(start.input, start.board, { choices, clues }))
        return { start, at, ...setup({ ...first, at, last: { id: P("ajuste"), ...record }, ...then }) }
    }
    const toHall = [{ id: P("carta"), sceneId: P("Salão") }]
    it("devolve condensação, corte e pista: o caminho volta a ser o de antes, sem a marca de adaptado", () => {
        const { input, board } = after({ essential: SHORT }, [id("condense", "Salão"), id("skip", "Cripta")], toHall)
        expect(board.undo).toMatchObject({ kept: [], problem: null, back: [{ type: "condense", title: "Salão" }, { type: "skip", title: "Cripta" }, { type: "clue", title: "A carta" }] })
        expect(undoRoute(input)!.route).toEqual(PLANNED)
    })
    it("a cena já jogada fica como foi, e o resto volta", () => {
        const { input, script } = after({ essential: SHORT }, [id("condense", "Salão"), id("skip", "Cripta")], toHall, { marks: { Portão: "done", Salão: "done" }, track: [["Portão", 0], ["Salão", 60]] })
        const { route: next, undo } = undoRoute(input)!
        expect(undo.kept).toMatchObject([{ type: "condense", title: "Salão", why: expect.stringContaining("jogada") }])
        expect([...skippedIn(script, next!)]).toEqual([])
        expect(next).toMatchObject({ adapted: true })
        expect(next!.plan!.scenes).toMatchObject([{ id: P("Salão"), mode: "condense" }])
        expect(clueHomes(script, next!).get(P("carta"))).toEqual([P("Cripta")])
    })
    it("a pista já encontrada e a cena que ficou para trás não voltam; sem nada para voltar, não desfaz", () => {
        const { input } = after({}, [id("skip", "Cripta")], toHall, { found: ["carta"], marks: { Ritual: "done" } })
        expect(undoRoute(input)).toMatchObject({ route: null, undo: { problem: expect.stringContaining("Nada") } })
    })
    it("o que outro ajuste mudou depois continua", () => {
        const { at, input } = after({ essential: SHORT }, [id("condense", "Salão"), id("condense", "Ritual")])
        const later: Route = { ...at, plan: { ...at.plan!, scenes: at.plan!.scenes.map((item) => (item.id === P("Ritual") ? { ...item, minutes: 10 } : item)) } }
        const { route: next, undo } = undoRoute({ ...input, route: later })!
        expect(undo.kept).toMatchObject([{ title: "Ritual", why: "ela mudou depois" }])
        expect(next!.plan!.scenes).toMatchObject([{ id: P("Ritual"), minutes: 10 }])
    })
    it("não desfaz se a pista travada depois teria de mudar de cena", () => {
        const at: Route = { ...route("planned"), plan: { ...emptyRoute(), scenes: [row("Cripta", "skip")] }, adapted: true }
        const first = { at, blocks: [block("carta", "Portão", 1, clue("A carta", { ways: [way("lareira", "Cripta"), way("altar", "Ritual")] }))], marks: { Portão: "done" as const }, track: [["Portão", 0], ["Salão", 60]] as [string, number][] }
        expect(undoRoute(after(first, [id("restore", "Cripta")]).input)!.undo.problem).toBeNull()
        expect(undoRoute(after(first, [id("restore", "Cripta")], [], { locked: ["carta"] }).input)).toMatchObject({ route: null, undo: { problem: expect.stringContaining("bloqueada") } })
    })
    it("não desfaz se a pista ficaria sem uma cena por jogar", () => {
        const at: Route = { ...route("planned"), plan: { ...emptyRoute(), scenes: [row("Cripta", "skip")] }, adapted: true }
        const { input } = after({ at, blocks: [carta({ ways: [] })] }, [id("restore", "Cripta")])
        expect(undoRoute(input)).toMatchObject({ route: null, undo: { problem: expect.stringContaining("A carta") } })
    })
})

describe("o que a sugestão deixa à vista", () => {
    it("conta por tipo só o que está à vista e dá para usar", () => {
        const { board, reading } = setup({ essential: SHORT, end: 200 })
        const { gain, add: more } = offeredOptions(board, reading)
        expect(offeredTypes(gain)).toEqual(["condense", "skip"])
        expect(offeredTypes(gain.map((option) => ({ ...option, blocked: option.type === "skip" ? "Outra cena depende dela." : null })))).toEqual(["condense"])
        expect(offeredTypes(more)).toEqual([])
    })
})
