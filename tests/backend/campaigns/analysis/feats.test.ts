import { describe, expect, it } from "vitest"
import { objectiveFeatsOf, type FeatInput, type HpFact, type RollFact } from "@/features/campaigns/analysis/feats"

const roll = (id: string, member: string, at: number, natural: number | null, total = natural ?? 0, dice = 1): RollFact => ({ id, member, at, natural, total, dice })
const hp = (id: string, member: string | null, at: number, before: number, after: number, source: HpFact["source"] = "damage", temp = 0): HpFact => ({
    id,
    member,
    at,
    source,
    before: { hp: before, temp },
    after: { hp: after, temp: 0 },
})
const run = (input: Partial<FeatInput>) => {
    const feats = objectiveFeatsOf({ players: ["ana", "bia"], intervals: [{ start: 0, end: 100 }, { start: 200, end: 300 }], rolls: [], hp: [], speech: {}, ...input })
    return Object.fromEntries(feats.map((f) => [f.key, f]))
}

describe("feitos objetivos", () => {
    it("conta 20 e 1 naturais só em rolagens de um d20 e guarda as rolagens de origem", () => {
        const feats = run({ rolls: [roll("r2", "ana", 20, 20, 25), roll("r1", "ana", 10, 20, 22), roll("r3", "bia", 30, 1, 4), roll("r4", "bia", 40, null, 20, 2)] })
        expect(feats.criticals).toMatchObject({ value: 2, members: ["ana"], sources: [{ id: "r1" }, { id: "r2" }] })
        expect(feats.fumbles).toMatchObject({ value: 1, members: ["bia"] })
        expect(feats.highest).toMatchObject({ value: 25, members: ["ana"], sources: [{ id: "r2" }] })
    })

    it("compartilha empates com as origens de cada um", () => {
        const feats = run({ rolls: [roll("a", "ana", 10, 20, 21), roll("b", "bia", 20, 20, 21)] })
        expect(feats.criticals).toMatchObject({ value: 1, members: ["ana", "bia"] })
        expect(feats.highest!.sources).toEqual([
            { member: "ana", id: "a", at: 10 },
            { member: "bia", id: "b", at: 20 },
        ])
    })

    it("exige o mínimo para concorrer", () => {
        const feats = run({ rolls: [roll("a", "ana", 10, 9, 14), roll("b", "ana", 11, 8, 8)], speech: { ana: 59999 } })
        expect(feats).toEqual({})
        expect(run({ rolls: [roll("a", "ana", 10, null, 12, 5)] }).dice).toMatchObject({ value: 5 })
        expect(run({ speech: { ana: 60000 } }).speech).toMatchObject({ value: 60000, sources: [] })
    })

    it("ignora o mestre, os NPCs e o que ocorreu na pausa ou fora da gravação", () => {
        const feats = run({
            rolls: [roll("gm", "mestre", 10, 20, 30), roll("pausa", "ana", 150, 20, 30), roll("depois", "ana", 301, 20, 30)],
            hp: [hp("npc", null, 10, 10, 0), hp("pausa", "ana", 150, 10, 0)],
            speech: { mestre: 900000 },
        })
        expect(feats).toEqual({})
    })

    it("soma dano sofrido com temporários e separa queda e retorno", () => {
        const feats = run({
            hp: [hp("d1", "ana", 10, 12, 5, "damage", 3), hp("d2", "ana", 20, 5, 0), hp("cura", "ana", 210, 0, 6, "heal"), hp("ajuste", "bia", 30, 20, 1, "set")],
        })
        expect(feats.damage).toMatchObject({ value: 15, members: ["ana"], sources: [{ id: "d1" }, { id: "d2" }] })
        expect(feats.falls).toMatchObject({ value: 1, sources: [{ id: "d2" }] })
        expect(feats.returns).toMatchObject({ value: 1, sources: [{ id: "cura" }] })
    })
})
