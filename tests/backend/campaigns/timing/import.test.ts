import { beforeEach, expect, it, vi } from "vitest"
import type { HistoryDto } from "@/features/campaigns/history/dto"
import { effective } from "@/features/campaigns/history/types"
import { histories, historyItems } from "@/features/campaigns/models/history"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { sessionBlocks } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { holdDivergenceWorker } from "@/features/campaigns/server/divergence/wake"
import { historyRoute } from "@/features/campaigns/server/history/route"
import { holdHistoryWorker } from "@/features/campaigns/server/history/wake"
import { sweepHistories } from "@/features/campaigns/server/history/worker"
import { compare, suggestionsIn } from "@/features/campaigns/timing/compare"
import type { TimingDto } from "@/features/campaigns/timing/types"
import { summaryText, warningsOf } from "@/features/campaigns/timing/view"
import { api as adventures } from "../adventures/fixture"
import { DIARY, resetHistory } from "../history/mocks"
import { add, P, plan } from "../plan/build"
import { addMaterial } from "../structure/mocks"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("../history/mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../history/mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values((await import("../world/mocks")).U) }))

setupWorld()
beforeEach(async () => {
    resetHistory()
    holdHistoryWorker(true)
    holdDivergenceWorker(true)
    await Promise.all([histories().deleteMany({}), historyItems().deleteMany({}), plays().deleteMany({}), structureStages().deleteMany({}), sessionBlocks().deleteMany({}), CampaignPlans.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
})
const history = caller("history", historyRoute as unknown as Handler)

it("a sessão aprovada no histórico e ligada ao plano aparece sem medição, sem dizer que cenas foram jogadas", async () => {
    const diary = await addMaterial(world.id, "Diário antigo", DIARY, { category: "history" })
    await read(history("start", "POST", { materials: [diary], journal: false, plays: [], analyses: [], notes: [] }, { rev: 0 }))
    await histories().updateMany({}, { $set: { next: 0 } })
    await sweepHistories({ schedule: false })
    const load = () => read(history("")) as Promise<HistoryDto>
    const night = (dto: HistoryDto) => dto.items.find((row) => row.kind === "session" && effective(row).title === "Chegada a Ravena")!
    const { id, revision } = night(await load())
    await read(history("commands", "POST", { type: "edit", item: { id, revision }, changes: { node: P("Descida") } }))
    const dto = await load()
    await read(history("approve", "POST", { items: [{ id, revision: night(dto).revision }], seen: { entries: {}, plan: dto.plan.revision, state: dto.state.revision } }))
    expect(await plays().find({}).toArray()).toMatchObject([{ origin: "import", sessionId: P("Descida"), scenes: {}, versions: [{ version: null }] }])

    const timing = (await read(adventures(`timing/${world.id}`))) as TimingDto
    expect(timing.runs).toMatchObject([{ nights: 1, unmeasured: 1, idle: 0, from: { when: { precision: "day" } } }])
    expect(timing.sessions[0]!.nights).toMatchObject([{ run: timing.runs[0]!.key, measured: false, finished: null, planned: null, scenes: 0, played: 0 }])
    expect(timing.sessions[0]!.scenes[0]).toMatchObject({ title: "Portão", samples: [], played: false })
    expect(suggestionsIn(timing.sessions)).toEqual([])
    expect(warningsOf(timing, compare(timing)).join(" ")).toContain("1 sessão foi jogada sem medir o tempo.")
    expect(summaryText(await read(adventures(`timing/${world.id}/summary`)))).toBe("1 execução sem duração medida")
})
