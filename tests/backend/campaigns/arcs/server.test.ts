import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { CALENDAR_PRESETS } from "@/features/campaigns/arcs/calendar"
import type { ArcsDto } from "@/features/campaigns/arcs/dto"
import { CampaignModel } from "@/features/campaigns/models"
import { arcReadings, arcRuns, clocks, storyDates, storyMoves, storyTimes, timeSpans } from "@/features/campaigns/models/arcs"
import { divergenceRuns } from "@/features/campaigns/models/divergences"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { structureStages } from "@/features/campaigns/models/structure"
import type { PlanArc } from "@/features/campaigns/plan/schema"
import { holdAnalysisWorker } from "@/features/campaigns/server/analysis/worker"
import { arcsContext } from "@/features/campaigns/server/arcs/context"
import { recoverArcs } from "@/features/campaigns/server/arcs/recovery"
import { arcsRoute } from "@/features/campaigns/server/arcs/route"
import { holdArcWorker } from "@/features/campaigns/server/arcs/wake"
import { sweepArcs } from "@/features/campaigns/server/arcs/worker"
import { holdDivergenceWorker } from "@/features/campaigns/server/divergence/wake"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { withAuditOrigin } from "@/lib/db/audit-origin"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { resetChapters } from "../chapters/mocks"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, editEntry, happen, journal, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"
import { ai, calls, promptsOf } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
const DAY = 24
const api = caller("arcs", arcsRoute as unknown as Handler)
const playApi = caller("plays", playsRoute as unknown as Handler)
const ARC = P("arco")
const CULT: PlanArc = { id: ARC, title: "O culto da lua", color: "#aa3355", summary: "", kind: "faction", motivation: "Despertar a deusa.", stakes: "A lua cai.", steps: [{ id: P("marco"), title: "O portal abre", conditions: "Sangue real", nodeId: null, entryId: null }] }

beforeEach(async () => {
    resetChapters()
    ai.answers = {}
    ai.before = null
    holdAnalysisWorker(true)
    holdDivergenceWorker(true)
    holdArcWorker(true)
    await Promise.all([storyTimes(), timeSpans(), storyDates(), clocks(), storyMoves(), arcRuns(), arcReadings(), divergenceRuns(), plays(), structureStages()].map((rows) => rows.deleteMany({} as never)))
    await Promise.all([AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({}), JournalEntries.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta")), arcs: [CULT], revision: 1, editedAt: new Date(), updatedBy: U.gm })
})

type Reply = ArcsDto & { code: string }
const load = () => read(api("")) as Promise<ArcsDto>
const post = (path: string, data: unknown, status = 200, over: object = {}) => read(api(path, "POST", data, over), status) as Promise<Reply>
const put = (path: string, data: unknown, rev: number | null = null, status = 200, over: object = {}) => read(api(path, "PUT", data, { rev, ...over }), status) as Promise<Reply>
const spanOf = (hours: number | null, over: object = {}) => ({ kind: "travel", title: "Viagem", hours, certainty: "exact", note: "", playId: null, entryId: null, routeId: null, ...over })
const every2 = () => ({ id: randomUUID(), kind: "time", every: 2 * DAY, step: 1 })
const clockOf = (triggers: object[], over: object = {}) => ({ arcId: ARC, title: "Ritual", note: "", segments: 4, effect: "O portal abre.", deadline: null, triggers, ...over })
const seen = ({ key, version }: ArcsDto["proposals"][number]) => ({ key, version })
const accept = (dto: ArcsDto, over: object = {}, status = 200) => post("review", { action: "accept", proposals: dto.proposals.map(seen) }, status, over)
const values = (dto: ArcsDto) => dto.clocks.map((clock) => clock.value)

async function ritual(hours = 4 * DAY) {
    const clock = randomUUID()
    const span = randomUUID()
    await put(`clocks/${clock}`, clockOf([every2()]))
    return { clock, span, dto: await put(`spans/${span}`, spanOf(hours)) }
}
async function play(summary = "", elapsed?: number | null) {
    const { play: made } = (await read(playApi("", "POST", { sessionId: P("Noite 1") }), 201)) as { play: { id: string } }
    await read(playApi(`${made.id}/end`, "POST", { closing: { summary, notes: [], without: [], shared: [], finished: null, ...(elapsed === undefined ? {} : { elapsed, elapsedVersion: null }) } }))
    return made.id
}
const analyze = async () => post("analyze", {}, 202, { rev: (await load()).run.revision })
const sweep = async () => {
    await arcRuns().updateMany({}, { $set: { next: 0 } })
    await sweepArcs({ schedule: false })
    return load()
}

describe("acesso", () => {
    it("é só do mestre, mesmo para quem tem `*`, e campanha arquivada só consulta", async () => {
        const id = randomUUID()
        const attempts: [string, string, unknown?][] = [["", "GET"], ["calendar", "PUT", {}], [`clocks/${id}`, "PUT", {}], [`spans/${id}`, "DELETE"], ["review", "POST", {}], ["analyze", "POST", {}], ["outcome", "POST", {}]]
        for (const [path, method, data] of attempts) {
            await read(api(path, method, data, { as: U.A }), 403)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, data, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(api(path, method, data), 404)
            state.realUserId = undefined
        }
        await read(api("constructor/x", "PUT", {}), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await load()).toMatchObject({ canEdit: false, proposals: [] })
        await read(api(`spans/${id}`, "PUT", spanOf(8), { rev: null }), 409)
    })

    it("aviso, auditoria e erro não levam nenhum texto", async () => {
        const { dto } = await ritual()
        await accept(dto)
        const events = publish.mock.calls.filter(([, name]) => name === "campaigns.arcs.changed")
        expect(events.length).toBeGreaterThan(0)
        for (const [channels, , payload] of events) expect([channels, payload]).toEqual([[expect.stringContaining(U.gm)], { campaignId: world.id }])
        const rows = await AuditLog.find({ collectionName: "ArcosCampanha" }).lean()
        expect(rows).toHaveLength(3)
        expect(JSON.stringify([rows, audit.mock.calls])).not.toMatch(/Ritual|portal|Viagem/)
        expect(JSON.stringify(publish.mock.calls)).not.toMatch(/Ritual|portal|Viagem/)
    })
})

describe("o ritual, à mão", () => {
    it("propõe, aceita, não repete, corrige, soma e desfaz", async () => {
        const { span, dto } = await ritual()
        expect(dto.now).toBe(4 * DAY)
        expect(dto.proposals.map((row) => [row.from, row.to])).toEqual([[0, 1], [0, 1]])
        const operation = op()
        const done = await accept(dto, { operation })
        expect([values(done), done.proposals]).toEqual([[2], []])
        // O mesmo pedido e o mesmo clique em outra janela não avançam em dobro.
        expect(values(await accept(dto, { operation }))).toEqual([2])
        expect((await post("review", { action: "accept", proposals: [seen(dto.proposals[0]!)] }, 409)).code).toBe("PROPOSAL_GONE")

        const short = await put(`spans/${span}`, spanOf(3 * DAY), 1)
        expect(short.proposals).toMatchObject([{ kind: "revert", from: 2, to: 1 }])
        const back = await accept(short)
        expect([values(back), back.proposals]).toEqual([[1], []])
        const more = await put(`spans/${randomUUID()}`, spanOf(DAY))
        expect(more.proposals.map((row) => [row.from, row.to])).toEqual([[1, 2]])
        const again = await accept(more)
        expect(values(again)).toEqual([2])
        const undone = await post("review", { action: "undo", moveId: again.moves[0]!.id })
        expect([values(undone), undone.proposals.length]).toEqual([[1], 1])
        expect(undone.moves.find((move) => move.id === again.moves[0]!.id)!.active).toBe(false)
    })

    it("duas janelas aceitam juntas: só uma vale", async () => {
        const { dto } = await ritual()
        const proposals = dto.proposals.map(seen)
        const results = await Promise.all([api("review", "POST", { action: "accept", proposals }), api("review", "POST", { action: "accept", proposals })])
        expect(results.map((row) => row.status).sort()).toEqual([200, 409])
        expect(values(await load())).toEqual([2])
        expect(await storyMoves().countDocuments({ active: true })).toBe(2)
    })

    it("aceitar só a segunda proposta dá o que ela mostrava", async () => {
        await put(`clocks/${randomUUID()}`, clockOf([every2()], { segments: 2 }))
        const dto = await put(`spans/${randomUUID()}`, spanOf(4 * DAY))
        const second = dto.proposals[1]!
        expect(second).toMatchObject({ unit: 2, from: 0, to: 1, completes: false, effects: [] })
        const done = await post("review", { action: "accept", proposals: [seen(second)] })
        expect(done.clocks[0]).toMatchObject({ value: 1, completedAt: null })
        expect(done.proposals).toMatchObject([{ unit: 1, from: 1, to: 2, completes: true, effects: ["Completa o relógio: O portal abre."] }])
    })

    it("uma proposta que mudou desde que o mestre a viu é recusada, em qualquer decisão", async () => {
        const { clock, dto } = await ritual(2 * DAY)
        const old = seen(dto.proposals[0]!)
        const [trigger] = dto.clocks[0]!.triggers
        const now = await put(`clocks/${clock}`, clockOf([{ ...every2(), id: trigger!.id, step: 2 }]), 1)
        expect(now.proposals).toMatchObject([{ key: old.key, delta: 2 }])
        for (const decision of [{ action: "accept", proposals: [old] }, { action: "edit", ...old }, { action: "dismiss", ...old }, { action: "postpone", ...old, hours: DAY }]) expect((await post("review", decision, 409)).code).toBe("PROPOSAL_GONE")
        expect(await storyMoves().countDocuments({})).toBe(0)
        // A mesma conta com outra repercussão também é outra proposta.
        const effect = await put(`clocks/${clock}`, clockOf([{ ...every2(), id: trigger!.id, step: 2 }], { effect: "A lua cai." }), 2)
        await accept(now, {}, 409)
        expect(values(await accept(effect))).toEqual([2])
    })

    it("outro calendário muda a data que vai para o diário: a proposta antiga é recusada", async () => {
        const calendar = CALENDAR_PRESETS[0]!.calendar
        await put("calendar", calendar, 0)
        const { dto } = await ritual(2 * DAY)
        const decide = (row: (typeof dto.proposals)[number], status?: number) => post("review", { action: "edit", ...seen(row), entry: { title: "O céu escureceu", body: "" } }, status)
        // O nome do calendário não aparece na data: nada a conferir de novo.
        const named = await put("calendar", { ...calendar, name: "Outro nome" }, 1)
        expect(seen(named.proposals[0]!)).toEqual(seen(dto.proposals[0]!))
        const now = await put("calendar", { ...calendar, start: { ...calendar.start, day: 11 } }, 2)
        expect(now.proposals).toMatchObject([{ key: dto.proposals[0]!.key, at: dto.proposals[0]!.at }])
        expect((await decide(dto.proposals[0]!, 409)).code).toBe("PROPOSAL_GONE")
        expect(await JournalEntries.countDocuments({})).toBe(0)
        await decide(now.proposals[0]!)
        expect(await JournalEntries.findOne({ campaignId: world.id }).lean()).toMatchObject({ draft: { timeline: { label: expect.stringContaining("13 de Mês 1") } } })
    })

    it("a decisão e a auditoria entram juntas, uma vez por pedido", async () => {
        const { dto } = await ritual(2 * DAY)
        const entry = { title: "O céu escureceu", body: "" }
        const decision = { action: "edit", ...seen(dto.proposals[0]!), entry }
        const spy = vi.spyOn(AuditLog, "create").mockRejectedValue(new Error("fora do ar"))
        await post("review", decision, 502)
        spy.mockRestore()
        expect([await storyMoves().countDocuments({}), await JournalEntries.countDocuments({})]).toEqual([0, 0])
        const operation = op()
        const both = await Promise.all([api("review", "POST", decision, { operation }), api("review", "POST", decision, { operation })])
        expect(both.map((row) => row.status)).toEqual([200, 200])
        expect(values(await load())).toEqual([1])
        expect(await AuditLog.countDocuments({ collectionName: "ArcosCampanha", "details.depois.operation": operation })).toBe(1)
        // A origem do pedido continua na trilha.
        await withAuditOrigin({ via: "mcp", token: "dndicas_mcp_…abcd" }, () => put(`spans/${randomUUID()}`, spanOf(DAY)))
        expect(await AuditLog.countDocuments({ collectionName: "ArcosCampanha", "details.depois.via": "mcp" })).toBe(1)
    })

    it("prazo aceito volta atrás quando o tempo é corrigido para antes dele", async () => {
        await put(`clocks/${randomUUID()}`, clockOf([], { deadline: 3 * DAY }))
        const span = randomUUID()
        expect(values(await accept(await put(`spans/${span}`, spanOf(4 * DAY))))).toEqual([4])
        const short = await put(`spans/${span}`, spanOf(2 * DAY), 1)
        expect(short.proposals).toMatchObject([{ kind: "revert", from: 4, to: 0 }])
        const back = await accept(short)
        expect([values(back), back.proposals]).toEqual([[0], []])
    })

    it("edita com entrada no diário e marco: nasce só do mestre, com a data da história, e tudo é desfeito junto", async () => {
        await put("calendar", CALENDAR_PRESETS[0]!.calendar, 0)
        const { dto } = await ritual(2 * DAY)
        const done = await post("review", { action: "edit", ...seen(dto.proposals[0]!), delta: 3, note: "Sacrifício", entry: { title: "O céu escureceu", body: "Ninguém viu quem foi." }, stepId: P("marco") })
        expect(values(done)).toEqual([3])
        const entry = await JournalEntries.findOne({ campaignId: world.id }).lean()
        expect(entry).toMatchObject({ happened: true, publication: null, visibility: { mode: "master" }, draft: { title: "O céu escureceu", timeline: { label: expect.stringContaining("3 de Mês 1") } } })
        expect(done.arcs[0]!.steps[0]).toMatchObject({ reached: true, factId: String(entry!._id), marked: true })
        await read(journal(`entries/${String(entry!._id)}`, "GET", undefined, { as: U.A }), 404)
        // O fato deixou de valer: o marco também.
        await happen(String(entry!._id), entry!.revision, false)
        expect((await load()).arcs[0]!.steps[0]).toMatchObject({ reached: false })
        const undone = await post("review", { action: "undo", moveId: done.moves.find((move) => move.clockId)!.id })
        expect(undone.moves.every((move) => !move.active)).toBe(true)
    })

    it("se o diário falha, o relógio não anda", async () => {
        const { dto } = await ritual(2 * DAY)
        const spy = vi.spyOn(JournalEntries, "create").mockRejectedValue(new Error("Ritual secreto"))
        const failed = await post("review", { action: "edit", ...seen(dto.proposals[0]!), entry: { title: "X", body: "" } }, 502)
        spy.mockRestore()
        expect(JSON.stringify(failed)).not.toContain("secreto")
        expect(values(await load())).toEqual([0])
        expect(await storyMoves().countDocuments({})).toBe(0)
    })

    it("descarta e adia", async () => {
        const { dto } = await ritual()
        const [one, two] = dto.proposals
        await post("review", { action: "dismiss", ...seen(one!) })
        const later = await post("review", { action: "postpone", ...seen(two!), hours: 2 * DAY })
        expect([values(later), later.proposals]).toEqual([[0], []])
        const back = await put(`spans/${randomUUID()}`, spanOf(2 * DAY))
        expect(back.proposals.map((row) => row.unit)).toEqual([2, 3])
        expect(values(await accept(back))).toEqual([2])
    })

    it("período desconhecido não move nada; revisão velha e referência inexistente são recusadas", async () => {
        const clock = randomUUID()
        const span = randomUUID()
        await put(`clocks/${clock}`, clockOf([every2()]))
        const open = await put(`spans/${span}`, spanOf(null, { certainty: "unknown" }))
        expect([open.now, open.proposals]).toEqual([0, []])
        expect((await put(`spans/${span}`, spanOf(2 * DAY), 1)).proposals).toHaveLength(1)
        expect((await put(`spans/${span}`, spanOf(9 * DAY), 1, 409)).code).toBe("REVISION_CONFLICT")
        await put(`spans/${span}`, spanOf(9 * DAY), null, 409)
        await put(`spans/${randomUUID()}`, spanOf(8, { playId: randomUUID() }), null, 400)
        await put(`spans/${randomUUID()}`, spanOf(8, { entryId: "a".repeat(24) }), null, 400)
        await put(`clocks/${randomUUID()}`, clockOf([], { arcId: randomUUID() }), null, 400)
        await put(`clocks/${randomUUID()}`, clockOf([{ id: randomUUID(), kind: "clock", clockId: randomUUID(), step: 1 }]), null, 404)
        await put(`clocks/${clock}`, clockOf([{ id: randomUUID(), kind: "clock", clockId: clock, step: 1 }]), 1, 400)
    })

    it("trocar o intervalo recomeça a conta, e o que já foi aceito fica", async () => {
        const { clock, dto } = await ritual()
        await accept(dto)
        const [trigger] = (await load()).clocks[0]!.triggers
        const same = await put(`clocks/${clock}`, clockOf([{ ...every2(), id: trigger!.id }], { title: "Ritual sombrio" }), 1)
        expect([values(same), same.proposals]).toEqual([[2], []])
        const changed = await put(`clocks/${clock}`, clockOf([{ ...every2(), id: trigger!.id, every: DAY }]), 2)
        expect([values(changed), changed.proposals.filter((row) => row.kind === "move")]).toEqual([[2], []])
        expect((await put(`spans/${randomUUID()}`, spanOf(DAY))).proposals.filter((row) => row.kind === "move")).toHaveLength(1)
    })

    it("restaurar ou esvaziar o plano não mexe nos relógios; o arco encerrado pode ser reaberto", async () => {
        const { dto } = await ritual()
        await accept(dto)
        const ended = await post("outcome", { arcId: ARC, outcome: "failed", note: "O grupo chegou antes.", entryId: null })
        expect(ended.arcs[0]!.ending).toMatchObject({ outcome: "failed", note: "O grupo chegou antes." })
        expect((await post("outcome", { arcId: ARC, outcome: null, note: "", entryId: null })).arcs[0]!.ending).toBeNull()
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { arcs: [] } })
        const bare = await load()
        expect([bare.arcs, values(bare)]).toEqual([[], [2]])
    })

    it("mover à mão pede um fato confirmado, quando há um", async () => {
        const { clock } = await ritual(DAY)
        const entry = await addEntry({ kind: "event", title: "O roubo" })
        await post("moves", { clockId: clock, delta: 1, note: "", factId: entry.id }, 404)
        await happen(entry.id, entry.revision)
        expect(values(await post("moves", { clockId: clock, delta: 1, note: "Foi visto", factId: entry.id }))).toEqual([1])
        expect((await post("steps", { arcId: ARC, stepId: P("marco"), reached: true, factId: entry.id })).arcs[0]!.steps[0]!.reached).toBe(true)
        expect((await post("steps", { arcId: ARC, stepId: P("marco"), reached: false, factId: null })).arcs[0]!.steps[0]!.reached).toBe(false)
    })
})

describe("tempo no encerramento", () => {
    it("vira o trecho da sessão, é trocado ao editar e não soma", async () => {
        await put(`clocks/${randomUUID()}`, clockOf([every2()]))
        const id = await play("Viajaram.", 2 * DAY)
        const dto = await load()
        expect(dto.spans).toMatchObject([{ playId: id, hours: 2 * DAY, kind: "session" }])
        expect(dto.proposals).toHaveLength(1)
        const closing = (await read(playApi(`${id}/closing`))) as { elapsed: number; elapsedVersion: string; closing: { revision: number } }
        expect(closing.elapsed).toBe(2 * DAY)
        const save = (elapsed: object, rev: number) => read(playApi(`${id}/closing`, "POST", { summary: "Viajaram.", notes: [], without: [], shared: [], finished: null, ...elapsed }, { rev })) as Promise<typeof closing>
        const kept = await save({}, closing.closing.revision)
        expect(kept.elapsed).toBe(2 * DAY)
        const longer = await save({ elapsed: 4 * DAY, elapsedVersion: kept.elapsedVersion }, kept.closing.revision)
        expect((await load()).now).toBe(4 * DAY)
        await save({ elapsed: null, elapsedVersion: longer.elapsedVersion }, longer.closing.revision)
        expect((await load()).spans).toEqual([])
    })

    it("não sobrescreve a correção feita no calendário, nem um tempo que ele não viu", async () => {
        const id = await play("Viajaram.", 4 * DAY)
        const open = (await read(playApi(`${id}/closing`))) as { elapsedVersion: string; closing: { revision: number } }
        const [span] = (await load()).spans
        await put(`spans/${span!.id}`, spanOf(3 * DAY, { kind: "session", playId: id }), span!.revision)
        const save = (over: object, status: number) => read(playApi(`${id}/closing`, "POST", { summary: "Viajaram.", notes: [], without: [], shared: [], finished: null, elapsed: 2 * DAY, ...over }, { rev: open.closing.revision }), status) as Promise<{ code: string }>
        expect((await save({ elapsedVersion: open.elapsedVersion }, 409)).code).toBe("REVISION_CONFLICT")
        await save({ elapsedVersion: null }, 409)
        await save({}, 400)
        expect((await load()).now).toBe(3 * DAY)
        await save({ elapsedVersion: `${span!.id}:${span!.order}:${span!.revision + 1}` }, 200)
        expect((await load()).now).toBe(2 * DAY)
    })

    it.each([["com outro id", false], ["com o mesmo id", true]])("um trecho excluído e registrado de novo, %s, não é o que o formulário antigo viu", async (_, same) => {
        const id = await play("Viajaram.", 4 * DAY)
        const open = (await read(playApi(`${id}/closing`))) as { elapsedVersion: string; closing: { revision: number } }
        const [span] = (await load()).spans
        await read(api(`spans/${span!.id}`, "DELETE", undefined, { rev: span!.revision }))
        const again = await put(`spans/${same ? span!.id : randomUUID()}`, spanOf(3 * DAY, { kind: "session", playId: id }))
        expect(again.spans[0]!.revision).toBe(span!.revision)
        const old = { summary: "Viajaram.", notes: [], without: [], shared: [], finished: null, elapsed: 2 * DAY, elapsedVersion: open.elapsedVersion }
        expect(((await read(playApi(`${id}/closing`, "POST", old, { rev: open.closing.revision }), 409)) as { code: string }).code).toBe("REVISION_CONFLICT")
        expect(await load()).toMatchObject({ now: 3 * DAY, spans: [{ id: again.spans[0]!.id, hours: 3 * DAY, revision: 1 }] })
    })
})

describe("leitura da IA", () => {
    const days = (count: number | null, quote: string, approximate = false) => () => ({ sessions: [{ session: "S1", parts: [{ count, unit: "day", approximate, quote }], why: "O resumo conta a viagem.", confidence: "sure" }] })

    it("lê o tempo de uma sessão, propõe, e reanalisar não repete nem cobra de novo", async () => {
        await put(`clocks/${randomUUID()}`, clockOf([every2()]))
        const id = await play("Depois de quatro dias de viagem, chegaram à cripta.")
        ai.answers.time = days(4, "quatro dias de viagem")
        expect((await analyze()).run.state).toBe("running")
        const dto = await sweep()
        expect(dto.run).toMatchObject({ state: "ready", pending: false })
        expect(dto.proposals).toMatchObject([{ kind: "time", playId: id, hours: 96, quote: "quatro dias de viagem" }])
        expect(dto.spans).toEqual([])
        expect(ai.generate.mock.calls[0]![0]).toMatchObject({ consumption: { origin: "campaign-arcs" }, endUser: U.gm })
        const timed = await accept(dto)
        expect([timed.now, timed.proposals.length]).toEqual([96, 2])
        await analyze()
        expect((await sweep()).proposals).toHaveLength(2)
        expect(calls()).toEqual(["time"])
        const undone = await post("review", { action: "undo", moveId: timed.moves[0]!.id })
        expect([undone.now, undone.proposals.map((row) => row.kind)]).toEqual([0, ["time"]])
    })

    it("lê todas as sessões, em lotes, antes de se dizer atualizada", async () => {
        for (let i = 0; i < 13; i++) await play(`Passaram dois dias na noite ${i}.`)
        ai.answers.time = (prompt) => ({ sessions: [...new Set(prompt.match(/\bS\d+\b/g))].map((session) => ({ session, parts: [{ count: 2, unit: "day", approximate: false, quote: "Passaram dois dias" }], why: "O resumo conta.", confidence: "sure" })) })
        await analyze()
        const dto = await sweep()
        expect(calls()).toEqual(["time", "time"])
        expect(dto.run).toMatchObject({ state: "ready", pending: false })
        expect(new Set(dto.proposals.map((row) => row.playId)).size).toBe(13)
    })

    it("trecho que não está no texto não vale, e tempo sem número vira pergunta", async () => {
        await play("Dias depois, o frio chegou.")
        ai.answers.time = days(4, "quatro luas inteiras")
        await analyze()
        expect((await sweep()).proposals).toEqual([])
        await plays().updateMany({}, { $set: { "closing.summary": "Dias depois, o frio enfim chegou." } })
        ai.answers.time = days(null, "Dias depois")
        await analyze()
        const [row] = (await sweep()).proposals
        expect(row).toMatchObject({ kind: "time", hours: null })
        await post("review", { action: "accept", proposals: [seen(row!)] }, 400)
        expect((await post("review", { action: "edit", ...seen(row!), hours: 3 * DAY })).now).toBe(72)
    })

    it("um fato novo dispara o gatilho; reescrito, é lido de novo; desmarcado, propõe o recuo", async () => {
        const old = await addEntry({ kind: "event", title: "Mapa antigo", body: "Entregaram o mapa." })
        await happen(old.id, old.revision)
        await put(`clocks/${randomUUID()}`, clockOf([{ id: randomUUID(), kind: "fact", text: "O grupo ajuda o culto", step: 1 }]))
        const entry = await addEntry({ kind: "event", title: "O mapa", body: "Entregaram o mapa ao culto." })
        const { revision } = await happen(entry.id, entry.revision)
        // O fato confirmado agenda a leitura sozinho.
        expect((await load()).run.state).toBe("waiting")
        ai.answers.triggers = () => ({ hits: [{ fact: "F1", trigger: "G1", quote: "Entregaram o mapa ao culto", why: "Ajudaram.", confidence: "sure" }, { fact: "F9", trigger: "G1", quote: "x", why: "x", confidence: "sure" }] })
        const dto = await sweep()
        expect(promptsOf("triggers")[0]).not.toContain("Mapa antigo")
        expect(dto.proposals).toMatchObject([{ kind: "move", source: "fact", factId: entry.id, from: 0, to: 1 }])
        expect(dto.entries.map((row) => row.title)).toContain("O mapa")
        expect(values(await accept(dto))).toEqual([1])
        await happen(entry.id, revision, false)
        expect((await load()).proposals).toMatchObject([{ kind: "revert", from: 1, to: 0 }])
        const { revision: now } = await happen(entry.id, revision + 1)
        expect((await load()).proposals).toEqual([])
        ai.answers.triggers = () => ({ hits: [] })
        await editEntry(entry.id, now, { kind: "event", title: "O mapa", body: "Queimaram o mapa." })
        // Enquanto a IA não relê, a decisão continua de pé.
        const waiting = await load()
        expect([values(waiting), waiting.proposals]).toEqual([[1], []])
        await analyze()
        const reread = await sweep()
        expect(await arcReadings().countDocuments({ kind: "trigger" })).toBe(0)
        expect(reread.proposals).toMatchObject([{ kind: "revert", from: 1, to: 0, why: expect.stringContaining("lido de novo") }])
        const back = await accept(reread)
        expect([values(back), back.proposals]).toEqual([[0], []])
    })

    it("um acerto com trecho que não confere fica em aberto: não propõe recuo e é perguntado de novo", async () => {
        await put(`clocks/${randomUUID()}`, clockOf([{ id: randomUUID(), kind: "fact", text: "O grupo ajuda o culto", step: 1 }]))
        const entry = await addEntry({ kind: "event", title: "O mapa", body: "Entregaram o mapa ao culto." })
        const { revision } = await happen(entry.id, entry.revision)
        const hit = (quote: string) => () => ({ hits: [{ fact: "F1", trigger: "G1", quote, why: "Ajudaram.", confidence: "sure" }] })
        const again = async () => {
            await analyze()
            return sweep()
        }
        ai.answers.triggers = hit("Entregaram o mapa ao culto")
        expect(values(await accept(await again()))).toEqual([1])
        await editEntry(entry.id, revision, { kind: "event", title: "O mapa", body: "O mapa foi dado ao culto pelo grupo." })
        ai.answers.triggers = hit("o grupo deu o mapa")
        const doubtful = await again()
        expect([values(doubtful), doubtful.proposals]).toEqual([[1], []])
        expect(doubtful.run).toMatchObject({ state: "ready", pending: true })
        // A mesma pergunta não reaproveita a resposta sem comprovação.
        ai.answers.triggers = hit("O mapa foi dado ao culto")
        const sure = await again()
        expect(calls()).toEqual(["triggers", "triggers", "triggers"])
        expect([values(sure), sure.proposals, sure.run.pending]).toEqual([[1], [], false])
        await again()
        expect(calls()).toHaveLength(3)
    })

    it("depois de um trecho que não confere, uma resposta sem acerto propõe o recuo", async () => {
        await put(`clocks/${randomUUID()}`, clockOf([{ id: randomUUID(), kind: "fact", text: "O grupo ajuda o culto", step: 1 }]))
        const entry = await addEntry({ kind: "event", title: "O mapa", body: "Entregaram o mapa ao culto." })
        const { revision } = await happen(entry.id, entry.revision)
        for (const [quote, body] of [["Entregaram o mapa ao culto", "Queimaram o mapa do culto."], ["um trecho inventado", null]] as const) {
            ai.answers.triggers = () => ({ hits: [{ fact: "F1", trigger: "G1", quote, why: "Ajudaram.", confidence: "sure" }] })
            await analyze()
            const dto = await sweep()
            if (body) {
                await accept(dto)
                await editEntry(entry.id, revision, { kind: "event", title: "O mapa", body })
            } else expect(dto.proposals).toEqual([])
        }
        ai.answers.triggers = () => ({ hits: [] })
        await analyze()
        expect(await sweep()).toMatchObject({ proposals: [{ kind: "revert", from: 1, to: 0 }], run: { pending: false } })
    })

    it("IA indisponível ou com resposta inválida não grava nada, e o uso manual continua", async () => {
        await play("Passaram dois dias.")
        ai.answers.time = () => "não sei"
        await analyze()
        for (let i = 0; i < 6; i++) await sweep()
        const dto = await load()
        expect(dto.run).toMatchObject({ state: "failed", failure: "invalid" })
        expect(await arcReadings().countDocuments({})).toBe(0)
        expect((await ritual()).dto.proposals).toHaveLength(2)
    })

    it("retoma depois de uma queda e descarta a resposta de uma rodada anterior", async () => {
        await play("Passaram dois dias.")
        await analyze()
        ai.answers.time = days(2, "Passaram dois dias")
        ai.before = async () => {
            ai.before = null
            // Outra rodada começou enquanto esta respondia.
            await arcRuns().updateMany({}, { $inc: { generation: 1 }, $unset: { claim: 1, until: 1 } })
        }
        await sweep()
        expect(await arcReadings().countDocuments({})).toBe(0)
        await arcRuns().updateMany({}, { $set: { state: "running", next: 0 } })
        expect(await recoverArcs()).toBe(1)
        await vi.waitFor(async () => expect((await load()).run.state).toBe("ready"))
        expect((await load()).proposals).toHaveLength(1)
    })

    it("sugere participação, e pedir de novo traz outras ideias", async () => {
        await addEntry({ kind: "character", title: "Lia", body: "Órfã do culto." })
        ai.answers.ideas = () => ({ ideas: ["Lia reconhece o símbolo."] })
        const ask = async () => post("ideas", { arcId: ARC }, 202, { rev: (await load()).run.revision })
        await ask()
        const dto = await sweep()
        expect(promptsOf("ideas")[0]).toContain("Lia: Órfã do culto.")
        expect(dto.ideas).toMatchObject([{ arcId: ARC, items: [{ text: "Lia reconhece o símbolo." }] }])
        expect((await post("idea-drop", { arcId: ARC, ideaId: dto.ideas[0]!.items[0]!.id })).ideas).toEqual([])
        await ask()
        await sweep()
        expect(calls()).toEqual(["ideas", "ideas"])
    })

    it("desligada, não lê sozinha; quem nunca usou os relógios não paga", async () => {
        await play("Passaram dois dias.")
        expect(await arcRuns().countDocuments({})).toBe(0)
        await ritual()
        await post("auto", { auto: false }, 200, { rev: (await load()).run.revision })
        const entry = await addEntry({ kind: "event", title: "Algo" })
        await happen(entry.id, entry.revision)
        expect((await load()).run).toMatchObject({ state: "idle", auto: false })
    })
})

describe("contexto da preparação", () => {
    it("leva a data, os arcos abertos e os relógios; vazio quando não há nada a dizer", async () => {
        const { dto } = await ritual()
        await accept(dto)
        const text = await arcsContext(world.id)
        expect(text).toMatch(/Data atual da história: 4 dias/)
        expect(text).toContain("O culto da lua (Facção). Quer: Despertar a deusa.")
        expect(text).toContain("Relógio “Ritual”: 2 de 4. Ao completar: O portal abre.")
        await post("outcome", { arcId: ARC, outcome: "completed", note: "", entryId: null })
        expect(await arcsContext(world.id)).not.toContain("culto")
        expect(await arcsContext(world.other)).toBe("")
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())
    const days = () => ({ sessions: [{ session: "S1", parts: [{ count: 2, unit: "day", approximate: false, quote: "Passaram dois dias" }], why: "O resumo conta.", confidence: "sure" }] })
    const newFact = async () => {
        const entry = await addEntry({ kind: "event", title: "O mapa", body: "Entregaram o mapa ao culto." })
        await happen(entry.id, entry.revision)
    }
    const trigger = () => put(`clocks/${randomUUID()}`, clockOf([{ id: randomUUID(), kind: "fact", text: "O grupo ajuda o culto", step: 1 }]))

    it("a leitura automática conta uma vez, sem a espera programada, e a rodada sem trabalho não conta", async () => {
        await trigger()
        await newFact()
        const now = Date.now()
        await arcRuns().updateMany({}, { $set: { startedAt: now - 600_000, next: now - 2000 } })
        await sweepArcs({ schedule: false })
        expect((await load()).run.state).toBe("ready")
        expect(results("arcs.run")).toEqual({ ok: 1 })
        const waited = preparation("wait_seconds_sum")["arcs.run"]!
        expect(waited).toBeGreaterThanOrEqual(2)
        expect(waited).toBeLessThan(300)
        await arcRuns().updateMany({}, { $set: { state: "waiting" }, $inc: { round: 1, generation: 1 } })
        expect((await sweep()).run.state).toBe("ready")
        expect(results("arcs.run")).toEqual({ ok: 1 })
        expect(preparation("operation_duration_seconds_count", "arcs.run")).toEqual({ "": 1 })
    })

    it("um fato novo no meio troca a rodada: a trocada não é falha, e só a nova tem desfecho", async () => {
        await trigger()
        await newFact()
        await analyze()
        ai.before = async () => {
            ai.before = null
            await newFact()
        }
        await sweep()
        expect([results("arcs.run"), preparation("failures_total")]).toEqual([{}, {}])
        expect((await sweep()).run.state).toBe("ready")
        expect(results("arcs.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({})
    })

    it("só a última tentativa encerra, e pedir de novo é outra medição", async () => {
        await play("Passaram dois dias.")
        ai.answers.time = () => "não sei"
        await analyze()
        await sweep()
        expect(results("arcs.run")).toEqual({})
        for (let i = 0; i < 4; i++) await sweep()
        expect((await load()).run.state).toBe("failed")
        expect(results("arcs.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "arcs.run/invalid": 1 })
        await arcRuns().updateMany({}, { $set: { "metered.at": Date.now() - 7_200_000 } })
        ai.answers.time = days
        await analyze()
        await sweep()
        expect(results("arcs.run")).toEqual({ error: 1, ok: 1 })
        expect(preparation("operation_duration_seconds_sum")["arcs.run"]).toBeLessThan(3600)
    })

    it("a que caiu no meio é retomada e continua a mesma conta", async () => {
        await play("Passaram dois dias.")
        await analyze()
        const { round } = (await arcRuns().findOne({}))!
        await arcRuns().updateMany({}, { $set: { claim: "morto", until: Date.now() - 1, metered: { round, at: Date.now() - 600_000 } } })
        await sweep()
        expect(results("arcs.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "arcs.run/interrupted": 1 })
        expect(preparation("operation_duration_seconds_sum")["arcs.run"]).toBeGreaterThanOrEqual(600)
    })

    it("desligada, lê igual e nada é gravado para ela; ligada, nenhum texto sai", async () => {
        telemetry.configure({ enabled: false })
        await play("Passaram dois dias.")
        ai.answers.time = days
        await analyze()
        expect((await sweep()).run.state).toBe("ready")
        expect((await arcRuns().findOne({}))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
        fresh()
        await analyze()
        await sweep()
        expect(results("arcs.run")).toEqual({ ok: 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`Passaram|culto|${world.id}|${U.gm}`))
    })
})
