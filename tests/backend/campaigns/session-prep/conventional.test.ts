import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { sha256 } from "@/features/campaigns/server/materials/job"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { ai, calls, resetPreps } from "./mocks"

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
    resetPreps()
    holdPrepWorker(true)
    await Promise.all([sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), structureStages().deleteMany({}), CampaignPlans.deleteMany({})])
})

const api = caller("session-prep", sessionPrepRoute as unknown as Handler)
const [ONE, TWO] = [P("Noite 1"), P("Noite 2")]
/** Os ids dos itens são sorteados a cada rodada; o resto do texto, não. */
const steady = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\b[0-9a-f]{24}\b/g, "ID")
const requests = () => ai.generate.mock.calls.map(([call], i) => `${i} ${calls()[i]} ${sha256(steady(call.instructions), "\0", steady(call.prompt)).slice(0, 16)}`)

/** Os pedidos como eram antes da DND-169: mudar uma letra faria o mestre pagar de novo. */
describe("pedidos do roteiro de uma campanha convencional", () => {
    it.each([120, null])("continuam iguais, letra por letra (%s min)", async (minutes) => {
        await addEntry({ title: "Mira", body: "Guia da região." })
        await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), ...["Noite 1", "Noite 2"].map((name) => add(name, "session", "A cripta", { summary: `Resumo da ${name}.` }))), revision: 1, editedAt: new Date(), updatedBy: U.gm })
        await read(api("start", "POST", { sessions: [ONE, TWO].map((id) => ({ id, revision: 0, scopes: null })), minutes, pace: "normal", freedom: "balanced", guidance: "", houseRules: "" }), 202)
        for (let i = 0; i < 12 && (await sessionPreps().countDocuments({ state: "running" })); i++) {
            await sessionPreps().updateMany({}, { $set: { next: 0 } })
            await sweepPreps({ schedule: false })
        }
        expect(((await read(api(TWO))) as SessionPrepDto).run?.state).toBe("ready")
        expect(requests()).toMatchSnapshot()
    })
})
