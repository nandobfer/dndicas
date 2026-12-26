import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { exitsOf, gapsOf, usedBy, withSuggestions } from "@/features/campaigns/encounters/alternatives"
import { estimateDuration, measuredRound, remainingDuration, type DurationInput } from "@/features/campaigns/encounters/duration"
import { fitOf } from "@/features/campaigns/encounters/fit"
import { editPlan, emptyPlan, joinLines, PlanError, type EditContext } from "@/features/campaigns/encounters/lineup"
import { draftOutput, draftPrompt, suggestionsOf } from "@/features/campaigns/server/encounters/prompts"
import type { AlternativeInput } from "@/features/campaigns/encounters/schema"
import type { Alternative, EnteredLine, Hero, Unit } from "@/features/campaigns/encounters/types"
import { rescued, withUnsaved, type ExitDraft } from "@/features/campaigns/encounters/unsaved"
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
    const inside = (input: DurationInput) => [...input.units.map((row) => `npc:${row.npcId}`), ...input.heroes.map((row) => `character:${row.characterId}`)]
    const remaining = (input: DurationInput, measured: number | null = null, fighters = inside(input), lines: EnteredLine[] = []) => remainingDuration(input, { measured, fighters, lines })
    const hurt = (n: number) => fight({ units: [1, 2, 3, 4].map((slot) => unit(slot, slot <= n ? { hp: { current: 0, max: 7 } } : {})) })
    it("encolhe com os PV dos inimigos e acaba quando ninguém está de pé", () => {
        const left = [0, 2].map((n) => remaining(hurt(n)).range!)
        expect(left[1]!.max).toBeLessThan(left[0]!.max)
        expect(remaining(hurt(4))).toMatchObject({ over: true, range: null })
    })
    it("quem está na cena e fora da iniciativa não conta, nem como inimigo nem como turno", () => {
        const ogre = unit(5, { name: "Ogro", kin: "monster:ogre", cr: "2", xp: 450, hp: { current: 59, max: 59 } })
        const input = { ...hurt(4), units: [...hurt(4).units, ogre] }
        const order = inside(hurt(4))
        // Os goblins caíram e o ogro, inteiro, nunca entrou na ordem.
        expect(remaining(input, null, order)).toMatchObject({ over: true, range: null })
        expect(remaining(input, null, order.slice(4))).toMatchObject({ over: true, range: null })
        // Colocado na iniciativa depois, ele passa a contar.
        expect(remaining(input).over).toBe(false)
        expect(remaining(input).range).not.toBeNull()
        const standing = { ...fight(), units: [...fight().units, ogre] }
        expect(remaining(standing, null, inside(fight()))).toEqual(remaining(fight()))
        // Com menos personagens na ordem, cada rodada é mais curta.
        expect(remaining(fight(), null, inside(fight()).slice(0, 6)).atLeast).toBe(false)
        expect(remaining(fight({ heroes: [hero(1), hero(2)] }))).toEqual(remaining(fight(), null, inside(fight()).slice(0, 6)))
    })
    it("a ficha repetida vale pela linha que entrou, e não pela do reforço por chamar, mesmo que ela venha antes no roteiro", () => {
        const npcId = "c".repeat(24)
        const later = unit(1, { npcId, waveId: WAVE, side: "ally" }), now = unit(2, { npcId })
        const waves = (appliedAt: string | null) => [{ id: WAVE, appliedAt }]
        const alone = remaining(fight({ units: [now] }))
        expect(alone).toMatchObject({ over: false, missing: null })
        expect(alone.range).not.toBeNull()
        for (const units of [[later, now], [now, later]]) {
            expect(remaining(fight({ units, waves: waves(null) }))).toEqual(alone)
            // Chamar o reforço não troca o lado de quem já lutava, nem tirá-lo do plano no meio da luta.
            expect(remaining(fight({ units, waves: waves("2026-12-26") }))).toEqual(alone)
            expect(remaining(fight({ units: units.map((row) => (row === now ? { ...row, out: true } : row)), waves: waves(null) }))).toEqual(alone)
        }
        // O contrário também: quem entrou como aliado não vira inimigo pela linha do reforço.
        const swapped = [{ ...later, side: "enemy" as const }, { ...now, side: "ally" as const }]
        expect(remaining(fight({ units: swapped, waves: waves(null) }))).toMatchObject({ over: true, range: null })
        // Só com a linha do reforço, vale ela.
        expect(remaining(fight({ units: [{ ...later, side: "enemy" }], waves: waves("2026-12-26") }))).toEqual(alone)
    })
    it("mudar o plano no meio da luta não troca a linha por que a ficha entrou", () => {
        const npcId = "c".repeat(24)
        const now = unit(1, { npcId }), later = unit(2, { npcId, waveId: WAVE, side: "ally" }), out = { ...now, out: true }
        const waves = [{ id: WAVE, appliedAt: "2026-12-26" }]
        const alone = remaining(fight({ units: [now] }))
        const lines = joinLines([], [now], [now])
        for (const units of [[out, later], [later, out], [{ ...out, listed: false }, later]]) expect(remaining(fight({ units, waves }), null, undefined, lines)).toEqual(alone)
        // A linha saiu do roteiro: a ficha segue pela outra, no lado em que entrou.
        expect(remaining(fight({ units: [later], waves }), null, undefined, lines)).toEqual(alone)
        // Quem entrou como aliado também não vira inimigo.
        const friend = joinLines([], [{ ...now, side: "ally" }], [{ ...now, side: "ally" }])
        expect(remaining(fight({ units: [{ ...out, side: "ally" }, { ...later, side: "enemy" }], waves }), null, undefined, friend)).toMatchObject({ over: true, range: null })
    })
    it("a linha guardada é a que levou a ficha à iniciativa, e outra chamada não a troca", () => {
        const npcId = "c".repeat(24)
        const now = unit(1, { npcId }), later = unit(2, { npcId, waveId: WAVE, side: "ally" })
        const first = joinLines([], [now], [now])
        expect(first).toEqual([{ npcId, key: now.key, side: "enemy" }])
        expect(joinLines(first, [later], [])).toEqual(first)
        // Já estava na luta de outro encontro quando este começou.
        expect(joinLines([], [now], [])).toEqual(first)
        // Saiu da ordem e voltou a ela pelo reforço.
        expect(joinLines(first, [later], [later])).toEqual([{ npcId, key: later.key, side: "ally" }])
    })
    it("só lê: nem os PV, nem quem está em jogo, nem o grupo mudam", () => {
        const input = hurt(2)
        const copy = structuredClone(input)
        estimateDuration(input)
        remaining(input, 4)
        expect(input).toEqual(copy)
    })
    it("da terceira rodada em diante vale o ritmo desta mesa, sem as pausas", () => {
        const clock = { startedAt: 0, roundAt: 30 * MIN }
        expect(measuredRound(clock, 2, null)).toBeNull()
        expect(measuredRound(clock, 3, null)).toBe(15)
        const track = [{ at: 0, sceneId: null, paused: false }, { at: 5 * MIN, sceneId: null, paused: true }, { at: 15 * MIN, sceneId: null, paused: false }]
        expect(measuredRound(clock, 3, { track })).toBe(10)
        expect(remaining(fight(), 10)).toMatchObject({ measured: true, range: { min: 20, max: 30 } })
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

describe("texto ainda não gravado", () => {
    const [a, b, c] = [exit({ title: "A" }), exit({ title: "B", origin: "ai" }), exit({ title: "C" })]
    const typed = (text: ExitDraft["text"]) => new Map([[b.id, { row: b, order: [a.id, b.id, c.id], text }]])
    it("a saída que sumiu continua no lugar dela; as outras não mudam", () => {
        const fresh = exit({ title: "Nova", origin: "ai" })
        expect(withUnsaved([a, b, c], typed({ how: "x" })).map(({ row, gone }) => [row.title, gone])).toEqual([["A", false], ["B", false], ["C", false]])
        expect(withUnsaved([a, c, fresh], typed({ how: "x" })).map(({ row, gone }) => [row.title, gone])).toEqual([["A", false], ["B", true], ["C", false], ["Nova", false]])
        expect(withUnsaved([fresh], typed({ how: "x" })).map(({ row }) => row.title)).toContain("B")
    })
    it("volta como uma saída nova, com o que foi digitado e sem um reforço que já não existe", () => {
        const id = randomUUID()
        const draft: ExitDraft = { row: { ...b, kind: "reinforcement", waveId: WAVE }, order: [b.id], text: { how: " Tocam o sino ", minutes: "15 min" } }
        expect(rescued(draft, id, [])).toEqual({ id, kind: "reinforcement", title: "B", condition: b.condition, how: "Tocam o sino", consequences: "", minutes: 15, waveId: null })
        expect(rescued(draft, id, [{ id: WAVE }]).waveId).toBe(WAVE)
    })
})

describe("editar as saídas", () => {
    const context: EditContext = { names: new Map(), heroes: new Set(), mapKey: null }
    const { origin: _origin, edited: _edited, ...input } = exit()
    it("muda um campo por vez, marca a sugestão ajustada e guarda a saída de um reforço removido", () => {
        const base = { ...emptyPlan(null), waves: [{ id: WAVE, name: "Guardas", trigger: "", round: null, entryId: null, appliedAt: null }] }
        const added = editPlan(base, { type: "alternative", alternative: { ...input, kind: "reinforcement", waveId: WAVE } }, context)
        const suggested = { ...added, alternatives: added.alternatives!.map((row) => ({ ...row, origin: "ai" as const })) }
        const changed = editPlan(suggested, { type: "alternative-edit", id: input.id, patch: { how: "Tocam o sino" } }, context)
        expect(changed.alternatives).toMatchObject([{ title: input.title, how: "Tocam o sino", waveId: WAVE, edited: true }])
        expect(editPlan(changed, { type: "wave-remove", id: WAVE }, context).alternatives).toMatchObject([{ waveId: null, how: "Tocam o sino" }])
        expect(editPlan(changed, { type: "alternative-edit", id: input.id, patch: { kind: "deal" as never } }, context).alternatives![0]!.waveId).toBeNull()
        expect(editPlan(changed, { type: "alternative-remove", id: input.id }, context).alternatives).toEqual([])
    })
    it("recusa um reforço que não existe e a saída que sumiu", () => {
        expect(() => editPlan(emptyPlan(null), { type: "alternative", alternative: { ...input, kind: "reinforcement", waveId: WAVE } }, context)).toThrow(PlanError)
        expect(() => editPlan(emptyPlan(null), { type: "alternative-edit", id: input.id, patch: { how: "" } }, context)).toThrow(PlanError)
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
