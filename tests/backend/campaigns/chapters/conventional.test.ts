import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ChapterDto } from "@/features/campaigns/chapters/dto"
import { chapterParts, chapterPreps } from "@/features/campaigns/models/chapters"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { structureStages } from "@/features/campaigns/models/structure"
import { chaptersRoute } from "@/features/campaigns/server/chapters/route"
import { holdChapterWorker } from "@/features/campaigns/server/chapters/wake"
import { sweepChapters } from "@/features/campaigns/server/chapters/worker"
import { sha256 } from "@/features/campaigns/server/materials/job"
import { add, P, plan } from "../plan/build"
import { addMaterial } from "../structure/mocks"
import { addEntry, caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { ai, calls, resetChapters } from "./mocks"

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
    resetChapters()
    holdChapterWorker(true)
    await Promise.all([chapterPreps().deleteMany({}), chapterParts().deleteMany({}), structureStages().deleteMany({}), CampaignPlans.deleteMany({})])
})

const api = caller("chapters", chaptersRoute as unknown as Handler)
const CRYPT = P("A cripta")
const load = () => read(api(CRYPT)) as Promise<ChapterDto>
const work = async () => {
    await chapterPreps().updateMany({}, { $set: { next: 0 } })
    await sweepChapters({ schedule: false })
}
/** Os ids dos itens são sorteados a cada rodada; o resto do texto, não. */
const steady = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\b[0-9a-f]{24}\b/g, "ID")
const requests = () => ai.generate.mock.calls.map(([call], i) => `${i} ${calls()[i]} ${sha256(steady(call.instructions), "\0", steady(call.prompt)).slice(0, 16)}`)

/** Os pedidos como eram antes da DND-169: mudar uma letra faria o mestre pagar de novo. */
describe("pedidos do capítulo de uma campanha convencional", () => {
    it.each([["balanced", 120], ["faithful", 120], ["balanced", null]] as const)("continuam iguais, letra por letra (%s, %s min)", async (freedom, minutes) => {
        await addEntry({ title: "Mira", body: "Guia da região." })
        const book = await addMaterial(world.id, "Livro da cripta", "A cripta tem uma porta selada.")
        const chapters = [add("Chegada", "chapter", null, { summary: "A estrada até a vila." }), add("A cripta", "chapter", null, { summary: "O túmulo do duque.", levels: { from: 3, to: 5 } }), add("A guerra", "chapter")]
        await CampaignPlans.create({ campaignId: world.id, ...plan(...chapters), revision: 1, editedAt: new Date(), updatedBy: U.gm })
        await read(api("start", "POST", { chapters: [{ id: CRYPT, revision: 0, scopes: [{ materialId: book, from: 1, to: 1 }] }], minutes, pace: "calm", freedom, guidance: "Mais mistério." }), 202)
        await work()
        const dto = await load()
        expect(dto.run.state).toBe("ready")
        for (const title of ["O guardião", "O pacto"]) {
            const { run, parts } = await load()
            const row = parts.find((part) => part.content.title === title)
            if (!row) continue
            ai.answers.redo = () => ({ title, text: [{ text: "Outra versão.", cites: [], invented: true }], ways: [], involved: [], requires: [], conditions: [], choices: [], consequences: [] })
            await read(api(`${CRYPT}/parts/${row.id}/redo`, "POST", { guidance: "Mais curto." }, { rev: run.revision }), 200)
            await work()
            expect((await load()).run.state).toBe("ready")
        }
        expect(requests()).toMatchSnapshot()
    })
})
