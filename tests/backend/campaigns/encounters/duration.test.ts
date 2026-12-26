import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { exitsOf, gapsOf, usedBy, withSuggestions } from "@/features/campaigns/encounters/alternatives"
import { estimateDuration, measuredRound, remainingDuration, type DurationInput } from "@/features/campaigns/encounters/duration"
import { fitOf } from "@/features/campaigns/encounters/fit"
import { editPlan, emptyPlan, PlanError, type EditContext } from "@/features/campaigns/encounters/lineup"
import { draftOutput, draftPrompt, suggestionsOf } from "@/features/campaigns/server/encounters/prompts"
import type { AlternativeInput } from "@/features/campaigns/encounters/schema"
import type { Alternative, Hero, Unit } from "@/features/campaigns/encounters/types"
import { fitAlert, unknownFit } from "@/features/campaigns/encounters/view"
import { openingPace, readPacing, type PaceScene } from "@/features/campaigns/play/pacing"
import { emptyPlay } from "@/features/campaigns/play/rules"
import type { PaceSettings } from "@/features/campaigns/play/types"
import type { PrepContentOf } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"

const CAST = "11111111-1111-4111-8111-111111111111"
const WAVE = "22222222-2222-4222-8222-222222222222"
const MIN = 60_000
const hero = (n: number, over: Partial<Hero> = {}): Hero => ({ characterId: String(n).padStart(24, "a"), name: `Herói ${n}`, owner: "Ana", level: 1, out: false, hp: { current: 10, max: 10 }, exhaustion: 0, conditions: [], position: null, size: 1, tokenId: null, draftId: null, elsewhere: false, ...over })
const unit = (slot: number, over: Partial<Unit> = {}): Unit => ({ key: `${CAST}:${slot}`, castId: CAST, slot, name: "Goblin", npcId: String(slot).padStart(24, "b"), listed: true, out: false, waveId: null, side: "enemy", hidden: false, position: null, size: 1, kin: "monster:goblin", cr: "1/4", xp: 50, hp: { current: 7, max: 7 }, conditions: [], lit: false, tokenId: null, draftId: null, veiled: false, elsewhere: false, ...over })
/** Quatro personagens de nível 1 contra quatro goblins: dificuldade Baixa. */
const fight = (over: Partial<DurationInput> = {}): DurationInput => ({ units: [1, 2, 3, 4].map((n) => unit(n)), heroes: [1, 2, 3, 4].map((n) => hero(n)), waves: [], terrain: "neutral", experience: null, ...over })
const exit = (over: Partial<Alternative> = {}): Alternative => ({ id: randomUUID(), kind: "retreat", title: "Fogem pela fenda", condition: "Metade caiu", how: "", consequences: "", minutes: 10, waveId: null, origin: "master", edited: false, ...over })

describe("duração estimada", () => {
    it("é sempre uma faixa, e muda com a dificuldade, o terreno e a experiência do grupo", () => {
        expect(estimateDuration(fight())).toMatchObject({ range: { min: 20, max: 55 }, rounds: { min: 2, max: 3 }, atLeast: false, missing: null })
        expect(estimateDuration(fight({ terrain: "enemies" })).rounds).toEqual({ min: 3, max: 4 })
        const [beginner, experienced] = (["beginner", "experienced"] as const).map((experience) => estimateDuration(fight({ experience })).range!.max)
        expect(beginner).toBeGreaterThan(55)
        expect(experienced).toBeLessThan(55)
    })
    it("mostra à parte o que o reforço ainda não chamado acrescenta, e o conta depois de chamado", () => {
        const units = [...fight().units, unit(5, { waveId: WAVE, xp: 200 })]
        const before = estimateDuration(fight({ units, waves: [{ id: WAVE, appliedAt: null }] }))
        expect(before.range).toEqual({ min: 20, max: 55 })
        expect(before.waves).toEqual([{ waveId: WAVE, range: { min: 5, max: 40 } }])
        const after = estimateDuration(fight({ units, waves: [{ id: WAVE, appliedAt: "2026-12-26" }] }))
        expect(after.range).toEqual({ min: 30, max: 90 })
        expect(after.waves).toEqual([])
    })
    it("o que falta aparece e nunca vira zero", () => {
        expect(estimateDuration(fight({ units: [unit(1), unit(2, { npcId: null, xp: null, cr: null, name: "Ogro" })] }))).toMatchObject({ atLeast: true, gaps: [{ names: ["Ogro"] }] })
        expect(estimateDuration(fight({ heroes: [] }))).toMatchObject({ range: null, missing: "party" })
        expect(estimateDuration(fight({ heroes: [hero(1, { level: null })] }))).toMatchObject({ range: null, missing: "level" })
        expect(estimateDuration(fight({ units: [] }))).toMatchObject({ range: null, missing: "enemies" })
    })
})

describe("o que ainda falta da luta", () => {
    const hurt = (n: number) => fight({ units: [1, 2, 3, 4].map((slot) => unit(slot, slot <= n ? { hp: { current: 0, max: 7 } } : {})) })
    it("encolhe com os PV dos inimigos e acaba quando ninguém está de pé", () => {
        const left = [0, 2].map((n) => remainingDuration(hurt(n), { measured: null }).range!)
        expect(left[1]!.max).toBeLessThan(left[0]!.max)
        expect(remainingDuration(hurt(4), { measured: null })).toMatchObject({ over: true, range: null })
    })
    it("só lê: nem os PV, nem quem está em jogo, nem o grupo mudam", () => {
        const input = hurt(2)
        const copy = structuredClone(input)
        estimateDuration(input)
        remainingDuration(input, { measured: 4 })
        expect(input).toEqual(copy)
    })
    it("da terceira rodada em diante vale o ritmo desta mesa, sem as pausas", () => {
        const clock = { startedAt: 0, roundAt: 30 * MIN }
        expect(measuredRound(clock, 2, null)).toBeNull()
        expect(measuredRound(clock, 3, null)).toBe(15)
        const track = [{ at: 0, sceneId: null, paused: false }, { at: 5 * MIN, sceneId: null, paused: true }, { at: 15 * MIN, sceneId: null, paused: false }]
        expect(measuredRound(clock, 3, { track })).toBe(10)
        expect(remainingDuration(fight(), { measured: 10 })).toMatchObject({ measured: true, range: { min: 20, max: 30 } })
    })
})

describe("cabe no tempo da partida?", () => {
    const at = (hours: number, minutes = 0) => new Date(2026, 11, 25, hours, minutes).getTime()
    const SCENES: PaceScene[] = [{ id: "c", title: "Cripta", minutes: 60, required: true }, { id: "z", title: "Ritual", minutes: 60, required: true }]
    const settings = (over: Partial<PaceSettings> = {}): PaceSettings => ({ on: true, end: { type: "clock", at: at(23) }, climax: "z", reserves: {}, epilogue: 15, ...over })
    const read = (now: number, over: Partial<PaceSettings> = {}) => readPacing({ pace: openingPace(at(19), settings(over)), marks: emptyPlay().scenes, scenes: SCENES, endedAt: null }, now)
    const duration = { range: { min: 20, max: 55 }, atLeast: false }

    it("guarda o tempo do clímax e do epílogo antes de dizer se cabe", () => {
        expect(fitOf(duration, read(at(20, 30)), settings(), "c")).toEqual({ kind: "fits", free: 75, target: "Ritual" })
        const tight = fitOf(duration, read(at(21)), settings(), "c")
        expect(tight).toMatchObject({ kind: "tight", free: 45 })
        expect(fitAlert(tight)).toBe("Pode passar da hora reservada para “Ritual”.")
        expect(fitAlert(fitOf(duration, read(at(21, 40)), settings(), "c"))).toBe("Deve passar da hora reservada para “Ritual”.")
    })
    it("a cena do próprio encontro não conta contra ele", () => {
        expect(fitOf(duration, read(at(21, 40)), settings(), "z")).toMatchObject({ kind: "fits", free: 65, target: null })
    })
    it("sem partida, sem ritmo, sem término ou sem estimativa, não avisa e diz por quê", () => {
        const cases = [fitOf(duration, null, null, "c"), fitOf(duration, read(at(21), { on: false }), settings({ on: false }), "c"), fitOf(duration, read(at(21), { end: null }), settings({ end: null }), "c"), fitOf({ ...duration, atLeast: true }, read(at(21)), settings(), "c")]
        expect(cases.map((fit) => fit.kind === "unknown" && fit.why)).toEqual(["play", "off", "end", "partial"])
        expect(cases.map(fitAlert)).toEqual([null, null, null, null])
        expect(unknownFit(cases[2]!)).toMatch(/Sem hora para terminar/)
    })
})

describe("saídas", () => {
    const table = { units: [unit(1), unit(5, { waveId: WAVE, npcId: null, name: "Ogro" })], waves: [{ id: WAVE, appliedAt: null }], extra: [{ waveId: WAVE, range: { min: 5, max: 20 } }] }
    it("mostram o que falta em cada uma", () => {
        expect(gapsOf(exit({ minutes: null, condition: "" }), table)).toEqual([{ kind: "time" }, { kind: "condition" }])
        expect(gapsOf(exit({ kind: "reinforcement", waveId: WAVE, minutes: null }), table)).toEqual([{ kind: "sheet", names: ["Ogro"] }])
        expect(gapsOf(exit({ kind: "reinforcement", minutes: 5 }), table)).toEqual([{ kind: "wave" }])
    })
    it("vêm primeiro as que cabem; as outras continuam à vista", () => {
        const rows = [exit({ title: "longa", minutes: 40 }), exit({ title: "sem tempo", minutes: null }), exit({ title: "curta" }), exit({ title: "reforço", kind: "reinforcement", waveId: WAVE, minutes: null })]
        const at = (free: number | null) => exitsOf(rows, table, { free, left: { min: 5, max: 15 } }).map((row) => [row.alternative.title, row.fits])
        // O reforço soma ao que falta da luta: 20 + 15 não cabe em 30.
        expect(at(30)).toEqual([["curta", true], ["sem tempo", null], ["longa", false], ["reforço", false]])
        expect(at(null).map(([title]) => title)).toEqual(rows.map((row) => row.title))
    })
    it("cada tipo só serve para a ação dele", () => {
        expect(usedBy(exit(), { type: "outcome" })).toMatchObject({ kind: "retreat", title: "Fogem pela fenda" })
        expect(usedBy(exit(), { type: "wave", waveId: WAVE })).toBeNull()
        expect(usedBy(exit({ kind: "reinforcement", waveId: WAVE }), { type: "outcome" })).toBeNull()
        expect(usedBy(exit({ kind: "reinforcement", waveId: WAVE }), { type: "wave", waveId: randomUUID() })).toBeNull()
    })
    it("a IA só troca as sugestões dela que ninguém mudou", () => {
        const mine = exit({ title: "Minha" }), edited = exit({ title: "Ajustada", origin: "ai", edited: true }), old = exit({ title: "Antiga", origin: "ai" })
        const fresh = (title: string): AlternativeInput => ({ id: randomUUID(), kind: "retreat", title, condition: "", how: "", consequences: "", minutes: null, waveId: null })
        const rows = withSuggestions([mine, old, edited], [fresh("minha"), fresh("Nova")])
        expect(rows.map((row) => [row.title, row.origin])).toEqual([["Minha", "master"], ["Ajustada", "ai"], ["Nova", "ai"]])
        expect(rows.slice(0, 2)).toEqual([mine, edited])
    })
})

describe("editar as saídas", () => {
    const context: EditContext = { names: new Map(), heroes: new Set(), mapKey: null }
    const { origin: _origin, edited: _edited, ...input } = exit()
    it("muda um campo por vez, marca a sugestão ajustada e guarda a saída de um reforço removido", () => {
        const base = { ...emptyPlan(), waves: [{ id: WAVE, name: "Guardas", trigger: "", round: null, entryId: null, appliedAt: null }] }
        const added = editPlan(base, { type: "alternative", alternative: { ...input, kind: "reinforcement", waveId: WAVE } }, context)
        const suggested = { ...added, alternatives: added.alternatives!.map((row) => ({ ...row, origin: "ai" as const })) }
        const changed = editPlan(suggested, { type: "alternative-edit", id: input.id, patch: { how: "Tocam o sino" } }, context)
        expect(changed.alternatives).toMatchObject([{ title: input.title, how: "Tocam o sino", waveId: WAVE, edited: true }])
        expect(editPlan(changed, { type: "wave-remove", id: WAVE }, context).alternatives).toMatchObject([{ waveId: null, how: "Tocam o sino" }])
        expect(editPlan(changed, { type: "alternative-edit", id: input.id, patch: { kind: "deal" as never } }, context).alternatives![0]!.waveId).toBeNull()
        expect(editPlan(changed, { type: "alternative-remove", id: input.id }, context).alternatives).toEqual([])
    })
    it("recusa um reforço que não existe e a saída que sumiu", () => {
        expect(() => editPlan(emptyPlan(), { type: "alternative", alternative: { ...input, kind: "reinforcement", waveId: WAVE } }, context)).toThrow(PlanError)
        expect(() => editPlan(emptyPlan(), { type: "alternative-edit", id: input.id, patch: { how: "" } }, context)).toThrow(PlanError)
    })
})

describe("o pedido à IA", () => {
    const content = { ...emptyBlock("encounter", "Emboscada"), escape: "Fogem pela fenda." } as PrepContentOf<"encounter">
    const wave = { id: WAVE, name: "Guardas", trigger: "O alarme toca", round: null, entryId: null, appliedAt: null }
    it("leva as táticas e a duração, e dos personagens só a quantidade e o nível", () => {
        const { units } = fight()
        const prompt = draftPrompt({ content, place: "Portão", units, waves: [wave], levels: [1, null], terrain: "neutral", rating: "low", duration: { range: { min: 20, max: 55 }, atLeast: false }, kept: [exit({ title: "Minha" })], previous: [] })
        expect(prompt).toMatch(/Fuga: Fogem pela fenda/)
        expect(prompt).toMatch(/Personagens: 2, de nível 1, desconhecido\./)
        expect(prompt).toMatch(/entre 20 e 55 minutos/)
        expect(prompt).toMatch(/R1 \| Guardas/)
        expect(prompt).toMatch(/Minha/)
        expect(prompt).not.toContain(WAVE)
        expect(prompt).not.toMatch(/Herói|Ana/)
    })
    it("aproveita as saídas boas, descarta as malformadas e não inventa reforço", () => {
        const good = { kind: "reinforcement", title: "Chamam ajuda", minutes: 12.4, wave: "R1" }
        const parsed = draftOutput.parse({ alternatives: [good, { kind: "magia", title: "x" }, { ...good, title: "Outra", wave: "R9", minutes: "dez" }] })
        const rows = suggestionsOf(parsed, [wave], () => randomUUID())
        expect(rows).toMatchObject([{ title: "Chamam ajuda", minutes: 12, waveId: WAVE }, { title: "Outra", minutes: null, waveId: null }])
        expect(draftOutput.safeParse({ alternatives: [{ kind: "magia" }] }).success).toBe(false)
    })
})
