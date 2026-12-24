import { describe, expect, it } from "vitest"
import type { PlanContent } from "@/features/campaigns/plan/types"
import type { CleanContext } from "@/features/campaigns/server/adventures/clean/common"
import { cleanPlan } from "@/features/campaigns/server/adventures/clean/plan"

const going = new Set(["dono"])
const ctx: CleanContext = { ownerId: "mestre", masterId: "participante", instance: "teste", now: 0, has: (id) => !!id && going.has(id), foreign: () => false }

describe("arcos na preparação copiada", () => {
    it("guarda a intenção e tira o que ficou de fora e o que o primeiro grupo alcançou", () => {
        const content: PlanContent = {
            nodes: [],
            paths: [],
            currentNodeId: null,
            story: null,
            arcs: [
                { id: "a", title: "A coroa", color: "#000000", summary: "", ownerEntryId: "dono", motivation: "Voltar ao trono", involved: ["dono", "fora"], steps: [{ id: "s", title: "Coroação", conditions: "", nodeId: "fora", entryId: "dono" }] },
                { id: "b", title: "Antigo", color: "#000000", summary: "" },
            ],
        }
        const [crown, old] = cleanPlan(content, ctx).arcs
        expect(crown).toMatchObject({ ownerEntryId: "dono", motivation: "Voltar ao trono", involved: ["dono"], steps: [{ nodeId: null, entryId: null }] })
        expect(old).toEqual(content.arcs[1])
    })
})
