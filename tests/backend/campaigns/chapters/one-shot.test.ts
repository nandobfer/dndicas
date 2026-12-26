import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { loadCampaignStructurer } from "@/features/ai/server/campaign-structurer"
import type { ChapterDto, ChaptersDto } from "@/features/campaigns/chapters/dto"
import { lackingParts, timedParts } from "@/features/campaigns/chapters/timing"
import { budgetOf, fitOf } from "@/features/campaigns/format/budget"
import { EMPTY_DEFAULTS, type CampaignDefaults } from "@/features/campaigns/format/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { chapterParts, chapterPreps } from "@/features/campaigns/models/chapters"
import { CampaignPlans, type CampaignPlanDoc } from "@/features/campaigns/models/plan"
import { sessionBlocks } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { chaptersRoute } from "@/features/campaigns/server/chapters/route"
import { holdChapterWorker } from "@/features/campaigns/server/chapters/wake"
import { buildContext } from "@/features/campaigns/server/session-prep/context"
import { sweepChapters } from "@/features/campaigns/server/chapters/worker"
import { fresh, preparation } from "../../telemetry/signals"
import { add, P, plan } from "../plan/build"
import { part } from "../structure/mocks"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { publish, state, U } from "../world/mocks"
import { ai, block, calls, promptsOf, resetChapters, story } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

const text = (value: string) => [part(value, [], true)]
/** Porta (decisão), guardião, saque opcional, duque (clímax) e a saída (conclusão). */
const TIMES: Record<string, { minutes: number; required: boolean; beat: string | null; stop: number }> = {
    "A porta selada": { minutes: 60, required: true, beat: "opening", stop: 1 },
    "O guardião": { minutes: 60, required: true, beat: "decision", stop: 3 },
    "O tesouro": { minutes: 45, required: false, beat: null, stop: 1 },
    "O duque desperta": { minutes: 60, required: true, beat: "climax", stop: 0 },
    "A saída": { minutes: 20, required: true, beat: "conclusion", stop: 3 },
}
const oneShot = () => {
    ai.answers = {
        ...ai.answers,
        situations: (prompt) => ({
            ...(story.situations!(prompt) as object),
            situations: Object.keys(TIMES).map((title, i, all) => ({ is: null, title, text: text(`${title}.`), ways: [], after: i && title !== "O duque desperta" ? [all[i - 1]!] : i ? ["O guardião"] : [] })),
            together: text("Todos acordaram trancados na mesma cripta."),
            spotlights: [{ is: null, title: "Combate", text: text("Segurar os guardas.") }],
        }),
        routes: () => ({ milestones: [], success: text("O duque descansa."), partial: text("O duque dorme, mas a espada se perde."), failure: text("O duque toma a vila."), future: [], impacts: [] }),
        minutes: (prompt) => ({
            units: block(prompt, "itens").split("\n").flatMap((row) => {
                const title = Object.keys(TIMES).find((name) => row.includes(`| ${name}`))
                return title ? [{ code: row.split(" | ")[0], ...TIMES[title]! }] : []
            }),
        }),
    }
}

setupWorld()
beforeEach(async () => {
    resetChapters()
    oneShot()
    holdChapterWorker(true)
    await Promise.all([chapterPreps().deleteMany({}), chapterParts().deleteMany({}), structureStages().deleteMany({}), sessionBlocks().deleteMany({}), AuditLog.deleteMany({}), CampaignPlans.deleteMany({})])
})

const api = caller("chapters", chaptersRoute as unknown as Handler)
const CRYPT = P("A cripta")
const load = () => read(api(CRYPT)) as Promise<ChapterDto>
const list = () => read(api("")) as Promise<ChaptersDto>
const seed = (...commands: PlanCommand[]) => CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), ...commands), revision: 1, editedAt: new Date(), updatedBy: U.gm })
const format = (defaults: Partial<CampaignDefaults>, kind = "one_shot") => CampaignModel.updateOne({ _id: world.id }, { $set: { format: kind, defaults: { ...EMPTY_DEFAULTS, ...defaults } } })
const input = async (over: Record<string, unknown> = {}) => ({ chapters: [{ id: CRYPT, revision: (await list()).runs[0]?.revision ?? 0, scopes: null }], minutes: 180, pace: "normal", freedom: "balanced", guidance: "", ...over })
const work = async () => {
    await chapterPreps().updateMany({}, { $set: { next: 0 } })
    await sweepChapters({ schedule: false })
}
const run = async (over: Record<string, unknown> = {}) => {
    await read(api("start", "POST", await input(over)), 202)
    await work()
    return load()
}
const command = async (body: unknown, status = 200) => read(api(`${CRYPT}/commands`, "POST", body, { rev: (await load()).run.revision }), status) as Promise<ChapterDto & { code: string; error: string }>
const divisions = (dto: ChapterDto) => dto.options.map((option) => option.sessions.map((session) => session.covers.map((id) => dto.units.find((unit) => unit.id === id)!.title)))
const chosen = (dto: ChapterDto) => divisions(dto)[dto.options.findIndex((option) => option.id === dto.chosen)]!
const item = (dto: ChapterDto, title: string) => dto.parts.find((row) => row.content.title === title)!
const fit = (dto: ChapterDto) => fitOf(timedParts(dto.units, dto.parts, dto.config.pace), dto.oneShot!.total)
const defaults = async () => (await CampaignModel.findById(world.id).lean())!.defaults

describe("o capítulo no tempo da one-shot", () => {
    it("traz abertura, motivo para agir juntos, chance de cada um, decisão, clímax e os três desfechos na quantidade de sessões prevista", async () => {
        await seed()
        await format({ sessions: 1, minutes: 180, players: 4, level: 3 })
        const dto = await run({ minutes: 240 })
        const [prompt] = promptsOf("situations")
        expect(block(prompt!, "mesa")).toBe("Sessões deste capítulo: 1.\nDuração da sessão: 240 minutos, sendo 25 de folga. Restam 215 minutos de conteúdo por sessão e 215 no capítulo inteiro.\nEste capítulo é a aventura inteira.")
        expect(prompt).toContain("4 personagens previstos, nível 3. As fichas ainda não existem.")
        // A leitura e as fichas não mudam com o tempo.
        for (const stage of ["read", "cast"] as const) for (const text of promptsOf(stage)) expect(text).not.toContain("<mesa>")
        expect(new Set(dto.parts.map((row) => row.section))).toEqual(expect.toSatisfy((found: Set<string>) => ["opening", "together", "spotlight", "success", "partial", "failure"].every((section) => found.has(section))))
        expect(lackingParts(dto.parts, dto.ends)).toEqual({ beats: [], outcomes: [] })
        expect(dto.oneShot).toMatchObject({ sessions: 1, session: 215, total: 215 })
        expect(fit(dto)).toMatchObject({ fit: "fits", required: 200, optional: 45 })
        expect(chosen(dto)).toHaveLength(1)
        // O tempo confirmado aqui vira o previsto; o resto dele fica.
        expect(await defaults()).toMatchObject({ sessions: 1, minutes: 240, players: 4, level: 3 })
    })

    it("com duas sessões, a primeira para num ponto da história e a última encerra", async () => {
        await seed()
        await format({ sessions: 2, minutes: 120 })
        const dto = await run({ minutes: 120, sessions: 2 })
        expect(chosen(dto)).toEqual([["A porta selada", "O guardião"], expect.arrayContaining(["O duque desperta", "A saída"])])
        const names = ai.generate.mock.calls.find(([call]) => call.instructions.includes("Dê título e resumo"))![0].instructions
        expect(names).toContain("pausa da história")
        expect(names).toContain("encerra a aventura, sem deixar nada essencial")
    })

    it("mudar o tempo refaz as divisões sem a IA, guarda a do mestre e atualiza o previsto", async () => {
        await seed()
        await format({ sessions: 1, minutes: 240 })
        const first = await run({ minutes: 240, sessions: 1 })
        await command({ type: "session-split", id: first.options.find((row) => row.id === first.chosen)!.sessions[0]!.id, at: 2 })
        ai.generate.mockClear()
        publish.mockClear()
        const dto = await command({ type: "pacing", minutes: 120, pace: "normal", sessions: 2 })
        expect(dto.oneShot).toMatchObject({ sessions: 2, session: 110, total: 220 })
        expect(dto.options.filter((row) => row.origin === "mine")).toHaveLength(1)
        expect(dto.chosen).toBe(dto.options.find((row) => row.origin === "mine")!.id)
        expect(await defaults()).toMatchObject({ sessions: 2, minutes: 120 })
        expect(publish).toHaveBeenCalled()
        expect(JSON.stringify(publish.mock.calls)).not.toMatch(/120|cripta|duque/)
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("minutos e prioridade são do mestre, mas o que a história exige não vira opcional", async () => {
        await seed()
        await format({ sessions: 1, minutes: 180 })
        const dto = await run()
        expect(fit(dto)).toMatchObject({ fit: "over", over: 200 - budgetOf({ sessions: 1, minutes: 180 }).total! })
        const edit = (title: string, changes: object, status = 200) => command({ type: "edit", id: item(dto, title).id, changes }, status)
        expect((await edit("O duque desperta", { required: false }, 409)).error).toContain("Clímax")
        expect((await edit("A porta selada", { required: false }, 409)).code).toBe("INVALID_STATE")
        const after = await edit("O guardião", { minutes: 15 })
        expect(fit(after).required).toBe(155)
        expect(fit(await edit("O tesouro", { required: true })).required).toBe(200)
    })

    it("cada capítulo recebe o que os outros deixaram, e só o último precisa encerrar", async () => {
        await seed(add("A vila", "chapter"))
        await format({ sessions: 2, minutes: 180 })
        const dto = await run({ sessions: 2 })
        expect(dto.oneShot).toMatchObject({ sessions: 1, session: 160, total: 160 })
        expect(dto.ends).toEqual({ first: true, last: false })
        expect(block(promptsOf("situations")[0]!, "mesa")).toContain("a aventura começa aqui e termina em outro")
    })

    it("trocar só o ritmo não devolve o tempo antigo ao previsto; mudar uma parte do tempo confirma só ela", async () => {
        await seed()
        await format({ sessions: 1, minutes: 240 })
        await run({ minutes: 240, sessions: 1 })
        const pacing = async () => (await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>())!.pacing
        const settings = async () => {
            await format({ sessions: 2, minutes: 120 })
            await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { pacing: { minutes: 120, pace: "normal" } } })
        }
        await settings()
        for (const minutes of [{}, { minutes: 240 }]) {
            const calm = await command({ type: "pacing", pace: "calm", ...minutes })
            // A preparação segue com o tempo dela, no ritmo novo.
            expect(calm.config).toMatchObject({ minutes: 240, pace: "calm" })
            expect(calm.oneShot).toMatchObject({ sessions: 1, session: 215 })
            expect(await defaults()).toMatchObject({ sessions: 2, minutes: 120 })
            expect(await pacing()).toEqual({ minutes: 120, pace: "calm" })
        }
        await command({ type: "pacing", pace: "calm", sessions: 3 })
        expect(await defaults()).toMatchObject({ sessions: 3, minutes: 120 })
        await settings()
        await command({ type: "pacing", pace: "calm", minutes: 180 })
        expect(await defaults()).toMatchObject({ sessions: 2, minutes: 180 })
        expect(await pacing()).toEqual({ minutes: 180, pace: "calm" })
    })

    it("aplicar leva minutos e prioridade revisados ao roteiro, e o opcional não tira tempo do capítulo seguinte", async () => {
        await seed(add("A vila", "chapter", null, { summary: "O grupo volta para casa." }))
        await format({ sessions: 2, minutes: 240 })
        const first = await run({ minutes: 240, sessions: 2 })
        const dto = await command({ type: "edit", id: item(first, "O guardião").id, changes: { minutes: 55, required: true } })
        await read(api(`${CRYPT}/apply`, "POST", { planRevision: dto.planRevision, expected: dto.preview.changes }, { rev: dto.run.revision }))
        const night = dto.options.find((row) => row.id === dto.chosen)!.sessions[0]!.id
        const { settings } = await loadCampaignStructurer()
        const { covers } = await buildContext({ _id: night, campaignId: world.id, config: { minutes: 240, pace: "normal", freedom: "balanced", guidance: "", scopes: [] }, waits: [], alone: [], wrote: [] }, settings)
        expect(covers.find((row) => row.title === "O guardião")).toMatchObject({ minutes: 55, required: true })
        expect(covers.find((row) => row.title === "O tesouro")).toMatchObject({ minutes: 45, required: false })

        ai.generate.mockClear()
        await read(api("start", "POST", { ...(await input({ minutes: 240, sessions: 2 })), chapters: [{ id: P("A vila"), revision: 0, scopes: null }] }), 202)
        await work()
        // Essencial (195) e opcional (45) do primeiro passam de uma noite, mas a segunda noite continua inteira.
        expect(block(promptsOf("situations")[0]!, "mesa")).toContain("Restam 215 minutos de conteúdo por sessão e 215 no capítulo inteiro")
    })

    it("sem a duração, nada de horas; e continuar depois de uma falha usa o tempo do início", async () => {
        await seed()
        await format({ sessions: 1, minutes: null })
        ai.before = (stage) => {
            if (stage === "routes") throw new Error("fora do ar")
        }
        await run({ minutes: null, sessions: 1 })
        await work()
        expect(block(promptsOf("situations")[0]!, "mesa")).toContain("Não cite horas nem minutos")
        expect((await load()).run.state).toBe("failed")
        await format({ sessions: 3, minutes: 120 })
        ai.before = null
        ai.generate.mockClear()
        fresh()
        await read(api(`${CRYPT}/retry`, "POST", {}, { rev: (await load()).run.revision }))
        await work()
        const dto = await load()
        expect(dto.run.state).toBe("ready")
        for (const paid of ["read", "situations", "cast"]) expect(calls()).not.toContain(paid)
        expect(dto.oneShot).toMatchObject({ sessions: 1, session: null, total: null })
        expect(fit(dto).fit).toBe("unknown")
        expect(preparation("duration_fit_total")).toEqual({ "chapters/unknown": 1 })
        await command({ type: "pacing", minutes: 240, pace: "normal" })
        expect(preparation("duration_fit_total")).toEqual({ "chapters/unknown": 1 })
    })
})

describe("fora da one-shot", () => {
    it("nada muda, e o tempo da aventura é recusado sem começar nada", async () => {
        await seed()
        await read(api("start", "POST", await input({ sessions: 1 })), 409)
        expect(await chapterPreps().countDocuments({})).toBe(0)
        ai.answers = { ...ai.answers, ...story }
        fresh()
        const dto = await run()
        expect(dto).toMatchObject({ oneShot: null, planning: { format: "campaign" } })
        expect(ai.generate.mock.calls.filter(([call]) => /<mesa>|ONE-SHOT/.test(call.instructions + call.prompt))).toEqual([])
        expect(dto.parts.filter((row) => row.content.required !== undefined || row.content.beat)).toEqual([])
        expect(await defaults()).not.toMatchObject({ minutes: 180 })
        expect(preparation("duration_fit_total")).toEqual({})
        await command({ type: "pacing", minutes: 120, pace: "normal", sessions: 2 }, 409)
    })

    it("aplicar leva as seções novas ao plano, e só o mestre lê a preparação", async () => {
        await seed()
        await format({ sessions: 1, minutes: 240 })
        const dto = await run({ minutes: 240, sessions: 1 })
        await read(api(`${CRYPT}/apply`, "POST", { planRevision: dto.planRevision, expected: dto.preview.changes }, { rev: dto.run.revision }))
        const saved = (await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>())!
        expect(saved.nodes.find((node) => node.id === CRYPT)!.brief!.map((row) => row.section)).toEqual(expect.arrayContaining(["together", "spotlight", "partial"]))
        expect(saved.nodes.filter((node) => node.kind === "session")).toHaveLength(1)
        await read(api(CRYPT, "GET", undefined, { as: U.A }), 403)
        state.permissions = ["*", "campaigns.play"]
        await read(api(CRYPT, "GET", undefined, { as: U.admin }), 404)
        state.permissions = ["campaigns.play"]
    })
})
