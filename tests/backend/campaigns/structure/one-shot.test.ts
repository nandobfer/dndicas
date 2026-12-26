import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { budgetOf, fitOf, timeOptions } from "@/features/campaigns/format/budget"
import { EMPTY_DEFAULTS, type CampaignDefaults } from "@/features/campaigns/format/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { structureItems, structures } from "@/features/campaigns/models/structure"
import { structureRoute } from "@/features/campaigns/server/structure/route"
import { holdStructureWorker } from "@/features/campaigns/server/structure/wake"
import { sweepStructures } from "@/features/campaigns/server/structure/worker"
import type { StructureDto } from "@/features/campaigns/structure/dto"
import { previewApproval } from "@/features/campaigns/structure/preview"
import { lackingIn, milestonesIn, partsOf } from "@/features/campaigns/structure/timing"
import type { StructureItem } from "@/features/campaigns/structure/types"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { publish, state, U } from "../world/mocks"
import { addMaterial, ai, BOOK, calls, code, part, promptsOf, resetStructurer, stageOf, story } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("./mocks")).structurer)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

const LONG = `${BOOK} Os piratas atacaram o porto ao amanhecer. O ferreiro pede uma espada roubada de volta. Os sinos tocam sozinhos à meia-noite.`
type Row = { title: string; minutes: number | null; required: boolean; beat: string | null; requires?: string[] }
/** Abertura, decisão, clímax e conclusão em 3 h 20, e um passeio opcional. */
const STEPS: Row[] = [
    { title: "A ponte cai", minutes: 30, required: true, beat: "opening" },
    { title: "Rio ou floresta", minutes: 60, required: true, beat: "decision", requires: ["A ponte cai"] },
    { title: "A feira", minutes: 45, required: false, beat: null },
    { title: "O duque se ergue", minutes: 90, required: true, beat: "climax", requires: ["Rio ou floresta"] },
    { title: "O amanhecer", minutes: 20, required: true, beat: "conclusion", requires: ["O duque se ergue"] },
]
/** O estruturador de uma one-shot sobre o livro: um capítulo, três desfechos, um corte de cada tipo e um inventado. */
const oneShot = (steps = STEPS) => {
    ai.answers = {
        ...ai.answers,
        read: () => ({
            facts: [
                { kind: "npc", name: "Duque Varn", text: "O Duque Varn governa Ravena.", passage: "S1", quote: "O Duque Varn governa Ravena com mão de ferro" },
                { kind: "event", name: "Ravena", text: "A ponte de Ravena caiu.", passage: "S1", quote: "A ponte de Ravena caiu na guerra" },
                { kind: "event", name: "Porto", text: "Os piratas atacaram o porto.", passage: "S1", quote: "Os piratas atacaram o porto ao amanhecer" },
                { kind: "quest", name: "Espada", text: "O ferreiro perdeu a espada.", passage: "S1", quote: "O ferreiro pede uma espada roubada de volta" },
                { kind: "event", name: "Sinos", text: "Os sinos tocam sozinhos.", passage: "S1", quote: "Os sinos tocam sozinhos à meia-noite" },
            ],
        }),
        foundation: (prompt) => ({
            ...(story.foundation!(prompt) as object),
            contradictions: [],
            endings: [
                { title: "Ravena livre", text: [part("O duque descansa.", [code(prompt, "governa Ravena")])], outcome: "victory" },
                { title: "Paz frágil", text: [part("O duque parte, mas a ponte fica no chão.", [code(prompt, "A ponte de Ravena caiu")])], outcome: "partial" },
                { title: "Ravena perdida", text: [part("O duque governa para sempre.", [code(prompt, "governa Ravena")])], outcome: "defeat" },
            ],
        }),
        outline: (prompt) => ({
            arcs: [],
            chapters: [{ is: null, title: "A noite do duque", text: [part("Do desastre ao amanhecer.", [code(prompt, "A ponte de Ravena caiu")])], from: 3, to: 3, arcs: [], involved: [] }],
            cuts: [
                { kind: "reserved", title: "O ataque ao porto", reason: "É outra história.", facts: [code(prompt, "piratas atacaram")], minutes: 60 },
                { kind: "condensed", title: "Sem fonte", reason: "Não aponta nada.", facts: ["E99"], minutes: null },
            ],
        }),
        milestones: (prompt) => ({
            milestones: steps.map(({ requires = [], ...row }) => ({ ...row, is: null, chapter: code(prompt, "A noite do duque"), text: [part(`${row.title}.`, [code(prompt, "A ponte de Ravena caiu")])], involved: [], requires, conditions: [], choices: row.beat === "decision" ? [{ ...part("Pelo rio.", [code(prompt, "A ponte de Ravena caiu")]), to: "O duque se ergue" }, { ...part("Pela floresta.", [code(prompt, "governa Ravena")]), to: "A feira" }] : [], consequences: [] })),
        }),
    }
}

setupWorld()
beforeEach(async () => {
    resetStructurer()
    oneShot()
    holdStructureWorker(true)
    await Promise.all([structures().deleteMany({}), structureItems().deleteMany({}), CampaignPlans.deleteMany({}), AuditLog.deleteMany({})])
})

const api = caller("structure", structureRoute as unknown as Handler)
const load = () => read(api("")) as Promise<StructureDto>
const post = (path: string, rev: number, body: unknown = {}, status = 200) => read(api(path, "POST", body, { rev }), status) as Promise<StructureDto & { code: string; error: string }>
const format = (defaults: Partial<CampaignDefaults>, kind = "one_shot") => CampaignModel.updateOne({ _id: world.id }, { $set: { format: kind, defaults: { ...EMPTY_DEFAULTS, ...defaults } } })
const input = (over: Record<string, unknown> = {}) => ({ materials: [], idea: "Uma noite só.", houseRules: "", freedom: "balanced", levels: null, chapters: null, ...over })
const work = async () => {
    await structures().updateMany({}, { $set: { next: 0 } })
    await sweepStructures({ schedule: false })
}
const run = async (body: Record<string, unknown>) => {
    await post("start", (await load()).run?.revision ?? 0, input(body))
    await work()
    return load()
}
const command = async (body: unknown, status = 200) => post("commands", (await load()).run!.revision, body, status)
const asItems = (dto: StructureDto) => dto.items.map(({ content, ...row }) => ({ ...row, machine: content, edit: null })) as unknown as StructureItem[]
const item = (dto: StructureDto, title: string) => dto.items.find((row) => row.content.title === title)!
const fit = (dto: StructureDto) => fitOf(partsOf(asItems(dto)), budgetOf(dto.run!.time!).total)
const book = (text = LONG) => addMaterial(world.id, "Livro de Ravena", text)

describe("critério 1: o mesmo material nos dois formatos", () => {
    it("a convencional segue como era; a de 4 h traz orçamento, um capítulo, uma decisão, os três desfechos e um final alcançável", async () => {
        const id = await book()
        ai.answers = { ...ai.answers, ...story }
        const usual = await run({ materials: [id] })
        expect(usual.run).toMatchObject({ oneShot: null, time: null, cuts: [] })
        expect(ai.generate.mock.calls.filter(([call]) => /<mesa>|ONE-SHOT/.test(call.instructions + call.prompt))).toEqual([])
        expect(usual.items.filter((row) => row.content.time || row.content.outcome)).toEqual([])

        await Promise.all([structures().deleteMany({}), structureItems().deleteMany({})])
        ai.generate.mockClear()
        oneShot()
        await format({ sessions: 1, minutes: 240, players: 4, level: 3 })
        const dto = await run({ materials: [id] })
        for (const stage of ["foundation", "outline", "milestones"] as const) {
            expect(promptsOf(stage)[0]).toContain("Restam 215 minutos de conteúdo por sessão e 215 na aventura inteira.")
            expect(promptsOf(stage)[0]).toContain("Jogadores: 4.")
        }
        expect(dto.run).toMatchObject({ state: "ready", oneShot: { sessions: 1, minutes: 240 }, time: { sessions: 1, minutes: 240 }, config: { chapters: 1 } })
        expect(dto.items.filter((row) => row.kind === "chapter")).toHaveLength(1)
        expect(lackingIn(asItems(dto))).toEqual({ beats: [], outcomes: [] })
        expect(item(dto, "Rio ou floresta").content.choices.map((row) => row.target)).toEqual([item(dto, "O duque se ergue").id, item(dto, "A feira").id])
        expect(fit(dto)).toMatchObject({ fit: "fits", required: 200, optional: 45, over: 0 })
        // Só com o essencial, do começo ao fim, cada passo já tem o que precisa.
        const done = new Set<string>()
        for (const { item: row, content } of milestonesIn(asItems(dto)).filter(({ content }) => content.time!.required)) {
            expect(content.requires.every((need) => done.has(need))).toBe(true)
            done.add(row.id)
        }
        expect([...done]).toContain(item(dto, "O amanhecer").id)
    })

    it("o que o essencial exige vira essencial, e o tipo do desfecho chega ao plano", async () => {
        await format({ sessions: 1, minutes: 240 })
        oneShot(STEPS.map((row) => (row.title === "Rio ou floresta" ? { ...row, required: false } : row.beat === "climax" ? { ...row, required: false } : row)))
        const dto = await run({ materials: [await book()] })
        expect(["Rio ou floresta", "O duque se ergue", "A feira"].map((title) => item(dto, title).content.time!.required)).toEqual([true, true, false])
        const ids = dto.items.map((row) => row.id)
        await post("approve", dto.run!.revision, { ids, expected: previewApproval(ids, asItems(dto)).ids })
        const plan = await CampaignPlans.findOne({ campaignId: world.id }).lean()
        expect(plan!.story!.endings.map((ending) => ending.outcome)).toEqual(["victory", "partial", "defeat"])
    })
})

describe("critério 2: fonte extensa e tempo desconhecido", () => {
    it("lê tudo, mostra cada corte com a fonte e nada some em silêncio", async () => {
        await format({ sessions: 1, minutes: 120 })
        const materials = [await book(), await addMaterial(world.id, "Anexo", "Os piratas atacaram o porto ao amanhecer.")]
        const dto = await run({ materials })
        // A leitura não sabe do tempo: ela é a mesma, e serve aos dois formatos.
        expect(calls().filter((stage) => stage === "read")).toHaveLength(2)
        for (const prompt of promptsOf("read")) expect(prompt).not.toContain("<mesa>")
        const [reserved, unused, ...rest] = dto.run!.cuts
        expect(rest).toEqual([])
        expect(reserved).toMatchObject({ kind: "reserved", title: "O ataque ao porto", reason: "É outra história.", minutes: 60 })
        expect(reserved!.segments[0]!.sources[0]).toMatchObject({ materialId: expect.toSatisfy((id: string) => materials.includes(id)), quote: "Os piratas atacaram o porto ao amanhecer" })
        // O que a IA não usou nem disse ter cortado aparece mesmo assim: o acontecimento aqui, a missão entre os que ficaram sem lugar.
        expect(unused).toMatchObject({ kind: "unused", segments: [{ text: "Os sinos tocam sozinhos." }] })
        expect(dto.run!.missing.map((row) => row.name)).toEqual(["Espada"])
        expect(fit(dto)).toMatchObject({ fit: "over", over: 200 - 110 })
    })

    it("duas reservas com o mesmo nome guardam cada uma a sua fonte; a mesma dita de novo junta os trechos", async () => {
        await format({ sessions: 1, minutes: 120 })
        const outline = ai.answers.outline!
        const cut = (title: string, facts: string[]) => ({ kind: "reserved", title, reason: "Não cabe.", facts, minutes: 30 })
        const plain = (prompt: string) => outline(prompt) as object
        ai.answers = { ...ai.answers, outline: (prompt) => ({ ...plain(prompt), cuts: [cut("A emboscada", [code(prompt, "piratas atacaram")]), cut("A emboscada", [code(prompt, "sinos tocam")])] }) }
        const two = (await run({ materials: [await book()] })).run!.cuts
        expect(two.map(({ kind, title }) => [kind, title])).toEqual([["reserved", "A emboscada"], ["reserved", "A emboscada"]])
        expect(two.map(({ segments }) => segments.map((row) => row.sources[0]!.quote))).toEqual([["Os piratas atacaram o porto ao amanhecer"], ["Os sinos tocam sozinhos à meia-noite"]])
        expect(new Set(two.map(({ id }) => id)).size).toBe(2)
        // Cada uma volta sozinha, e a outra fica.
        const after = await command({ type: "restore", id: two[1]!.id })
        expect(after.run!.cuts.map(({ id }) => id)).toEqual([two[0]!.id])

        ai.answers = { ...ai.answers, outline: (prompt) => ({ ...plain(prompt), cuts: [cut("A emboscada", [code(prompt, "piratas atacaram")]), cut("A emboscada", [code(prompt, "piratas atacaram"), code(prompt, "sinos tocam")])] }) }
        const [one, ...rest] = (await run({ materials: [await book(`${LONG} Fim.`)] })).run!.cuts
        expect(rest).toEqual([])
        expect(one!.segments).toHaveLength(2)
    })

    it("no modo Fiel, o indispensável fica, as saídas aparecem e só o mestre escolhe", async () => {
        await format({ sessions: 1, minutes: 120 })
        const dto = await run({ materials: [await book()], freedom: "faithful", idea: "" })
        expect(partsOf(asItems(dto)).filter((row) => row.required)).toHaveLength(4)
        expect(ai.generate.mock.calls.find(([call]) => stageOf(call.instructions) === "milestones")![0].instructions).toContain("mesmo que passe do tempo")
        const { required } = fit(dto)
        expect(timeOptions(dto.run!.time!, required)).toEqual([{ sessions: 2, minutes: 120 }, { sessions: 1, minutes: 240 }])
        expect((await CampaignModel.findById(world.id).lean())!.defaults).toMatchObject({ sessions: 1, minutes: 120 })
        // Não caber avisa, mas não impede.
        const ids = dto.items.map((row) => row.id)
        await post("approve", dto.run!.revision, { ids, expected: previewApproval(ids, asItems(dto)).ids })
    })

    it.each([{ sessions: 1, minutes: null }, { sessions: null, minutes: 180 }, { sessions: null, minutes: null }])("sem todo o tempo ($sessions sessão, $minutes min), nada é prometido", async (time) => {
        await format(time)
        const dto = await run({ materials: [await book()] })
        const [prompt] = promptsOf("milestones")
        const table = prompt!.slice(prompt!.indexOf("<mesa>"), prompt!.indexOf("</mesa>"))
        expect(fit(dto).fit).toBe("unknown")
        if (time.minutes === null) expect(table).toMatch(/Não cite horas nem minutos/)
        else expect(table).not.toContain("aventura inteira")
        if (time.sessions === null) expect(table).toContain("o mestre não disse quantas")
    })

    it("falha no meio: continua com o mesmo tempo, sem pagar de novo e sem perder o que o mestre fez", async () => {
        await format({ sessions: 1, minutes: 240 })
        const id = await book()
        const first = await run({ materials: [id] })
        await command({ type: "edit", id: item(first, "A feira").id, changes: { title: "A feira dos ossos" } })
        await command({ type: "lock", id: item(first, "O amanhecer").id, locked: true })
        await command({ type: "estimate", id: item(first, "A feira").id, minutes: 15, required: false })
        ai.before = (stage) => {
            if (stage === "milestones") throw new Error("fora do ar")
        }
        await post("start", (await load()).run!.revision, input({ materials: [id], idea: "Outra noite." }))
        await work()
        await work()
        const failed = await load()
        expect(failed.run!.state).toBe("failed")
        // O previsto muda enquanto isso: continuar usa o tempo do início da rodada, e o que foi pago serve.
        await format({ sessions: 3, minutes: 120 })
        ai.before = null
        ai.generate.mockClear()
        await post("retry", failed.run!.revision)
        await work()
        const dto = await load()
        for (const paid of ["read", "foundation", "cast", "outline"]) expect(calls()).not.toContain(paid)
        expect(dto.run).toMatchObject({ state: "ready", oneShot: { sessions: 1, minutes: 240 }, time: { sessions: 1, minutes: 240 } })
        expect(dto.planning.defaults).toMatchObject({ sessions: 3, minutes: 120 })
        expect(item(dto, "A feira dos ossos").content.time).toMatchObject({ minutes: 15, required: false })
        expect(item(dto, "O amanhecer").locked).toBe(true)
    })
})

describe("ajustes do mestre, sem chamar a IA", () => {
    const begin = async () => {
        await format({ sessions: 1, minutes: 240, players: 5 })
        const dto = await run({ materials: [await book()] })
        ai.generate.mockClear()
        publish.mockClear()
        return dto
    }

    it("minutos e prioridade refazem a soma; o que a história exige não vira opcional", async () => {
        const dto = await begin()
        const fair = item(dto, "A feira")
        const after = await command({ type: "estimate", id: fair.id, minutes: 60, required: true })
        expect(fit(after)).toMatchObject({ fit: "over", over: 45 })
        expect((await command({ type: "estimate", id: item(dto, "O duque se ergue").id, minutes: 30, required: false }, 409)).error).toContain("Clímax")
        expect((await command({ type: "estimate", id: item(dto, "Rio ou floresta").id, minutes: 30, required: false }, 409)).error).toContain("O duque se ergue")
        expect((await command({ type: "reserve", id: item(dto, "Rio ou floresta").id }, 409)).error).toContain("depende")
        await command({ type: "estimate", id: fair.id, minutes: 0, required: true }, 400)
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("reservar tira da conta e guarda; trazer de volta desfaz; um trecho reservado da fonte vira marco", async () => {
        const dto = await begin()
        const fair = item(dto, "A feira")
        const out = await command({ type: "reserve", id: fair.id })
        expect(item(out, "A feira")).toMatchObject({ status: "rejected", reserved: true })
        expect(fit(out).optional).toBe(0)
        const back = await command({ type: "restore", id: fair.id })
        expect(item(back, "A feira").status).toBe("pending")
        expect(item(back, "A feira").reserved).toBeFalsy()

        const [cut, unused] = back.run!.cuts
        const added = await command({ type: "restore", id: cut!.id })
        const port = item(added, "O ataque ao porto")
        expect(port).toMatchObject({ kind: "milestone", content: { time: { minutes: 60, required: false }, segments: cut!.segments } })
        // Entra antes do clímax.
        expect(milestonesIn(asItems(added)).map((row) => row.content.title)).toEqual(["A ponte cai", "Rio ou floresta", "A feira", "O ataque ao porto", "O duque se ergue", "O amanhecer"])
        expect(added.run!.cuts.map((row) => row.id)).toEqual([unused!.id])
        await command({ type: "restore", id: unused!.id }, 404)
        // Outra rodada não desfaz o que ele trouxe.
        const again = await run({ materials: added.run!.config.materials, idea: "Mais uma." })
        expect(item(again, "O ataque ao porto").status).toBe("pending")
    })

    it("mudar o tempo recalcula na hora, atualiza o previsto e o plano, e avisa sem expor nada", async () => {
        await CampaignPlans.create({ campaignId: world.id, nodes: [], pacing: { minutes: 180, pace: "calm" }, revision: 1, editedAt: new Date(), updatedBy: U.gm })
        const dto = await begin()
        const after = await command({ type: "retime", sessions: 2, minutes: 150 })
        expect(after.run).toMatchObject({ time: { sessions: 2, minutes: 150 }, oneShot: { sessions: 1, minutes: 240 } })
        expect(fit(after).fit).toBe("fits")
        expect((await CampaignModel.findById(world.id).lean())!.defaults).toMatchObject({ sessions: 2, minutes: 150, players: 5 })
        expect((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.pacing).toEqual({ minutes: 150, pace: "calm" })
        expect(publish).toHaveBeenCalled()
        for (const text of ["150", "O ataque ao porto", "A feira", "minutes"]) expect(JSON.stringify(publish.mock.calls)).not.toContain(text)
        // Outra janela com a revisão antiga não passa por cima.
        expect((await post("commands", dto.run!.revision, { type: "retime", sessions: 5, minutes: 60 }, 409)).code).toBe("REVISION_CONFLICT")
        expect(ai.generate).not.toHaveBeenCalled()
    })

    it("o tempo confirmado ao começar vale na rodada e vira o previsto; fora da one-shot é recusado", async () => {
        const materials = [await book()]
        await post("start", 0, input({ materials, time: { sessions: 1, minutes: 240 } }), 409)
        expect(await structures().countDocuments({})).toBe(0)
        await format({ level: 3 })
        const dto = await run({ materials, time: { sessions: 2, minutes: 180 } })
        expect(dto.run!.time).toEqual({ sessions: 2, minutes: 180 })
        expect(dto.planning.defaults).toMatchObject({ sessions: 2, minutes: 180, level: 3 })
        expect(promptsOf("outline")[0]).toContain("320 na aventura inteira")
        // A campanha convencional não tem tempo a mudar.
        await structures().updateOne({ _id: world.id }, { $unset: { "config.oneShot": 1, cuts: 1 } })
        const old = await load()
        expect(old.run).toMatchObject({ oneShot: null, time: null, cuts: [] })
        await command({ type: "retime", sessions: 1, minutes: 60 }, 409)
        await command({ type: "estimate", id: item(old, "A feira").id, minutes: 10, required: true }, 409)
    })

    it("jogador e administrador de fora são recusados, e a campanha arquivada só consulta", async () => {
        const dto = await begin()
        const change = { type: "retime", sessions: 2, minutes: 120 }
        for (const [path, method, body] of [["", "GET", undefined], ["commands", "POST", change]] as const) {
            await read(api(path, method, body, { as: U.A, rev: dto.run!.revision }), 403)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, body, { as: U.admin, rev: dto.run!.revision }), 404)
            state.permissions = ["campaigns.play"]
        }
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect((await command(change, 409)).code).toBe("ARCHIVED")
        expect((await load()).run!.cuts).toHaveLength(2)
    })
})

describe("coleta", () => {
    it("conta uma vez por rodada concluída, e nada ao editar, continuar ou com ela desligada", async () => {
        await format({ sessions: 1, minutes: 120 })
        const materials = [await book()]
        telemetry.configure({ enabled: false })
        expect((await run({ materials, idea: "Sem coleta." })).run!.state).toBe("ready")
        fresh()
        ai.before = (stage) => {
            if (stage === "milestones") throw new Error("fora do ar")
        }
        await run({ materials })
        await work()
        expect(preparation("duration_fit_total")).toEqual({})
        ai.before = null
        await post("retry", (await load()).run!.revision)
        await work()
        expect(results("structure.run")).toEqual({ ok: 1, error: 1 })
        expect(preparation("duration_fit_total")).toEqual({ "structure/over": 1 })
        await command({ type: "retime", sessions: 2, minutes: 120 })
        expect(preparation("duration_fit_total")).toEqual({ "structure/over": 1 })
        await format({}, "campaign")
        await run({ materials, idea: "Convencional." })
        expect(preparation("duration_fit_total")).toEqual({ "structure/over": 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`Ravena|porto|${world.id}`))
    })
})
