import { Types } from "mongoose"
import { describe, expect, it } from "vitest"
import { idsOf, leftovers, swapIds } from "@/features/campaigns/adventures/refs"

const NPC = "65a000000000000000000001"
const PLACE = "65a000000000000000000002"
const SPELL = "65a0000000000000000000ff"
const CAST = "11111111-1111-4111-8111-111111111111"
const ids = new Map([
    [NPC, "75a000000000000000000001"],
    [PLACE, "75a000000000000000000002"],
    [CAST, "22222222-2222-4222-8222-222222222222"],
])
const hex = (id: string) => new Types.ObjectId(id)

describe("Troca de ids da cópia", () => {
    it("troca campos, links no texto, chaves compostas, chaves de objeto e ObjectIds, e preserva o catálogo", () => {
        const when = new Date(0)
        const doc = {
            _id: new Types.ObjectId(NPC),
            body: `Fale com [Mira](#diario:${NPC.toUpperCase()}) sobre [Luz](#magia:${SPELL}).`,
            units: [{ key: `${CAST}:2`, npcId: NPC }],
            joins: { [CAST]: PLACE },
            catalog: { kind: "spell", id: SPELL },
            when,
            none: null,
        }
        const next = swapIds(doc, ids, hex)
        expect(String(next._id)).toBe(ids.get(NPC))
        expect(next.body).toBe(`Fale com [Mira](#diario:${ids.get(NPC)}) sobre [Luz](#magia:${SPELL}).`)
        expect(next.units).toEqual([{ key: `${ids.get(CAST)}:2`, npcId: ids.get(NPC) }])
        expect(next.joins).toEqual({ [ids.get(CAST)!]: ids.get(PLACE) })
        expect(next.catalog.id).toBe(SPELL)
        expect(next.when).toBe(when)
        expect(next.none).toBeNull()
        expect(leftovers(next, new Set(ids.keys()))).toEqual([])
    })

    it("não confunde um pedaço de hash com um id", () => {
        const hash = `${NPC}${"a".repeat(40)}`
        expect(swapIds({ hash }, ids, hex)).toEqual({ hash })
        expect([...idsOf({ hash })]).toEqual([])
    })

    it("aponta a referência da origem que não foi trocada", () => {
        const lost = "65a000000000000000000009"
        expect(leftovers({ relations: [{ entryId: lost }], body: `#diario:${lost}` }, new Set([lost]))).toEqual([lost])
    })
})
