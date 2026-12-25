import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { HistoryApplyDto, HistoryChoicesDto, HistoryDto, HistoryEstimateDto, HistoryItemDto, HistoryWithdrawDto } from "@/features/campaigns/history/dto"
import { effective } from "@/features/campaigns/history/types"
import { isBatchable, needsAnswer } from "@/features/campaigns/history/view"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { histories, historyItems } from "@/features/campaigns/models/history"
import { JournalEntries, JournalNotes, JournalStates } from "@/features/campaigns/models/journal"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { structureStages } from "@/features/campaigns/models/structure"
import { readyRuns } from "@/features/campaigns/models/ready"
import { loadDivergenceSource } from "@/features/campaigns/server/divergence/source"
import { holdDivergenceWorker } from "@/features/campaigns/server/divergence/wake"
import { recoverHistories } from "@/features/campaigns/server/history/recovery"
import { historyRoute } from "@/features/campaigns/server/history/route"
import { holdHistoryWorker } from "@/features/campaigns/server/history/wake"
import { sweepHistories } from "@/features/campaigns/server/history/worker"
import { planRoute } from "@/features/campaigns/server/plan/route"
import type { PlanContent } from "@/features/campaigns/plan/types"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { publish, state, U } from "../world/mocks"
import { addEntry, caller, editEntry, journal, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { addMaterial, addVersion } from "../structure/mocks"
import { ai, BOOK, calls, DIARY, promptsOf, RECAP, resetHistory } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
/** Outra janela: roda uma vez, com a transação da aprovação já aberta e antes de ela gravar. */
const window2 = vi.hoisted(() => ({ act: null as (() => Promise<unknown>) | null }))
vi.mock("@/features/campaigns/server/analysis/records", async (original) => {
    const real = await original<typeof import("@/features/campaigns/server/analysis/records")>()
    const loadRecords: typeof real.loadRecords = async (...args) => {
        const { act } = window2
        if (act && args[2]) {
            window2.act = null
            await act()
        }
        return real.loadRecords(...args)
    }
    return { ...real, loadRecords }
})
// Quem ainda pode jogar vem do Perfix; aqui, todos.
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
beforeEach(async () => {
    resetHistory()
    holdHistoryWorker(true)
    holdDivergenceWorker(true)
    await Promise.all([histories().deleteMany({}), historyItems().deleteMany({}), plays().deleteMany({}), structureStages().deleteMany({}), AuditLog.deleteMany({}), AiConsumption.deleteMany({})])
})

const api = caller("history", historyRoute as unknown as Handler)
const plan = caller("plan", planRoute as unknown as Handler)
type Options = Parameters<typeof api>[3]
const load = () => read(api("")) as Promise<HistoryDto>
const input = (over: Record<string, unknown> = {}) => ({ materials: [], journal: false, plays: [], analyses: [], notes: [], ...over })
const work = async () => {
    await histories().updateMany({}, { $set: { next: 0 } })
    await sweepHistories({ schedule: false })
}
const run = async (body: Record<string, unknown>) => {
    await read(api("start", "POST", input(body), { rev: (await load()).run?.revision ?? 0 }))
    await work()
    return load()
}
const library = async () => ({ diary: await addMaterial(world.id, "Diário antigo", DIARY, { category: "history" }), recap: await addMaterial(world.id, "Resumo antigo", RECAP, { category: "notes" }) })
const item = (dto: HistoryDto, title: string, kind?: HistoryItemDto["kind"]) => {
    const found = dto.items.find((row) => effective(row).title === title && (!kind || row.kind === kind))
    if (!found) throw new Error(`${title}: ${dto.items.map((row) => effective(row).title).join(", ")}`)
    return found
}
const seen = ({ id, revision }: { id: string; revision: number }) => ({ id, revision })
const command = (body: unknown, status = 200) => read(api("commands", "POST", body), status) as Promise<HistoryDto & { code: string }>
const approval = (dto: HistoryDto, items: readonly HistoryItemDto[], over: Record<string, unknown> = {}) => ({
    items: items.map(seen),
    seen: { entries: Object.fromEntries(dto.records.flatMap((row) => (row.entry ? [[row.entry.id, row.entry.revision]] : []))), plan: dto.plan.revision, state: dto.state.revision },
    ...over,
})
const approve = async (items: readonly HistoryItemDto[] | null, over: Record<string, unknown> = {}, options: Options = {}, dto?: HistoryDto) => {
    const now = dto ?? (await load())
    return read(api("approve", "POST", approval(now, items ?? now.items.filter((row) => isBatchable(row, now.items)), { batch: items === null, ...over }), options)) as Promise<{ result: HistoryApplyDto; history: HistoryDto }>
}
const withdraw = (body: unknown, status = 200) => read(api("withdraw", "POST", body), status) as Promise<{ result: HistoryWithdrawDto; history: HistoryDto }>
const addNote = (over: Record<string, unknown> = {}) => JournalNotes.create({ campaignId: world.id, memberId: world.a, userId: U.A, title: "Anotação da Ana", body: RECAP, entryId: null, sharedWithMaster: true, search: "", revision: 1, operation: randomUUID(), ...over })
/** Uma nota que só diz o dia da queda da ponte. */
const dateFromNote = () => {
    const [facts, outline] = [ai.answers.read!, ai.answers.outline!]
    ai.answers.read = (prompt) => (prompt.includes("Foi em 20/04/2024") ? { facts: [{ kind: "state", name: "", text: "O dia da queda.", quote: "frase que não está na nota", when: "20/04/2024", passage: "S1" }] } : facts(prompt))
    ai.answers.outline = (prompt) => {
        const answer = outline(prompt) as { sessions: { title: string; date: string | null }[] }
        const day = /(E\d+)[^\n]*O dia da queda/.exec(prompt)?.[1]
        if (day) answer.sessions.find((row) => row.title === "A queda da ponte")!.date = day
        return answer
    }
}
const addPlay = async (title: string, startedAt: number) => {
    const id = randomUUID()
    await plays().insertOne({ _id: id, campaignId: world.id, sessionId: null, origin: "manual", title, chapter: "", status: "closed", versions: [], current: null, scenes: {}, clues: {}, recordings: [], operations: [], revision: 1, startedAt, endedAt: startedAt + 3 * 3600_000, createdBy: U.gm } as never)
    return id
}
/** As decisões que o cenário pede: a contradição e quem é "O Duque". */
const decide = async () => {
    let dto = await load()
    dto = await command({ type: "choose", item: seen(item(dto, "O Duque morreu?")), choice: "a" })
    return command({ type: "target", item: seen(item(dto, "O Duque")), target: `item:${item(dto, "Duque Varn").id}` })
}
const entries = async () => JournalEntries.find({ campaignId: world.id, deletedAt: null }).sort({ "draft.timeline.order": 1 }).lean()
const entry = async (title: string) => (await entries()).find((row) => row.draft.title === title)!
const planOf = async (commands: unknown[]) => read(plan("commands", "POST", { commands }, { rev: 0 }))
const PONTE = randomUUID()
const CRIPTA = randomUUID()
const NOITE = randomUUID()

describe("acesso", () => {
    it("é só do mestre, mesmo para quem tem `*`, e respeita campanha arquivada", async () => {
        await MemberModel.updateOne({ campaignId: world.id, userId: U.B }, { $set: { status: "left" } })
        const attempts: [string, string, unknown?][] = [["", "GET"], ["sources", "GET"], ["estimate", "POST", input({ journal: true })], ["start", "POST", input({ journal: true })], ["cancel", "POST", {}], ["future", "POST", {}], ["withdraw", "POST", { batch: randomUUID() }]]
        for (const [path, method, body] of attempts) {
            await read(api(path, method, body, { as: U.A }), 403)
            await read(api(path, method, body, { as: U.B }), 404)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, body, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(api(path, method, body), 404)
            state.realUserId = undefined
        }
        await read(api("nada", "POST", {}), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await load()).toMatchObject({ canEdit: false, run: null })
        expect((await read(api("start", "POST", input({ journal: true }), { rev: 0 }), 409)).code).toBe("ARCHIVED")
    })

    it("material de outra campanha e nota não compartilhada não são lidos", async () => {
        const other = await addMaterial(world.other, "Segredo", DIARY, { category: "history" })
        await read(api("start", "POST", input({ materials: [other] }), { rev: 0 }), 400)
        const secret = await addNote({ body: "O Duque é meu pai.", sharedWithMaster: false })
        const shared = await addNote({ body: "O Duque é meu pai.", title: "Para o mestre" })
        const choices = (await read(api("sources"))) as HistoryChoicesDto
        expect(choices.notes).toMatchObject([{ id: String(shared._id), mine: false }])
        const { diary } = await library()
        const dto = await run({ materials: [diary], notes: [String(secret._id)] })
        expect(dto.run).toMatchObject({ state: "ready", missing: 1 })
        expect(JSON.stringify(ai.generate.mock.calls)).not.toContain("meu pai")
    })

    it("nota que deixou de ser compartilhada some da proposta, não é aprovada e uma leitura nova a esquece", async () => {
        const { diary } = await library()
        const note = await addNote()
        const before = await run({ materials: [diary], notes: [String(note._id)] })
        const told = item(before, "O Duque sobrevive")
        expect(told.sources).toMatchObject([{ kind: "note", id: String(note._id) }])
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })

        const after = await load()
        for (const secret of ["sobrevive", "sobreviveu", "Anotação da Ana"]) expect(JSON.stringify(after)).not.toContain(secret)
        expect(after.items.find((row) => row.id === told.id)).toMatchObject({ alerts: ["hidden"], sources: [], machine: { text: "" } })
        const { result } = await approve([told, item(before, "Mira")], {}, {}, before)
        // A sessão resumida a partir da mesma nota também espera.
        expect(result).toMatchObject({ applied: [item(before, "Mira").id], left: [{ id: item(before, "A queda da ponte").id, code: "SOURCE_HIDDEN" }, { id: told.id, code: "SOURCE_HIDDEN" }] })
        expect((await command({ type: "edit", item: seen(told), changes: { title: "O que ela contou" } }, 409)).code).toBe("SOURCE_HIDDEN")

        const again = await run({ materials: [diary], notes: [String(note._id)] })
        expect(again.run).toMatchObject({ state: "ready", missing: 1 })
        expect(again.items.some((row) => row.id === told.id || row.kind === "contradiction" || row.alerts.includes("hidden"))).toBe(false)
        expect(isBatchable(item(again, "A ponte cai"), again.items)).toBe(true)
    })

    it("a nota também é respeitada quando a citação não foi encontrada nela", async () => {
        const facts = ai.answers.read!
        ai.answers.read = (prompt) => JSON.parse(JSON.stringify(facts(prompt)).replace("o Duque sobreviveu à queda da ponte", "o Duque escapou com vida")) as unknown
        const { diary } = await library()
        const note = await addNote()
        const before = await run({ materials: [diary], notes: [String(note._id)] })
        const told = item(before, "O Duque sobrevive")
        expect(told).toMatchObject({ certainty: "unknown", sources: [] })
        // A procedência é assunto do servidor.
        expect(JSON.stringify(before.items)).not.toContain('"notes"')
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })

        const after = await load()
        expect(JSON.stringify(after)).not.toContain("sobrevive")
        expect(after.items.find((row) => row.id === told.id)).toMatchObject({ alerts: ["hidden"], machine: { text: "" } })
        const { result } = await approve([told], { uncertain: true }, {}, before)
        expect(result.applied).toEqual([])
        expect(result.left).toContainEqual(expect.objectContaining({ id: told.id, code: "SOURCE_HIDDEN" }))
        expect(await entries()).toHaveLength(0)
    })

    it("esquecer a nota tira o texto escrito em cima dela, e não a sessão que o mestre escolheu", async () => {
        const events = ai.answers.events!
        ai.answers.events = (prompt) => {
            const answer = events(prompt) as { events: { title: string; facts: string[] }[] }
            const [bridge, told] = ["A ponte cai", "O Duque sobrevive"].map((title) => answer.events.find((row) => row.title === title))
            if (told) bridge!.facts.push(...told.facts)
            return answer
        }
        const { diary } = await library()
        const note = await addNote()
        let dto = await run({ materials: [diary], notes: [String(note._id)] })
        const bridge = item(dto, "A ponte cai")
        expect(bridge.sources.map((source) => source.kind)).toEqual(["material", "note"])
        const chosen = item(dto, "O amuleto", "session").id
        await command({ type: "edit", item: seen(bridge), changes: { session: chosen, text: "O Duque sobreviveu à queda." } })
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })
        dto = await run({ materials: [diary], notes: [String(note._id)] })
        expect(item(dto, "A ponte cai")).toMatchObject({ id: bridge.id, edit: { session: chosen }, machine: { text: "A ponte caiu durante a fuga." } })
        expect(effective(item(dto, "A ponte cai")).text).not.toContain("sobreviveu")
    })

    it("a data que só a nota dizia some com ela, mesmo sem a nota contar mais nada da sessão", async () => {
        const [facts, outline] = [ai.answers.read!, ai.answers.outline!]
        ai.answers.read = (prompt) => (prompt.includes("Foi em 20/04/2024") ? { facts: [{ kind: "state", name: "", text: "O dia da queda.", quote: "frase que não está na nota", when: "20/04/2024", passage: "S1" }] } : facts(prompt))
        ai.answers.outline = (prompt) => {
            const answer = outline(prompt) as { sessions: { title: string; date: string | null }[] }
            const day = /(E\d+)[^\n]*O dia da queda/.exec(prompt)?.[1]
            if (day) answer.sessions.find((row) => row.title === "A queda da ponte")!.date = day
            return answer
        }
        const { diary } = await library()
        const note = await addNote({ body: "Foi em 20/04/2024." })
        const before = await run({ materials: [diary], notes: [String(note._id)] })
        const night = item(before, "A queda da ponte")
        expect(night).toMatchObject({ machine: { when: { precision: "day", text: "20/04/2024" } } })
        expect(night.sources.map((source) => source.kind)).not.toContain("note")
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })

        const after = await load()
        expect(JSON.stringify(after)).not.toContain("20/04/2024")
        expect(after.items.find((row) => row.id === night.id)).toMatchObject({ alerts: ["hidden"], machine: { when: { precision: "unknown", text: "" }, at: null } })
        expect((await approve([night], {}, {}, before)).result).toMatchObject({ applied: [], left: [{ id: night.id, code: "SOURCE_HIDDEN" }] })
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(0)
        const again = await run({ materials: [diary], notes: [String(note._id)] })
        expect(item(again, "A queda da ponte")).toMatchObject({ alerts: [], machine: { when: { precision: "unknown", text: "" } } })
    })

    it("a partida reconhecida só pela data da nota fica, mas o acontecimento não entra ligado a ela", async () => {
        dateFromNote()
        const played = await addPlay("Noite na ponte", Date.UTC(2024, 3, 20, 23))
        const { diary } = await library()
        const note = await addNote({ body: "Foi em 20/04/2024." })
        const before = await run({ materials: [diary], notes: [String(note._id)] })
        const [bridge, dies, night] = [item(before, "A ponte cai"), item(before, "O Duque morre"), item(before, "Noite na ponte")]
        expect([effective(bridge).session, effective(dies).session]).toEqual([night.id, night.id])
        expect(JSON.stringify(before.items)).not.toContain('"sessionNotes"')
        // A sessão que o próprio mestre disse não depende da nota.
        await command({ type: "edit", item: seen(dies), changes: { session: night.id } })
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })

        const after = await load()
        expect(item(after, "Noite na ponte")).toMatchObject({ id: night.id, status: "known", alerts: [], machine: { play: played } })
        // O texto veio do diário: só a ligação some.
        expect(item(after, "A ponte cai")).toMatchObject({ alerts: ["hidden"], machine: { text: "A ponte caiu durante a fuga.", session: null } })
        for (const uncertain of [false, true]) expect((await approve([bridge], { uncertain }, {}, before)).result).toMatchObject({ applied: [], left: [{ id: bridge.id, code: "SOURCE_HIDDEN" }] })
        expect(await entries()).toHaveLength(0)
        expect((await approve([item(after, "O Duque morre")])).result.applied).toContain(dies.id)
        expect((await entry("O Duque morre")).draft.sources).toMatchObject([{ kind: "play", playId: played }])

        const again = await run({ materials: [diary], notes: [String(note._id)] })
        const told = item(again, "A ponte cai")
        expect(told).toMatchObject({ id: bridge.id, alerts: [] })
        expect(effective(told).session).not.toBe(night.id)
    })

    it("atualização com texto de outra fonte entra na sessão que o mestre escolheu, mesmo sem a nota que sugeria outra", async () => {
        const mine = await addPlay("Noite do mestre", Date.UTC(2024, 4, 5, 23))
        const other = await addPlay("Noite da nota", Date.UTC(2024, 3, 20, 23))
        const { diary, recap } = await library()
        let dto = await run({ materials: [diary] })
        const bridge = item(dto, "A ponte cai")
        const [chosen, suggested] = [item(dto, "Noite do mestre").id, item(dto, "Noite da nota").id]
        dto = await command({ type: "edit", item: seen(bridge), changes: { session: chosen } })
        expect((await approve([item(dto, "A ponte cai")])).result.applied).toEqual([bridge.id])

        dateFromNote()
        const [outline, events] = [ai.answers.outline!, ai.answers.events!]
        ai.answers.outline = (prompt) => ({ ...(outline(prompt) as object), contradictions: [] })
        ai.answers.events = (prompt) => {
            const rows = (events(prompt) as { events: { title: string; text: string; facts: string[] }[] }).events
            const [told, more] = ["A ponte cai", "O Duque sobrevive"].map((title) => rows.find((row) => row.title === title)!)
            told!.facts.push(...more!.facts)
            told!.text = "A ponte caiu com o Duque em cima."
            return { events: rows.filter((row) => row !== more) }
        }
        const note = await addNote({ body: "Foi em 20/04/2024." })
        dto = await run({ materials: [diary, recap], notes: [String(note._id)] })
        expect(item(dto, "A ponte cai").update).toMatchObject({ machine: { text: "A ponte caiu com o Duque em cima.", session: suggested } })
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })

        dto = await load()
        expect(item(dto, "A ponte cai").update).toMatchObject({ machine: { text: "A ponte caiu com o Duque em cima.", session: null } })
        expect((await approve([item(dto, "A ponte cai")])).result).toMatchObject({ applied: [bridge.id], left: [] })
        const saved = await entry("A ponte cai")
        expect(saved.draft.body).toContain("com o Duque em cima")
        expect(saved.draft.sources).toMatchObject([{ kind: "play", playId: mine }])
        expect(JSON.stringify(saved)).not.toContain(other)
        expect(await historyItems().findOne({ _id: bridge.id })).toMatchObject({ edit: { session: chosen }, machine: { session: null }, update: null })
    })

    it("confirmação aberta antes de a rodada tirar a partida do acontecimento recebe conflito", async () => {
        dateFromNote()
        await addPlay("Noite na ponte", Date.UTC(2024, 3, 20, 23))
        const { diary } = await library()
        const note = await addNote({ body: "Foi em 20/04/2024." })
        const sources = { materials: [diary], notes: [String(note._id)] }
        let dto = await run(sources)
        const bridge = item(dto, "A ponte cai")
        await command({ type: "edit", item: seen(bridge), changes: { title: "A queda" } })
        const events = ai.answers.events!
        ai.answers.events = (prompt) => ({ events: (events(prompt) as { events: { title: string }[] }).events.filter((row) => row.title !== "A ponte cai") })
        await structureStages().deleteMany({})
        const open = await run(sources)
        expect(item(open, "A queda")).toMatchObject({ id: bridge.id, alerts: ["gone"], machine: { session: item(open, "Noite na ponte").id } })

        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })
        dto = await run(sources)
        expect(item(dto, "A queda")).toMatchObject({ id: bridge.id, alerts: ["gone"], machine: { session: null } })
        expect((await approve([item(open, "A queda")], {}, {}, open)).result).toMatchObject({ applied: [], left: [{ id: bridge.id, code: "REVISION_CONFLICT" }] })
        expect(await entries()).toHaveLength(0)
    })

    it("a data que o mestre corrigiu fica, sem o trecho da nota que ele colou junto", async () => {
        const { diary } = await library()
        const note = await addNote()
        const dto = await run({ materials: [diary], notes: [String(note._id)] })
        const night = item(dto, "A queda da ponte")
        expect(night.sources.map((source) => source.kind)).toContain("note")
        await command({ type: "edit", item: seen(night), changes: { date: "20/04/2024, quando o Duque confessou a traição" } })
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })
        const again = await run({ materials: [diary], notes: [String(note._id)] })
        expect(JSON.stringify(again)).not.toContain("confessou")
        expect(item(again, "A queda da ponte")).toMatchObject({ id: night.id, edit: { when: { precision: "day", text: "20/04/2024" }, at: Date.UTC(2024, 3, 20, 15) } })
    })

    it("o que já entrou a partir da nota fica, sem mostrar a citação", async () => {
        const { diary } = await library()
        const note = await addNote()
        let dto = await run({ materials: [diary], notes: [String(note._id)] })
        dto = await command({ type: "choose", item: seen(item(dto, "O Duque morreu?")), choice: "b" })
        const told = item(dto, "O Duque sobrevive")
        await approve([told])
        await JournalNotes.updateOne({ _id: note._id }, { $set: { sharedWithMaster: false } })
        dto = await load()
        expect(dto.items.find((row) => row.id === told.id)).toMatchObject({ status: "approved", sources: [], alerts: [] })
        expect(await entry("O Duque sobrevive")).toBeTruthy()
    })
})

describe("da fonte à proposta", () => {
    it("separa sessões, datas, nomes e contradições sem gravar nada na campanha", async () => {
        const { diary, recap } = await library()
        const book = await addMaterial(world.id, "Aventura", BOOK)
        const dto = await run({ materials: [diary, recap, book] })
        expect(dto.run).toMatchObject({ state: "ready", failure: null, gaps: [], missing: 0 })
        expect(calls()).toEqual(["read", "read", "read", "outline", "events", "identities", "relate"])
        expect(ai.generate.mock.calls[0]![0]).toMatchObject({ consumption: { origin: "campaign-history", subject: world.id } })

        const order = dto.sessions.map(({ id }) => effective(dto.items.find((row) => row.id === id)!).title)
        expect(order).toEqual(["Chegada a Ravena", "A queda da ponte", "O amuleto"])
        expect(item(dto, "Chegada a Ravena")).toMatchObject({ certainty: "confirmed", machine: { when: { precision: "day", text: "12/03/2024" } } })
        expect(item(dto, "A queda da ponte")).toMatchObject({ certainty: "inferred", machine: { when: { precision: "unknown", text: "" }, at: null } })
        expect(item(dto, "O amuleto", "session")).toMatchObject({ certainty: "inferred", machine: { when: { precision: "approximate", text: "Verão de 2025" } } })
        const at = dto.sessions.map((row) => row.at)
        expect(at[0]).toBeLessThan(at[1]!)
        expect(at[1]).toBeLessThan(at[2]!)

        // O que a fonte não diz aparece, mas nunca como certo nem no conjunto.
        const dragon = item(dto, "O dragão")
        expect(dragon).toMatchObject({ certainty: "unknown", sources: [] })
        expect(needsAnswer(dragon)).toBe(true)
        expect(isBatchable(dragon, dto.items)).toBe(false)
        // O apelido que a IA afirma vira pergunta.
        const duke = item(dto, "Duque Varn")
        expect(item(dto, "O Duque")).toMatchObject({ target: null, options: [`item:${duke.id}`] })
        expect(item(dto, "O Duque morreu?")).toMatchObject({ kind: "contradiction", choice: null })
        expect(isBatchable(item(dto, "O Duque morre"), dto.items)).toBe(false)
        // O livro só é comparado: nada dele vira acontecimento.
        expect(item(dto, "O Duque morre").machine.book).toMatchObject({ reason: "No livro ele vive até o fim.", sources: [{ kind: "material", materialId: book }] })
        expect(JSON.stringify(dto.items)).not.toContain("Estrahd")
        expect(dto.sources.titles[`material:${diary}`]).toBe("Diário antigo")

        expect(await entries()).toHaveLength(0)
        expect(await plays().countDocuments({})).toBe(0)
        expect(await CampaignPlans.countDocuments({ campaignId: world.id })).toBe(0)
        for (const [channels] of publish.mock.calls) expect(channels).toEqual([expect.stringContaining(U.gm)])
    })

    it("partida e acontecimento que já existem são reconhecidos, não duplicados", async () => {
        const { diary } = await library()
        const { id } = await addEntry({ kind: "event", title: "A ponte cai", body: "A ponte caiu." })
        await JournalEntries.updateOne({ _id: id }, { $set: { happened: true } })
        const played = randomUUID()
        await plays().insertOne({ _id: played, campaignId: world.id, sessionId: null, origin: "manual", title: "Chegada", chapter: "", status: "closed", versions: [], current: null, scenes: {}, clues: {}, recordings: [], operations: [], revision: 1, startedAt: Date.UTC(2024, 2, 12, 23), endedAt: Date.UTC(2024, 2, 13, 2), createdBy: U.gm } as never)
        const dto = await run({ materials: [diary], journal: true, plays: [played] })
        expect(item(dto, "Chegada")).toMatchObject({ kind: "session", status: "known", machine: { play: played } })
        expect(dto.items.some((row) => row.kind === "session" && effective(row).title === "Chegada a Ravena")).toBe(false)
        expect(effective(item(dto, "O grupo chega a Ravena")).session).toBe(item(dto, "Chegada").id)
        expect(item(dto, "A ponte cai").target).toBe(`entry:${id}`)
        await approve([item(dto, "A ponte cai")])
        expect((await entries()).filter((row) => row.kind === "event")).toHaveLength(1)
    })

    it("a sessão de um acontecimento é a dos trechos que ele cita, diga a IA o que disser", async () => {
        const events = ai.answers.events!
        type Told = { title: string; session: string; facts: string[] }
        const told = (change: (rows: Told[], of: (title: string) => Told) => void) => (prompt: string) => {
            const answer = events(prompt) as { events: Told[] }
            change(answer.events, (title) => answer.events.find((row) => row.title === title)!)
            return answer
        }
        ai.answers.events = told((_, of) => {
            of("A ponte cai").session = of("Mira entrega o amuleto").session
        })
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        const bridge = item(dto, "A ponte cai")
        expect(effective(bridge).session).toBe(item(dto, "A queda da ponte").id)
        expect(bridge).toMatchObject({ certainty: "inferred", alerts: ["session"] })
        expect(isBatchable(bridge, dto.items)).toBe(false)
        // O mestre dizer a sessão responde o aviso.
        dto = await command({ type: "edit", item: seen(bridge), changes: { session: item(dto, "O amuleto", "session").id } })
        expect(isBatchable(item(dto, "A ponte cai"), dto.items)).toBe(true)

        await Promise.all([histories().deleteMany({}), historyItems().deleteMany({}), structureStages().deleteMany({})])
        ai.answers.events = told((_, of) => {
            of("A ponte cai").facts.push(...of("O grupo chega a Ravena").facts)
            of("A ponte cai").session = of("Mira entrega o amuleto").session
        })
        dto = await run({ materials: [diary] })
        expect(item(dto, "A ponte cai")).toMatchObject({ certainty: "inferred", alerts: ["session"], machine: { session: null } })
    })

    it("com trechos de duas sessões, o mestre diz em qual foi antes de aprovar, mesmo que a IA tenha indicado uma delas", async () => {
        const events = ai.answers.events!
        ai.answers.events = (prompt) => {
            const answer = events(prompt) as { events: { title: string; facts: string[] }[] }
            answer.events.find((row) => row.title === "A ponte cai")!.facts.push(...answer.events.find((row) => row.title === "O grupo chega a Ravena")!.facts)
            return answer
        }
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        const bridge = item(dto, "A ponte cai")
        expect(bridge).toMatchObject({ alerts: ["session"], machine: { session: null } })
        expect(needsAnswer(bridge)).toBe(true)
        for (const uncertain of [false, true]) expect((await approve([bridge], { uncertain })).result).toMatchObject({ applied: [], left: [{ id: bridge.id, code: "SESSION_UNDECIDED" }] })
        expect(await entries()).toHaveLength(0)
        // Ficar sem sessão também é uma resposta, desde que seja dele.
        dto = await command({ type: "edit", item: seen(bridge), changes: { session: null } })
        expect((await approve([item(dto, "A ponte cai")])).result.applied).toEqual([bridge.id])
        expect(await entry("A ponte cai")).toBeTruthy()
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(0)
    })

    it("se a sessão que o mestre escolheu sai da proposta, a sugerida não é gravada no lugar dela sem ele dizer", async () => {
        const outline = ai.answers.outline!
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        const bridge = item(dto, "A ponte cai")
        await command({ type: "edit", item: seen(bridge), changes: { session: item(dto, "O amuleto", "session").id } })
        ai.answers.outline = (prompt) => {
            const answer = outline(prompt) as { sessions: { title: string }[] }
            return { ...answer, sessions: answer.sessions.filter((row) => row.title !== "O amuleto") }
        }
        await structureStages().deleteMany({})
        // A pendência dura mais de uma rodada.
        for (let round = 0; round < 2; round++) {
            dto = await run({ materials: [diary] })
            const suggested = item(dto, "A queda da ponte").id
            expect(item(dto, "A ponte cai")).toMatchObject({ id: bridge.id, alerts: ["lost-session"], machine: { session: suggested } })
            for (const uncertain of [false, true]) expect((await approve([item(dto, "A ponte cai")], { uncertain })).result).toMatchObject({ applied: [], left: [{ id: bridge.id, code: "SESSION_UNDECIDED" }] })
        }
        expect(await entries()).toHaveLength(0)
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(0)
        const suggested = item(dto, "A queda da ponte").id
        dto = await command({ type: "edit", item: seen(item(dto, "A ponte cai")), changes: { session: suggested } })
        expect((await approve([item(dto, "A ponte cai")])).result).toMatchObject({ applied: [suggested, bridge.id], left: [] })
    })

    it("a escolha de sessão que falta não se perde quando o acontecimento some numa rodada e volta na outra", async () => {
        const [outline, events] = [ai.answers.outline!, ai.answers.events!]
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        const bridge = item(dto, "A ponte cai")
        await command({ type: "edit", item: seen(bridge), changes: { session: item(dto, "O amuleto", "session").id } })
        ai.answers.outline = (prompt) => {
            const answer = outline(prompt) as { sessions: { title: string }[] }
            return { ...answer, sessions: answer.sessions.filter((row) => row.title !== "O amuleto") }
        }
        const without = (title: string | null) => (prompt: string) => ({ events: (events(prompt) as { events: { title: string }[] }).events.filter((row) => row.title !== title) })
        for (const title of [null, "A ponte cai", null]) {
            ai.answers.events = without(title)
            await structureStages().deleteMany({})
            dto = await run({ materials: [diary] })
            expect(item(dto, "A ponte cai")).toMatchObject({ id: bridge.id, edit: null, alerts: title ? ["lost-session", "gone"] : ["lost-session"], machine: { session: item(dto, "A queda da ponte").id } })
            expect((await approve([item(dto, "A ponte cai")])).result).toMatchObject({ applied: [], left: [{ id: bridge.id, code: "SESSION_UNDECIDED" }] })
        }
        expect(await entries()).toHaveLength(0)
        dto = await command({ type: "edit", item: seen(item(dto, "A ponte cai")), changes: { session: null } })
        expect((await approve([item(dto, "A ponte cai")])).result.applied).toEqual([bridge.id])
    })

    it("página que não foi lida vira lacuna, e fonte sem nada jogado diz isso", async () => {
        const { diary } = await library()
        const lost = await addMaterial(world.id, "Digitalizado", "", { category: "history", state: "failed" })
        expect((await run({ materials: [diary, lost] })).run!.gaps).toMatchObject([{ materialId: lost, title: "Digitalizado", parts: 1 }])
        await histories().deleteMany({})
        const book = await addMaterial(world.id, "Aventura", BOOK)
        expect((await run({ materials: [book] })).run).toMatchObject({ state: "failed", failure: expect.stringContaining("já tenha sido jogado") })
    })

    it("queda no meio é retomada sem pagar de novo o que já foi respondido", async () => {
        const { diary } = await library()
        ai.before = (stage) => {
            if (stage === "identities") throw new Error("caiu")
        }
        expect((await run({ materials: [diary] })).run!.state).toBe("running")
        ai.before = null
        const before = calls().length
        holdHistoryWorker(false)
        await histories().updateMany({}, { $set: { next: 0 } })
        expect(await recoverHistories()).toBe(1)
        await vi.waitFor(async () => expect((await load()).run!.state).toBe("ready"))
        expect(calls().slice(before)).toEqual(["identities"])
    })

    it("a estimativa não conta o que já foi lido", async () => {
        const { diary, recap } = await library()
        const first = (await read(api("estimate", "POST", input({ materials: [diary, recap] })))) as HistoryEstimateDto
        await run({ materials: [diary, recap] })
        const again = (await read(api("estimate", "POST", input({ materials: [diary, recap] })))) as HistoryEstimateDto
        expect(first.calls - again.calls).toBe(2)
    })
})

describe("aprovação", () => {
    it("o conjunto leva só o que tem fonte e está decidido; o resto espera", async () => {
        const { diary, recap } = await library()
        await run({ materials: [diary, recap] })
        const { history } = await approve(null)
        for (const title of ["O dragão", "O Duque", "O Duque morre", "O Duque morreu?"]) expect(item(history, title).status).toBe("pending")
        for (const title of ["Chegada a Ravena", "A ponte cai", "Mira", "Duque Varn"]) expect(item(history, title).status).toBe("approved")
    })

    it("vira diário, partidas e ponto atual, tudo só do mestre e com as datas incertas à vista", async () => {
        const { diary, recap } = await library()
        await run({ materials: [diary, recap] })
        const decided = await decide()
        expect(item(decided, "O Duque sobrevive").status).toBe("rejected")
        const { result, history } = await approve(null)
        expect(result.left).toEqual([])
        const events = (await entries()).filter((row) => row.kind === "event")
        expect(events.map((row) => row.draft.title)).toEqual(["O grupo chega a Ravena", "A ponte cai", "O Duque morre", "Mira entrega o amuleto"])
        for (const row of await entries()) expect(row).toMatchObject({ visibility: { mode: "master" }, publication: null })
        expect(events.every((row) => row.happened)).toBe(true)
        const duke = await entry("Duque Varn")
        expect(duke.draft.aliases).toMatchObject([{ name: "O Duque", secret: true }])
        expect((await entry("O Duque morre")).draft.relations).toMatchObject([{ entryId: String(duke._id) }])

        const played = await plays().find({ campaignId: world.id }).sort({ startedAt: 1 }).toArray()
        expect(played.map(({ title, origin, when, analysisId, analyze }) => ({ title, origin, precision: when?.precision, analysisId, analyze }))).toEqual([
            { title: "Chegada a Ravena", origin: "import", precision: "day", analysisId: undefined, analyze: undefined },
            { title: "A queda da ponte", origin: "import", precision: "unknown", analysisId: undefined, analyze: undefined },
            { title: "O amuleto", origin: "import", precision: "approximate", analysisId: undefined, analyze: undefined },
        ])
        expect((await JournalStates.findOne({ campaignId: world.id }).lean())).toMatchObject({ draft: { situation: "O grupo descansa em Ravena.", pendingDecision: "- Quem derrubou a ponte?" }, publication: null })
        expect(history.run!.state).toBe("ready")
        // A auditoria não leva textos.
        expect(JSON.stringify(await AuditLog.find({ collectionName: "HistoricoCampanha" }).lean())).not.toContain("Duque")
    })

    it("sem certeza entra como não confirmado e não conta como acontecido", async () => {
        const { diary } = await library()
        const dto = await run({ materials: [diary] })
        const { history } = await approve([item(dto, "O dragão")], { uncertain: true })
        expect(item(history, "O dragão").applied).toMatchObject({ uncertain: true })
        expect(await entry("O dragão")).toMatchObject({ happened: false, draft: { body: "Não confirmado: Um dragão queimou a cidade." } })
    })

    it("o que foi aprovado conta na comparação com o plano, sem prometer um dia; o não confirmado, não", async () => {
        const { diary, recap } = await library()
        await run({ materials: [diary, recap] })
        const decided = await decide()
        await approve([item(decided, "O dragão")], { uncertain: true })
        await approve(null)
        const { nights } = await loadDivergenceSource(world.id)
        expect(nights.map(({ title, when }) => [title, when?.precision])).toEqual([["Chegada a Ravena", "day"], ["A queda da ponte", "unknown"], ["O amuleto", "approximate"]])
        const told = nights.flatMap((night) => night.outcomes.map((fact) => fact.title))
        expect(told).toContain("A ponte cai")
        expect(told).not.toContain("O dragão")

        await JournalEntries.updateOne({ _id: (await entry("A ponte cai"))._id }, { $set: { happened: false } })
        expect((await loadDivergenceSource(world.id)).nights.flatMap((night) => night.outcomes.map((fact) => fact.title))).not.toContain("A ponte cai")
    })

    it("a mesma operação repetida não grava de novo", async () => {
        const { diary } = await library()
        const dto = await run({ materials: [diary] })
        const operation = randomUUID()
        const mira = [item(dto, "Mira")]
        await approve(mira, {}, { operation }, dto)
        const again = await approve(mira, {}, { operation }, dto)
        expect(again.result).toEqual({ applied: [mira[0]!.id], left: [] })
        expect(await entries()).toHaveLength(1)
    })

    it("texto novo em entrada que os jogadores leem fica em segredo, salvo se o mestre liberar", async () => {
        const { diary } = await library()
        const [mira, duke] = [await addEntry({ title: "Mira", body: "Uma guia.", visibility: party }), await addEntry({ title: "Duque Varn", body: "Um nobre.", visibility: party })]
        const dto = await run({ materials: [diary] })
        await approve([item(dto, "Mira"), item(dto, "Duque Varn")], { share: [duke.id] })
        const [hidden, open] = [(await JournalEntries.findById(mira.id).lean())!, (await JournalEntries.findById(duke.id).lean())!]
        expect(hidden.draft.body).toContain("> [!segredo]\n> Ajuda o grupo.")
        expect(JSON.stringify(hidden.publication)).not.toContain("Ajuda o grupo")
        expect(JSON.stringify(open.publication)).toContain("Senhor de Ravena")
    })

    it("o jogador não recebe nada do que foi reconstruído, nem pelo Diário nem por aviso", async () => {
        const { diary, recap } = await library()
        const mira = await addEntry({ title: "Mira", body: "Uma guia.", visibility: party })
        await run({ materials: [diary, recap] })
        await decide()
        publish.mockClear()
        expect((await approve(null)).result.left).toEqual([])
        const sent = publish.mock.calls as [string[], string, Record<string, unknown>][]

        const created = (await entries()).filter((row) => String(row._id) !== mira.id)
        expect(created.map((row) => row.draft.title)).toEqual(expect.arrayContaining(["A ponte cai", "O Duque morre", "Duque Varn"]))
        const nights = await plays().find({ campaignId: world.id }).toArray()
        expect(nights).toHaveLength(3)
        const open = async (as: string) => {
            const paths = ["summary", "entries", "chronology", "gallery", "state", ...["Ravena", "ponte", "Duque", "amuleto"].flatMap((q) => [`search?q=${q}`, `mentions?q=${q}`]), `entries/${mira.id}`]
            return (await Promise.all(paths.map(async (path) => JSON.stringify(await read(journal(path, "GET", undefined, { as })))))).join("\n")
        }
        const secrets = ["Ajuda o grupo", "O grupo descansa em Ravena", "Quem derrubou a ponte", ...created.flatMap((row) => [String(row._id), row.draft.title, row.draft.body])]
        const master = await open(U.gm)
        for (const row of created) expect(master).toContain(row.draft.title)
        for (const secret of secrets.slice(0, 3)) expect(master).toContain(secret)
        for (const player of [U.A, U.B]) {
            const text = await open(player)
            expect(text).toContain("Uma guia.")
            for (const secret of [...secrets, ...nights.flatMap((night) => [night._id, night.title])]) expect(text, secret).not.toContain(secret)
            for (const row of created) await read(journal(`entries/${String(row._id)}`, "GET", undefined, { as: player }), 404)
        }

        expect(sent.some(([channels]) => channels.some((channel) => channel.includes(U.gm)))).toBe(true)
        for (const [channels, , payload] of sent) {
            // Quem já lia a Mira só é avisado de que o Diário mudou.
            if (channels.some((channel) => !channel.includes(U.gm))) expect(payload).toEqual({ campaignId: world.id })
            expect(JSON.stringify(payload)).not.toMatch(/Mira|Duque|Ravena|ponte|amuleto/)
        }
    })

    it("entrada editada em outra janela para só aquele item", async () => {
        const { diary } = await library()
        const mira = await addEntry({ title: "Mira", body: "Uma guia." })
        const dto = await run({ materials: [diary] })
        await editEntry(mira.id, mira.revision, { title: "Mira", body: "Uma guia do rio." })
        const { result } = await approve([item(dto, "Mira"), item(dto, "Duque Varn")], {}, {}, dto)
        expect(result.applied).toEqual([item(dto, "Duque Varn").id])
        expect(result.left).toMatchObject([{ id: item(dto, "Mira").id, code: "REVISION_CONFLICT" }])
        expect((await JournalEntries.findById(mira.id).lean())!.draft.body).toBe("Uma guia do rio.")
    })

    it("entrada com o máximo de fontes não perde nenhuma: o item espera, com o motivo", async () => {
        const { diary } = await library()
        const { id } = await addEntry({ kind: "event", title: "A ponte cai", body: "A ponte caiu." })
        const sources = Array.from({ length: 12 }, (_, at) => ({ kind: "recording", recordingId: randomUUID(), at, lineId: null }))
        await JournalEntries.updateOne({ _id: id }, { $set: { happened: true, "draft.sources": sources } })
        const dto = await run({ materials: [diary] })
        const bridge = item(dto, "A ponte cai")
        const { result } = await approve([bridge, item(dto, "Mira")])
        expect(result.left).toMatchObject([{ id: bridge.id, code: "SOURCES_FULL", reason: expect.stringContaining("12 fontes") }])
        expect(result.applied).toContain(item(dto, "Mira").id)
        expect((await JournalEntries.findById(id).lean())!.draft).toMatchObject({ body: "A ponte caiu.", sources })
    })

    it("sessão com item do plano que mudou ou sumiu não vira partida sem o vínculo; o resto entra", async () => {
        await planOf([
            { type: "add", id: CRIPTA, kind: "chapter", parentId: null, index: null, changes: { title: "Capítulo da cripta" } },
            { type: "add", id: NOITE, kind: "session", parentId: CRIPTA, index: null, changes: { title: "Noite da cripta" } },
        ])
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        dto = await command({ type: "edit", item: seen(item(dto, "Chegada a Ravena")), changes: { node: NOITE } })
        await read(plan("commands", "POST", { commands: [{ type: "remove", id: NOITE }] }, { rev: dto.plan.revision }))
        const night = item(dto, "Chegada a Ravena")
        const { result } = await approve([night, item(dto, "Mira")], {}, {}, dto)
        expect(result).toMatchObject({ applied: [item(dto, "Mira").id], left: [{ id: night.id, code: "REVISION_CONFLICT" }] })
        expect((await approve([night])).result.left).toMatchObject([{ id: night.id, code: "PLAN_ITEM_MISSING" }])
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(0)
        dto = await command({ type: "edit", item: seen(night), changes: { node: null } })
        expect((await approve([item(dto, "Chegada a Ravena")])).result.left).toEqual([])
    })

    it("item do plano removido em outra janela no meio da aprovação não ganha partida, mesmo com o plano já guardado", async () => {
        await planOf([
            { type: "add", id: CRIPTA, kind: "chapter", parentId: null, index: null, changes: { title: "Capítulo da cripta" } },
            { type: "add", id: NOITE, kind: "session", parentId: CRIPTA, index: null, changes: { title: "Noite da cripta" } },
        ])
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        dto = await command({ type: "edit", item: seen(item(dto, "Chegada a Ravena")), changes: { node: NOITE } })
        // A versão igual já existe: guardar a cópia do plano não grava nada nele.
        await read(plan("versions", "POST", { kind: "manual", name: "Antes" }, { rev: dto.plan.revision }), 201)
        dto = await load()
        const night = item(dto, "Chegada a Ravena")
        const { revision } = dto.plan
        window2.act = () => read(plan("commands", "POST", { commands: [{ type: "remove", id: NOITE }] }, { rev: revision }))
        const { result } = await approve([night], {}, {}, dto)
        expect(window2.act).toBeNull()
        expect(result).toMatchObject({ applied: [], left: [{ id: night.id, code: "REVISION_CONFLICT" }] })
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(0)
    })

    it("liga o plano ao que aconteceu, guarda o original e não reescreve o que estava planejado", async () => {
        await planOf([
            { type: "add", id: CRIPTA, kind: "chapter", parentId: null, index: null, changes: { title: "Capítulo da cripta" } },
            { type: "add", id: PONTE, kind: "milestone", parentId: CRIPTA, index: null, changes: { title: "Travessia da ponte", summary: "O grupo atravessa em paz." } },
            { type: "add", id: NOITE, kind: "session", parentId: CRIPTA, index: null, changes: { title: "Noite da cripta", summary: "Descer aos túmulos." } },
        ])
        const { diary } = await library()
        await run({ materials: [diary] })
        await approve(null)
        const now = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        expect(now.nodes.find((node) => node.id === PONTE)).toMatchObject({ summary: "O grupo atravessa em paz.", entryId: String((await entry("A ponte cai"))._id) })
        expect(now.currentNodeId).toBe(CRIPTA)
        const original = (await CampaignPlanVersions.findOne({ campaignId: world.id, kind: "original" }).lean())!
        expect((original.content as PlanContent).nodes.find((node) => node.id === PONTE)!.entryId).toBeNull()

        const dto = await load()
        await read(api("future", "POST", {}, { rev: dto.run!.revision }))
        await work()
        const next = (await load()).items.find((row) => row.kind === "next")!
        expect(effective(next)).toMatchObject({ title: "Noite da cripta", node: NOITE, text: "O Duque não está mais lá.", next: null })
    })
})

describe("nova rodada", () => {
    it("com as mesmas fontes não paga leituras, não duplica e respeita o que foi decidido", async () => {
        const { diary, recap } = await library()
        await run({ materials: [diary, recap] })
        await decide()
        let dto = await load()
        await command({ type: "status", items: [seen(item(dto, "O dragão"))], status: "rejected" })
        await approve(null)
        const count = (await entries()).length
        ai.generate.mockClear()
        dto = await run({ materials: [diary, recap] })
        expect(calls()).not.toContain("read")
        expect(dto.items.filter((row) => row.status === "pending").map((row) => effective(row).title)).toEqual([])
        expect(item(dto, "O dragão").status).toBe("rejected")
        expect(dto.items.filter((row) => row.update)).toEqual([])
        expect(await entries()).toHaveLength(count)
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(3)
    })

    it("não lê como fonte o que ela mesma escreveu, só o que o mestre acrescentou", async () => {
        const { diary } = await library()
        await run({ materials: [diary] })
        await approve(null)
        const imported = (await plays().find({ campaignId: world.id }).toArray()).map((play) => play._id)
        ai.generate.mockClear()
        let dto = await run({ materials: [diary], journal: true, plays: imported })
        expect(calls()).not.toContain("read")
        expect(dto.items.filter((row) => row.update)).toEqual([])
        const bridge = await entry("A ponte cai")
        await editEntry(String(bridge._id), bridge.revision, { kind: "event", title: "A ponte cai", body: `${bridge.draft.body}\n\nUm sino tocou.`, happened: true, timeline: bridge.draft.timeline, relations: bridge.draft.relations, sources: bridge.draft.sources })
        dto = await run({ materials: [diary], journal: true })
        expect(promptsOf("read")).toHaveLength(1)
        expect(promptsOf("read")[0]).toContain("Um sino tocou.")
        expect(promptsOf("read")[0]).not.toContain("durante a fuga")
        expect(dto.run!.state).toBe("ready")
    })

    it("fonte com outra versão vira atualização sugerida, e aceitar troca só o que foi importado", async () => {
        const { diary } = await library()
        await run({ materials: [diary] })
        await approve(null)
        const bridge = await entry("A ponte cai")
        await editEntry(String(bridge._id), bridge.revision, { kind: "event", title: "A ponte cai", body: `${bridge.draft.body}\n\nNota minha.`, happened: true, timeline: bridge.draft.timeline, relations: bridge.draft.relations, sources: bridge.draft.sources })
        await addVersion(world.id, diary, DIARY.replace("a ponte de Ravena caiu durante a fuga", "a ponte de Ravena caiu ao amanhecer"))
        const read1 = ai.answers.read!
        ai.answers.read = (prompt) => JSON.parse(JSON.stringify(read1(prompt)).replace("caiu durante a fuga", "caiu ao amanhecer")) as unknown
        const events = ai.answers.events!
        ai.answers.events = (prompt) => JSON.parse(JSON.stringify(events(prompt)).replace("A ponte caiu durante a fuga.", "A ponte caiu ao amanhecer.")) as unknown
        let dto = await run({ materials: [diary] })
        expect(item(dto, "A ponte cai").update!.machine.text).toBe("A ponte caiu ao amanhecer.")
        const { result } = await approve([item(dto, "A ponte cai")])
        expect(result.left).toEqual([])
        expect((await JournalEntries.findById(bridge._id).lean())!.draft.body).toBe("A ponte caiu ao amanhecer.\n\nNota minha.")
        dto = await load()
        expect(item(dto, "A ponte cai").update).toBeNull()
    })
})

describe("decisões", () => {
    it("move sessões, corrige a data como o mestre escreve e recusa a revisão antiga", async () => {
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        const old = item(dto, "A queda da ponte")
        dto = await command({ type: "move", item: seen(old), after: item(dto, "O amuleto", "session").id })
        expect(dto.sessions.at(-1)!.id).toBe(old.id)
        expect((await command({ type: "move", item: seen(old), after: null }, 409)).code).toBe("REVISION_CONFLICT")
        dto = await command({ type: "edit", item: seen(item(dto, "A queda da ponte")), changes: { date: "20/04/2024" } })
        expect(effective(item(dto, "A queda da ponte"))).toMatchObject({ when: { precision: "day" } })
        expect(dto.sessions[1]!.id).toBe(old.id)
        await command({ type: "move", item: seen(item(dto, "A queda da ponte")), after: null }, 409)
        await command({ type: "edit", item: seen(item(dto, "Mira")), changes: { date: "2024" } }, 400)
    })

    it("mudar de ideia numa contradição traz o outro lado de volta; sem saber, os dois entram como não confirmados", async () => {
        const { diary, recap } = await library()
        let dto = await run({ materials: [diary, recap] })
        dto = await command({ type: "choose", item: seen(item(dto, "O Duque morreu?")), choice: "b" })
        expect(item(dto, "O Duque morre").status).toBe("rejected")
        dto = await command({ type: "choose", item: seen(item(dto, "O Duque morreu?")), choice: "unsure" })
        expect(item(dto, "O Duque morre").status).toBe("pending")
        const { history } = await approve([item(dto, "O Duque morre"), item(dto, "O Duque sobrevive")])
        expect(item(history, "O Duque morre").applied).toMatchObject({ uncertain: true })
        expect(await entry("O Duque sobrevive")).toMatchObject({ happened: false })
    })
})

describe("lado rejeitado de uma contradição", () => {
    it("não volta nem é aprovado enquanto a resposta não mudar", async () => {
        const { diary, recap } = await library()
        await run({ materials: [diary, recap] })
        const decided = await decide()
        const lost = item(decided, "O Duque sobrevive")
        expect((await command({ type: "status", items: [seen(lost)], status: "pending" }, 409)).code).toBe("CONTRADICTION")
        // Reaberto antes desta regra: a aprovação também confere.
        await historyItems().updateOne({ campaignId: world.id, _id: lost.id }, { $set: { status: "pending" } })
        const dto = await load()
        expect(isBatchable(item(dto, "O Duque sobrevive"), dto.items)).toBe(false)
        expect((await approve([item(dto, "O Duque sobrevive")])).result).toMatchObject({ left: [{ id: lost.id, code: "CONTRADICTION" }] })
        await approve([item(dto, "O Duque sobrevive")], { batch: true })
        expect(await entry("O Duque sobrevive")).toBeUndefined()
    })
})

describe("retirada", () => {
    it("desfazer a importação tira tudo o que ela pôs, inclusive o ponto atual", async () => {
        await planOf([{ type: "add", id: CRIPTA, kind: "chapter", parentId: null, index: null, changes: { title: "Capítulo da cripta" } }])
        const duke = await addEntry({ title: "Duque Varn", body: "Um nobre." })
        const { diary } = await library()
        await run({ materials: [diary] })
        const operation = randomUUID()
        await approve(null, {}, { operation })
        const { result, history } = await withdraw({ batch: operation })
        expect(result.kept).toEqual([])
        expect(await entries()).toMatchObject([{ draft: { title: "Duque Varn", body: "Um nobre.", aliases: [] } }])
        expect(String((await entries())[0]!._id)).toBe(duke.id)
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(0)
        expect((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.currentNodeId).toBeNull()
        expect((await JournalStates.findOne({ campaignId: world.id }).lean())!.draft.situation).toBe("")
        expect(history.items.some((row) => row.applied)).toBe(false)
        await withdraw({ batch: operation }, 404)
    })

    it("o que o mestre mudou depois fica e é listado", async () => {
        const { diary } = await library()
        await run({ materials: [diary] })
        const operation = randomUUID()
        await approve(null, {}, { operation })
        const mira = await entry("Mira")
        await editEntry(String(mira._id), mira.revision, { title: "Mira", body: "Traidora." })
        await plays().updateOne({ campaignId: world.id, title: "O amuleto" }, { $inc: { revision: 1 } })
        const { result } = await withdraw({ batch: operation })
        expect(result.kept.map(({ title, whole }) => [title, whole])).toEqual(expect.arrayContaining([["Mira", false], ["O amuleto", true]]))
        expect(await entries()).toMatchObject([{ draft: { title: "Mira", body: "Traidora." } }])
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(1)
    })
})

describe("retirada com mudanças em outra janela", () => {
    it("o que foi aprovado de novo enquanto a importação era desfeita fica", async () => {
        const { diary } = await library()
        await run({ materials: [diary] })
        const operation = randomUUID()
        const { history } = await approve(null, {}, { operation })
        const mira = item(history, "Mira")
        const newer = randomUUID()
        // O primeiro aviso sai depois do primeiro item: é quando a outra janela grava.
        let raced = false
        publish.mockImplementation(async () => {
            if (raced) return
            raced = true
            await historyItems().updateOne({ campaignId: world.id, _id: mira.id }, { $set: { "applied.batch": newer }, $inc: { revision: 1 } })
        })
        const { result } = await withdraw({ batch: operation })
        publish.mockReset()
        expect(raced).toBe(true)
        expect(result.kept).toMatchObject([{ id: mira.id, title: "Mira", whole: true }])
        expect(result.withdrawn).not.toContain(mira.id)
        expect(item(await load(), "Mira").applied).toMatchObject({ batch: newer })
        expect(await entry("Mira")).toBeTruthy()
    })
})

describe("próxima preparação", () => {
    it("quando as fontes não dizem onde o grupo está, o mestre escreve antes de confirmar", async () => {
        const outline = ai.answers.outline!
        ai.answers.outline = (prompt) => ({ ...(outline(prompt) as object), point: null })
        const { diary } = await library()
        const dto = await run({ materials: [diary] })
        const point = item(dto, "Onde o grupo está")
        expect(point).toMatchObject({ kind: "point", certainty: "unknown", sources: [] })
        const { result } = await approve([point])
        expect(result).toMatchObject({ applied: [], left: [{ id: point.id, reason: "Escreva onde o grupo está antes de confirmar." }] })
        const edited = await command({ type: "edit", item: seen(point), changes: { text: "O grupo está na cripta." } })
        expect((await approve([item(edited, "Onde o grupo está")])).result.left).toEqual([])
        expect(await JournalStates.findOne({ campaignId: world.id }).lean()).toMatchObject({ draft: { situation: "O grupo está na cripta." } })
    })

    it("só depois do ponto atual; sem plano, propõe capítulos em linhas gerais e uma sessão, e sai inteira", async () => {
        const { diary } = await library()
        const dto = await run({ materials: [diary] })
        expect((await read(api("future", "POST", {}, { rev: dto.run!.revision }), 409)).code).toBe("POINT_REQUIRED")
        await approve([item(dto, "Ravena, depois da queda")])
        await read(api("future", "POST", {}, { rev: dto.run!.revision }))
        await work()
        const next = item(await load(), "Os escombros")
        expect(next).toMatchObject({ kind: "next", certainty: "inferred" })
        const { history } = await approve([next])
        const nodes = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes
        expect(nodes.map(({ kind, title, status }) => [kind, title, status])).toEqual([["chapter", "Quem derrubou a ponte", "suggested"], ["session", "Os escombros", "suggested"]])
        await withdraw({ item: seen(item(history, "Os escombros")) })
        expect((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes).toEqual([])
    })

    it("item sugerido que o plano passou a usar fica, com o que aponta para ele", async () => {
        const suggest = async () => {
            await read(api("future", "POST", {}, { rev: (await load()).run!.revision }))
            await work()
            return approve([item(await load(), "Os escombros")])
        }
        const { diary } = await library()
        await approve([item(await run({ materials: [diary] }), "Ravena, depois da queda")])
        const { history } = await suggest()
        const now = async () => (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        const { nodes, revision } = await now()
        const night = nodes.find((node) => node.kind === "session")!.id
        const extra = { requires: [{ mode: "all", nodeIds: [night] }] }
        const mine = randomUUID()
        await read(plan("commands", "POST", { commands: [{ type: "add", id: mine, kind: "chapter", parentId: null, index: null, changes: { title: "Meu capítulo" } }, { type: "add", id: PONTE, kind: "milestone", parentId: mine, index: null, changes: { title: "Travessia", ...extra } }, { type: "connect", path: { id: CRIPTA, from: night, to: PONTE, label: "" } }] }, { rev: revision }))
        const { result } = await withdraw({ item: seen(item(history, "Os escombros")) })
        expect(result.kept.map((row) => row.reason)).toEqual(expect.arrayContaining([expect.stringContaining("“Os escombros” foi mudado ou usado depois")]))
        const kept = await now()
        expect(kept.nodes.map((node) => node.id)).toContain(night)
        expect(kept.nodes.find((node) => node.id === PONTE)).toMatchObject(extra)
        expect(kept.paths).toHaveLength(1)
    })

    it("sessão sugerida que está sendo preparada para jogar fica, mesmo sem roteiro ainda", async () => {
        const { diary } = await library()
        await approve([item(await run({ materials: [diary] }), "Ravena, depois da queda")])
        await read(api("future", "POST", {}, { rev: (await load()).run!.revision }))
        await work()
        const { history } = await approve([item(await load(), "Os escombros")])
        const night = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes.find((node) => node.kind === "session")!.id
        await readyRuns().insertOne({ _id: night, campaignId: world.id } as never)

        const { result } = await withdraw({ item: seen(item(history, "Os escombros")) })
        expect(result.kept.map((row) => row.reason)).toEqual(expect.arrayContaining([expect.stringContaining("“Os escombros” foi mudado ou usado depois")]))
        expect((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes.map((node) => node.id)).toContain(night)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(fresh)
    const begin = async () => {
        const { diary } = await library()
        await read(api("start", "POST", input({ materials: [diary] }), { rev: 0 }))
    }
    const long = () => ({ round: 1, at: Date.now() - 600_000 })
    const spent = () => preparation("operation_duration_seconds_sum", "history.run")[""] ?? 0

    it("a rodada conta uma vez, com a espera separada da execução", async () => {
        await begin()
        await work()
        await work()
        expect(results("history.run")).toEqual({ ok: 1 })
        expect(preparation("wait_seconds_count")).toEqual({ "history.run": 1 })
        expect(preparation("operation_duration_seconds_count", "history.run")).toEqual({ "": 1 })
        expect(preparation("resumes_total")).toEqual({})
    })

    it("a que caiu no meio é retomada e tem um só desfecho, contado desde o início", async () => {
        await begin()
        await histories().updateMany({}, { $set: { claim: "morto", until: Date.now() - 1, metered: long() } })
        await work()
        expect(results("history.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "history.run/interrupted": 1 })
        expect(spent()).toBeGreaterThanOrEqual(600)
    })

    it("só a última tentativa é falha, e continuar depois dela é outra medição", async () => {
        ai.before = () => {
            throw new Error("503")
        }
        await begin()
        await work()
        expect(results("history.run")).toEqual({})
        for (let i = 0; i < 8; i++) await work()
        expect((await load()).run!.state).toBe("failed")
        expect(results("history.run")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "history.run/provider": 1 })

        ai.before = null
        await histories().updateMany({}, { $set: { metered: long() } })
        await read(api("retry", "POST", {}, { rev: (await load()).run!.revision }))
        await work()
        expect(results("history.run")).toEqual({ error: 1, ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "history.run/automatic": 1, "history.run/master": 1 })
        expect(preparation("requests_total")).toEqual({ "history.run/one": 1 })
        expect(spent()).toBeLessThan(600)
    })

    it("parar no meio encerra a rodada uma vez, e o que chega depois não conta", async () => {
        ai.before = async () => {
            ai.before = null
            for (let i = 0; i < 2; i++) await read(api("cancel", "POST", {}))
        }
        await begin()
        await work()
        await work()
        expect(results("history.run")).toEqual({ cancelled: 1 })
    })

    it("aprovar e desfazer contam uma vez por pedido, com o que entrou de fato", async () => {
        const { diary } = await library()
        const dto = await run({ materials: [diary] })
        const operation = randomUUID()
        const chosen = [item(dto, "Mira"), item(dto, "Duque Varn")]
        for (let i = 0; i < 2; i++) await approve(chosen, {}, { operation }, dto)
        expect(results("history.apply")).toEqual({ ok: 1 })
        expect(preparation("items_total")).toEqual({ "history/created": 2 })
        expect(preparation("suggestions_total")).toEqual({ "history/accepted": 2 })
        // Os mesmos itens, em outro pedido e com a revisão de antes.
        await approve(chosen, {}, {}, dto)
        expect(results("history.apply")).toEqual({ ok: 1, conflict: 1 })

        await withdraw({ batch: operation })
        await withdraw({ batch: operation }, 404)
        expect(results("history.withdraw")).toEqual({ ok: 1 })
        expect(preparation("items_total")).toEqual({ "history/created": 2 })
    })

    it("ajustar e recusar são decisões diferentes, e recusar de novo não conta", async () => {
        const { diary } = await library()
        let dto = await run({ materials: [diary] })
        dto = await command({ type: "edit", item: seen(item(dto, "Mira")), changes: { text: "Do meu jeito." } })
        await approve([item(dto, "Mira")], {}, {}, dto)
        for (let i = 0; i < 2; i++) dto = await command({ type: "status", items: [seen(item(await load(), "O dragão"))], status: "rejected" })
        expect(preparation("suggestions_total")).toEqual({ "history/adjusted": 1, "history/discarded": 1 })
    })

    it("desligada, nada é gravado para ela; ligada, nenhum texto sai", async () => {
        telemetry.configure({ enabled: false })
        await begin()
        await work()
        const doc = (await histories().findOne({}))!
        expect([doc.state, doc.metered]).toEqual(["ready", undefined])
        expect(telemetry.render()).not.toContain("dndicas_preparation")
        fresh()
        const dto = await load()
        await approve([item(dto, "Mira")], {}, {}, dto)
        expect(telemetry.render()).not.toMatch(new RegExp(`Mira|Duque|Ravena|Diário|${world.id}|${U.gm}`))
    })
})
