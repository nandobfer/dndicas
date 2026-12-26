import { beforeEach, describe, expect, it, vi } from "vitest"
import { structureItems, structures } from "@/features/campaigns/models/structure"
import { sha256 } from "@/features/campaigns/server/materials/job"
import { structureRoute } from "@/features/campaigns/server/structure/route"
import { holdStructureWorker } from "@/features/campaigns/server/structure/wake"
import { sweepStructures } from "@/features/campaigns/server/structure/worker"
import type { StructureDto } from "@/features/campaigns/structure/dto"
import { U } from "../world/mocks"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { addMaterial, ai, BOOK, calls, NOTE, resetStructurer, stageOf } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
beforeEach(async () => {
    resetStructurer()
    holdStructureWorker(true)
    await Promise.all([structures().deleteMany({}), structureItems().deleteMany({})])
})

const api = caller("structure", structureRoute as unknown as Handler)
const load = () => read(api("")) as Promise<StructureDto>
const work = async () => {
    await structures().updateMany({}, { $set: { next: 0 } })
    await sweepStructures({ schedule: false })
}
/** Os ids dos itens são sorteados a cada rodada; o resto do texto, não. */
const steady = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\b[0-9a-f]{24}\b/g, "ID")
const requests = () => Object.fromEntries(ai.generate.mock.calls.map(([call], i) => [`${i} ${stageOf(call.instructions)}`, sha256(steady(call.instructions), "\0", steady(call.prompt)).slice(0, 16)]))

/** Os pedidos como eram antes da DND-169: as respostas são guardadas pelo hash deles, e mudar uma letra faria o mestre pagar de novo. */
describe("pedidos da campanha convencional", () => {
    it.each(["faithful", "balanced"] as const)("continuam iguais, letra por letra (%s)", async (freedom) => {
        const [book, note] = [await addMaterial(world.id, "Livro de Ravena", BOOK), await addMaterial(world.id, "Minhas notas", NOTE, { category: "notes" })]
        const start = { materials: [book, note], idea: "Quero que tudo comece numa feira.", houseRules: "Sem mortes de crianças.", freedom, levels: { from: 1, to: 5 }, chapters: 2 }
        await read(api("start", "POST", start, { rev: 0 }), 200)
        await work()
        const dto = await load()
        expect(dto.run?.state).toBe("ready")
        for (const title of ["A ponte", "A paz", "Chegada"]) {
            const { run, items } = await load()
            const row = items.find((item) => item.content.title === title)
            if (!row) continue
            ai.answers.redo = () => ({ title, text: [], involved: [], requires: [], conditions: [], choices: [], consequences: [], arcs: [], from: null, to: null })
            await read(api(`items/${row.id}/redo`, "POST", { guidance: "Mais curto." }, { rev: run!.revision }), 202)
            await work()
        }
        expect(calls()).toContain("redo")
        expect(requests()).toMatchSnapshot()
    })
})
