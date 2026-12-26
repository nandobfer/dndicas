import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { EMPTY_DEFAULTS, type CampaignDefaults } from "@/features/campaigns/format/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import { add, P, plan } from "../plan/build"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { ai, block, calls, part, promptsOf, resetPreps, story } from "./mocks"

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
    await Promise.all([sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), structureStages().deleteMany({}), AuditLog.deleteMany({}), CampaignPlans.deleteMany({})])
})

const api = caller("session-prep", sessionPrepRoute as unknown as Handler)
const [ONE, TWO] = ["Noite 1", "Noite 2"].map(P) as [string, string]
const load = (id = ONE) => read(api(id)) as Promise<SessionPrepDto>
const seed = (names = ["Noite 1", "Noite 2"], ...commands: PlanCommand[]) =>
    CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter", null, { summary: "O túmulo do duque." }), ...names.map((name) => add(name, "session", "A cripta", { summary: `Resumo da ${name}.` })), ...commands), revision: 1, editedAt: new Date(), updatedBy: U.gm })
const format = (defaults: Partial<CampaignDefaults>, kind = "one_shot") => CampaignModel.updateOne({ _id: world.id }, { $set: { format: kind, defaults: { ...EMPTY_DEFAULTS, ...defaults } } })
const work = async () => {
    for (let i = 0; i < 12 && (await sessionPreps().countDocuments({ state: "running" })); i++) {
        await sessionPreps().updateMany({}, { $set: { next: 0 } })
        await sweepPreps({ schedule: false })
    }
}
const run = async (id: string, minutes: number | null = 120, freedom = "balanced") => {
    ai.generate.mockClear()
    await read(api("start", "POST", { sessions: [{ id, revision: 0, scopes: null }], minutes, pace: "normal", freedom, guidance: "", houseRules: "" }), 202)
    await work()
    return load(id)
}
const asked = (mark: string) => ai.generate.mock.calls.map(([call]) => call).find((call) => call.instructions.includes(mark))!
const OUTLINE = "Monte a lista de cenas"
const FRAME = "já estão prontas"

describe("o roteiro da one-shot", () => {
    it("a primeira de duas sessões pausa e puxa a próxima; a última encerra com os três desfechos", async () => {
        await seed()
        await format({ sessions: 2, minutes: 120 })
        const first = await run(ONE)
        expect(first.place).toEqual({ at: 1, of: 2, last: false })
        expect(block(asked(OUTLINE).prompt, "mesa")).toContain("sessão 1 de 2")
        expect(block(asked(OUTLINE).prompt, "mesa")).toContain("de folga")
        expect(asked(FRAME).instructions).toContain("A aventura não termina aqui")
        expect(asked(FRAME).instructions).not.toContain("três desfechos")
        // As cenas obrigatórias somam 100 dos 110 minutos que sobram sem a folga.
        expect(first.timing).toMatchObject({ required: 100, slack: 10, target: 120, fit: "ok" })

        const text = (value: string) => [part(value, [], true)]
        ai.answers = { ...ai.answers, frame: (prompt, instructions) => ({ ...(story.frame!(prompt, instructions) as object), endings: ["O grupo consegue", "Por um triz", "O grupo falha"].map((title) => ({ title, text: text(title) })), hooks: [] }) }
        const last = await run(TWO)
        expect(last.place).toEqual({ at: 2, of: 2, last: true })
        expect(asked(FRAME).instructions).toContain("três desfechos da aventura")
        expect(last.blocks.filter((row) => row.content.kind === "ending")).toHaveLength(3)
        // O gancho é opcional: a aventura fecha sem ele.
        expect(last.blocks.filter((row) => row.content.kind === "hook")).toEqual([])
    })

    it("no modo Fiel não inventa desfecho; sem a duração, não fala em horas", async () => {
        await seed(["Noite 1"])
        await format({ sessions: 1 })
        const dto = await run(ONE, null, "faithful")
        expect(asked(FRAME).instructions).toContain("não invente um desfecho que a fonte não traz")
        expect(block(asked(OUTLINE).prompt, "mesa")).toContain("Não cite horas nem minutos")
        // Nenhum pedido traz uma noite comum no lugar do que o mestre não disse.
        for (const [call] of ai.generate.mock.calls) expect(call.instructions + call.prompt).not.toMatch(/noite comum|3 a 4 h/)
        expect(asked(OUTLINE).prompt).toContain("duração não informada, não presuma nenhuma")
        expect(dto.timing).toMatchObject({ target: null, fit: "unknown" })
        expect(dto.place).toEqual({ at: 1, of: 1, last: true })
    })

    it("os minutos e a prioridade que o mestre revisou no capítulo chegam ao roteiro", async () => {
        const [feira, torre] = [P("A feira"), P("A torre")]
        const brief = [["A feira", feira], ["A torre", torre]].map(([title, id]) => ({ id: id!, section: "situation" as const, title: title!, text: `${title}.`, status: "suggested" as const, refs: [], sources: [], entryId: null, ways: [], requires: [] }))
        await seed(["Noite 1"], { type: "update", id: P("A cripta"), changes: { brief } }, { type: "update", id: ONE, changes: { session: { minutes: 105, size: "short", covers: [{ id: torre, minutes: 60, required: true }, { id: feira, minutes: 45, required: false }] } } })
        await format({ sessions: 1, minutes: 120 })
        await run(ONE)
        const { prompt, instructions } = asked(OUTLINE)
        expect(prompt).toContain("A torre | 60 min | essencial | ")
        expect(prompt).toContain("A feira | 45 min | se der tempo | ")
        expect(instructions).toContain("sem reclassificar")
        await format({ sessions: 1, minutes: 120 }, "campaign")
        await read(api("start", "POST", { sessions: [{ id: ONE, revision: (await load()).run!.revision, scopes: null }], minutes: 120, pace: "normal", freedom: "balanced", guidance: "", houseRules: "" }), 202)
        ai.generate.mockClear()
        await work()
        expect(asked(OUTLINE).prompt).not.toMatch(/\| essencial \||se der tempo/)
    })

    it("quando o previsto não cabe no pedido, só o texto é resumido: tempo e prioridade vão inteiros", async () => {
        const names = Array.from({ length: 12 }, (_, i) => `Situação ${i + 1}`)
        const brief = names.map((title) => ({ id: P(title), section: "situation" as const, title, text: `Começo de ${title}. ${"Descrição da sala. ".repeat(190)}`, status: "suggested" as const, refs: [], sources: [], entryId: null, ways: [], requires: [] }))
        const covers = names.map((name, i) => ({ id: P(name), minutes: 10 + i, required: i % 2 === 0 }))
        await seed(["Noite 1"], { type: "update", id: P("A cripta"), changes: { brief } }, { type: "update", id: ONE, changes: { session: { minutes: 186, size: "long", covers } } })
        await format({ sessions: 1, minutes: 240 })
        await run(ONE, 240)
        const planned = block(asked(OUTLINE).prompt, "previsto")
        // A IA simulada devolve um resumo que não fala de minutos nem de prioridade.
        expect(planned).toMatch(/Resumo de \d+ casos/)
        expect(planned).not.toContain("Descrição da sala")
        covers.forEach(({ minutes, required }, i) => expect(planned).toMatch(new RegExp(`^\\S+ \\| Situações \\| Situação ${i + 1} \\| ${minutes} min \\| ${required ? "essencial" : "se der tempo"}$`, "m")))
        expect(promptsOf("condense").join("\n")).toContain("Começo de Situação 12")
    })

    it("obrigatórias que comem a folga avisam", async () => {
        await seed(["Noite 1"])
        await format({ sessions: 1, minutes: 105 })
        // 100 minutos cabem em 105, mas não com os 10 de folga.
        expect((await run(ONE, 105)).timing.fit).toBe("over")
    })

    it("continuar depois de uma falha mantém o lugar da sessão e não paga de novo as cenas", async () => {
        await seed(["Noite 1"])
        await format({ sessions: 1, minutes: 120 })
        ai.before = (stage) => {
            if (stage === "frame") throw new Error("fora do ar")
        }
        expect((await run(ONE)).run!.state).toBe("failed")
        await format({ sessions: 4, minutes: 120 })
        ai.before = null
        ai.generate.mockClear()
        await read(api(`${ONE}/retry`, "POST", {}, { rev: (await load()).run!.revision }))
        await work()
        expect((await load()).run!.state).toBe("ready")
        expect(calls()).toEqual(["frame"])
        expect(asked(FRAME).instructions).toContain("três desfechos da aventura")
    })

    it("na convencional, nada muda", async () => {
        await seed()
        await format({ sessions: 2, minutes: 120 }, "campaign")
        const dto = await run(TWO)
        expect(ai.generate.mock.calls.filter(([call]) => /<mesa>|ONE-SHOT/.test(call.instructions + call.prompt))).toEqual([])
        expect(dto.place).toBeNull()
        expect(dto.timing).not.toHaveProperty("slack")
    })
})
