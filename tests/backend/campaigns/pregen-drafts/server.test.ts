import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import sharp from "sharp"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { GET as characterRoute } from "@/app/api/campaigns/[id]/characters/[[...path]]/route"
import { GET as bankRoute } from "@/app/api/campaigns/[id]/pregens/[[...path]]/route"
import AuditLog from "@/core/database/audit-log"
import { compose } from "@/features/campaigns/combat/rolls"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { CampaignModel } from "@/features/campaigns/models"
import { countedOutcomes } from "@/features/campaigns/models/counted-outcomes"
import { Assets, Jobs } from "@/features/campaigns/models/media"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { pregenBatches, pregenDrafts } from "@/features/campaigns/models/pregen-drafts"
import { Pregens } from "@/features/campaigns/models/pregens"
import { Characters } from "@/features/campaigns/models/preparation"
import { structureStages } from "@/features/campaigns/models/structure"
import type { PregenApprovalDto, PregenDraftDto, PregenDraftsDto } from "@/features/campaigns/pregens/dto"
import { pregenDraftsRoute } from "@/features/campaigns/server/pregen-drafts/route"
import { holdPregenWorker } from "@/features/campaigns/server/pregen-drafts/wake"
import { sweepPregens } from "@/features/campaigns/server/pregen-drafts/worker"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { seedSheetCatalog, type SheetCatalogIds } from "../../maddox/helpers/sheet-catalog"
import { fresh, preparation, results } from "../../telemetry/signals"
import { image, resetCast } from "../cast/mocks"
import { add, plan } from "../plan/build"
import { agent, resetPreps } from "../session-prep/mocks"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, storage, U } from "../world/mocks"
import { ai, code, fighter, HOLDER, MASTER, promptsOf, resetAi, SECRET } from "./mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("../cast/mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => (await import("../cast/mocks")).settings)
vi.mock("@/features/perfix/server/access", async () => (await import("../cast/mocks")).access)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), notifyScenes: vi.fn() }))
/** Segura o registro do resultado de um pedido: a aprovação já foi gravada, e a contagem ainda não. */
const outcome = vi.hoisted(() => ({ hold: undefined as (() => Promise<void>) | undefined }))
vi.mock("@/features/campaigns/server/telemetry", async (original) => {
    const real = await original<typeof import("@/features/campaigns/server/telemetry")>()
    return {
        ...real,
        firstOutcome: async (...args: Parameters<typeof real.firstOutcome>) => {
            const hold = outcome.hold
            outcome.hold = undefined
            await hold?.()
            return real.firstOutcome(...args)
        },
    }
})

let cat: SheetCatalogIds
const describeSpell = (_id: unknown, description: string) => mongoose.connection.collection("spells").updateOne({ _id } as never, { $set: { description } })
setupWorld()
beforeAll(async () => {
    image.png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#884422" } }).png().toBuffer()
    cat = await seedSheetCatalog()
    await describeSpell(cat.spells.fireBolt, "Faça um ataque à distância com magia. Se acertar, o alvo sofre 1d10 de dano Ígneo.")
    await describeSpell(cat.spells.fireball, "Cada criatura faz uma salvaguarda de Destreza. Se falhar, sofre 8d6 de dano Ígneo.")
})
/** O que só o mestre sabe da aventura. */
const TWIST = "O duque é o vampiro"
beforeEach(async () => {
    resetPreps()
    resetCast()
    resetAi()
    fresh()
    holdPregenWorker(true)
    storage.getFileObject.mockImplementation(async () => ({ contentType: "image/png", body: new Response(new Uint8Array(image.png)).body }))
    await Promise.all([pregenBatches().deleteMany({}), pregenDrafts().deleteMany({}), structureStages().deleteMany({}), AuditLog.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), Assets.deleteMany({}), Jobs.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add(TWIST, "chapter")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
})

const api = caller("pregen-drafts", pregenDraftsRoute as unknown as Handler)
const bank = caller("pregens", bankRoute as unknown as Handler)
const characters = caller("characters", characterRoute as unknown as Handler)
const load = () => read(api("")) as Promise<PregenDraftsDto>
const request = (over: object = {}) => ({ operation: randomUUID(), count: 1, level: 1, idea: "Uma cripta na névoa.", ideas: [], portraits: false, ...over })
const sweep = async () => {
    await Promise.all([pregenBatches(), pregenDrafts()].map((rows) => rows.updateMany({}, { $set: { next: 0 } })))
    await sweepPregens({ schedule: false })
}
/** Um grupo inteiro passa dos 10 s padrão com a máquina ocupada: quem limita é o prazo do teste. */
const WORK = { timeout: 55_000 }
/** Roda a fila até ninguém ter nada pendente (a geração de imagem corre em paralelo). */
const work = () =>
    vi.waitFor(async () => {
        await sweep()
        expect((await pregenBatches().countDocuments({ busy: true })) + (await pregenDrafts().countDocuments({ busy: true }))).toBe(0)
    }, WORK)
const generate = async (over: object = {}) => {
    await read(api("generate", "POST", request(over)), 202)
    await work()
    return load()
}
const one = async (over: object = {}) => (await generate(over)).drafts[0]!
const on = async (draft: PregenDraftDto, action: string, body: unknown = {}, status = 200) => read(api(`${draft.id}/${action}`, "POST", body, { rev: draft.revision }), status)
const redo = async (draft: PregenDraftDto, part: string, guidance = "") => {
    await on(draft, "redo", { part, guidance })
    await work()
    return (await load()).drafts.find((row) => row.id === draft.id)!
}
const item = (draft: PregenDraftDto, over: object = {}) => ({ id: draft.id, revision: draft.revision, sheet: draft.sheetRevision, withoutPortrait: true, ...over })
const approveAs = (operation: string, ...items: object[]) => read(api("approve", "POST", { operation, items })) as Promise<PregenApprovalDto>
const approve = (...items: object[]) => approveAs(randomUUID(), ...items)
const stored = async (draft: PregenDraftDto) => (await Pregens.findById(draft.pregenId).lean())!
const edit = (draft: PregenDraftDto, body: unknown, section = "") => read(bank(`${draft.pregenId}${section}`, "PATCH", body, { rev: draft.sheetRevision! }))
const claim = (as: string, pregenId: string, status = 200) => read(characters("", "POST", { operation: randomUUID(), pregenId }, { as }), status)

describe("acesso", () => {
    it("é só do mestre dono: jogador é recusado, simulação e outra campanha não acham nada, e a arquivada só consulta", async () => {
        const draft = await one()
        await read(api("", "GET", undefined, { as: U.A }), 403)
        await read(api("generate", "POST", request(), { as: U.A }), 403)
        await read(api("approve", "POST", { operation: randomUUID(), items: [item(draft)] }, { as: U.A }), 403)
        await read(api("", "GET", undefined, { as: U.admin }), 404)
        state.realUserId = U.admin
        await read(api(""), 404)
        state.realUserId = undefined
        await read(api(`${draft.id}/discard`, "POST", {}, { campaign: world.other, rev: draft.revision }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { status: "archived" })
        expect(await load()).toMatchObject({ canEdit: false, drafts: [{ name: "Brann" }] })
        await read(api("generate", "POST", request()), 409)
        await read(api("approve", "POST", { operation: randomUUID(), items: [item(draft)] }), 409)
    })
    it("recusa pedido fora dos limites e avisa quando o agente está indisponível", async () => {
        for (const over of [{ count: 0 }, { count: 99 }, { level: 21 }, { ideas: ["a", "b"] }, { extra: 1 }]) await read(api("generate", "POST", request(over)), 400)
        agent.available = false
        expect((await read(api("generate", "POST", request()), 409)).code).toBe("AI_UNAVAILABLE")
        expect(await pregenBatches().countDocuments()).toBe(0)
    })
})

describe("criação", () => {
    it("monta o grupo inteiro com entidades do catálogo e números calculados aqui, ainda fora da lista dos jogadores", async () => {
        const estimate = await read(api("estimate", "POST", { count: 2, portraits: true }))
        expect(estimate).toMatchObject({ characters: 2, images: 2, generator: true })
        expect(estimate.uses).toContain("Capítulos e cenas")
        expect(ai.generate).not.toHaveBeenCalled()

        const { drafts, batches, balance } = await generate({ count: 2, portraits: true, ideas: ["", "Uma maga curiosa"] })
        expect(drafts.map((row) => [row.name, row.summary, row.ready, row.blocks])).toEqual([["Brann", "Humano · Guerreiro · Nível 1", true, []], ["Lia", "Humano · Mago · Nível 1", true, []]])
        expect(drafts.flatMap((row) => Object.values(row.parts).map((part) => part.state))).toEqual(Array(8).fill("ready"))
        expect(batches).toHaveLength(1)
        expect(balance).not.toBeNull()
        expect(promptsOf("concept")[0]).toContain("Personagem 2: Uma maga curiosa")

        const [brann, lia] = await Promise.all(drafts.map(stored))
        expect(brann).toMatchObject({ review: true, available: false, brief: { holder: HOLDER, master: MASTER }, sheet: { level: 1, strength: 17, constitution: 15, hpMax: 12 } })
        expect([String(brann!.sheet.raceRef), String(brann!.sheet.classRef), String(brann!.sheet.originRef)]).toEqual([cat.race, cat.fighter, cat.soldier].map(String))
        expect(brann!.items.map((row) => String(row.catalogItemId)).sort()).toEqual([cat.items.sword, cat.items.mail].map(String).sort())
        expect(brann!.attacks[0]).toMatchObject({ attackBonus: "+5" })
        expect(lia!.spells).toHaveLength(4)
        expect(brann!.portraitKey).toBeTruthy()

        // Em revisão, ninguém além do mestre alcança, e o interruptor do banco também não libera.
        expect(await read(bank("", "GET", undefined, { as: U.A }))).toEqual([])
        await read(bank(drafts[0]!.pregenId!, "GET", undefined, { as: U.A }), 404)
        await read(bank(`${drafts[0]!.pregenId}/available`, "PATCH", { available: true }, { rev: drafts[0]!.sheetRevision! }), 409)
        await claim(U.A, drafts[0]!.pregenId!, 409)
        const pregenEvents = publish.mock.calls.filter(([, name]) => name === CAMPAIGN_EVENTS.pregens)
        expect(new Set(pregenEvents.flatMap(([channels]) => channels as string[]))).toEqual(new Set([`private-campaigns-u-${U.gm}`]))
        expect(pregenEvents.every(([, , payload]) => JSON.stringify(payload) === JSON.stringify({ campaignId: world.id }))).toBe(true)
    })
    it("num nível maior, inclui a subclasse e o que ela exige", async () => {
        const draft = await one({ level: 3 })
        expect(draft).toMatchObject({ blocks: [], stats: { level: 3 } })
        expect((await stored(draft)).sheet).toMatchObject({ level: 3, hpMax: 26 })
    })
    it("só oferece a classe que o catálogo descreve até o nível pedido", async () => {
        const classes = mongoose.connection.collection("characterclasses")
        const extra = { level: 5, description: "Ataque Extra" }
        await classes.updateOne({ _id: cat.fighter }, { $push: { traits: extra } } as never)
        try {
            await generate({ level: 5 })
            const [prompt] = promptsOf("group")
            expect(prompt).toMatch(/^C\d+ Guerreiro$/m)
            expect(prompt).not.toMatch(/^C\d+ Mago$/m)
        } finally {
            await classes.updateOne({ _id: cat.fighter }, { $pull: { traits: extra } } as never)
        }
    })
    it("lista de perícias vazia no catálogo (Bardo) quer dizer qualquer perícia", async () => {
        const classes = mongoose.connection.collection("characterclasses")
        const { availableSkills } = (await classes.findOne({ _id: cat.fighter }))!
        await classes.updateOne({ _id: cat.fighter }, { $set: { availableSkills: [] } })
        try {
            ai.answers.sheet = (prompt) => ({ ...fighter(prompt), escolhas: { ...fighter(prompt).escolhas, periciasClasse: ["Arcanismo", "Percepção"] } })
            const draft = await one()
            expect(draft).toMatchObject({ blocks: [], parts: { sheet: { state: "ready" } } })
            expect(promptsOf("sheet")).toHaveLength(1)
            expect((await stored(draft)).sheet.skills).toMatchObject({ Arcanismo: { proficient: true } })
            expect((await approve(item(draft))).approved).toEqual([draft.id])
        } finally {
            await classes.updateOne({ _id: cat.fighter }, { $set: { availableSkills } })
        }
    })
    it("o que é do mestre não chega a nenhum pedido que escreve texto público, e chega ao guia", async () => {
        await one({ portraits: true })
        expect(promptsOf("group")[0]).toContain(TWIST)
        for (const hidden of [TWIST, SECRET]) {
            for (const open of ["concept", "sheet", "story"] as const) expect(promptsOf(open)[0]).not.toContain(hidden)
            expect(promptsOf("guide")[0]).toContain(hidden)
        }
        const portrait = image.generate.mock.calls[0]![0]
        expect(JSON.stringify(portrait)).not.toContain(SECRET)
        // Nem o registro nem a auditoria guardam texto.
        const trail = JSON.stringify([audit.mock.calls, await AuditLog.find().lean()])
        for (const text of [SECRET, HOLDER.secrets, MASTER.ties, "Brann"]) expect(trail).not.toContain(text)
    })
    it("devolve à IA o motivo da recusa e aceita a correção", async () => {
        ai.answers.sheet = (prompt) => (prompt.includes("Por que ela foi recusada") ? fighter(prompt) : { ...fighter(prompt), escolhas: { ...fighter(prompt).escolhas, periciasClasse: ["Arcanismo", "Percepção"] } })
        const draft = await one()
        expect(draft.parts.sheet.state).toBe("ready")
        expect(promptsOf("sheet")).toHaveLength(2)
        expect(promptsOf("sheet")[1]).toContain("Arcanismo não está entre as perícias de Guerreiro")
    })
    it("ficha sem ação de combate pronta volta à IA, e uma que perde o ataque não é aprovada", async () => {
        ai.answers.sheet = (prompt) => {
            const base = fighter(prompt)
            const [sword, mail] = base.escolhas.equipamento
            return prompt.includes("Por que ela foi recusada") ? base : { ...base, escolhas: { ...base.escolhas, equipamento: [{ ...sword, equipado: false }, mail] } }
        }
        const draft = await one()
        expect(promptsOf("sheet")).toHaveLength(2)
        expect(promptsOf("sheet")[1]).toContain("Falta uma ação de combate pronta para rolar")
        expect(draft.blocks).toEqual([])
        await Pregens.updateOne({ _id: draft.pregenId }, { $set: { attacks: [] } })
        expect((await approve(item(draft))).refused[0]!.reasons.join()).toContain("“Espada longa” está em uso, mas sem ataque")
    })
    it("magia de cura não vale como ataque; magia ofensiva com salvaguarda vale", async () => {
        const db = mongoose.connection
        const [cure, burn, hands] = [1, 2, 3].map(() => new mongoose.Types.ObjectId()) as [mongoose.Types.ObjectId, mongoose.Types.ObjectId, mongoose.Types.ObjectId]
        const added = [
            { _id: cure, name: "Palavra Curativa", circle: 1, baseDice: { quantidade: 2, tipo: "d4" }, description: "O alvo recupera 2d4 + seu modificador de conjuração em pontos de vida." },
            { _id: burn, name: "Mãos Flamejantes", circle: 1, baseDice: { quantidade: 3, tipo: "d6" }, description: "Cada criatura faz uma <b>Salvaguarda</b> de Destreza. Se falhar, sofre <b>3d6</b> de dano Ígneo." },
            { _id: hands, name: "Mãos Mágicas", circle: 0, description: "Uma mão espectral aparece." },
        ]
        await db.collection("spells").insertMany(added.map((spell) => ({ school: "Evocação", status: "active", component: ["Verbal"], ...spell })))
        const { spells } = (await db.collection("characterclasses").findOne({ _id: cat.wizard }))!
        await db.collection("characterclasses").updateOne({ _id: cat.wizard }, { $set: { spells: [...spells, ...added.map(({ _id, name, circle }) => ({ id: String(_id), name, circle }))] } })
        try {
            ai.answers.group = ((valid) => (prompt) => ({ members: (valid(prompt) as { members: object[] }).members.map((row) => ({ ...row, class: code(prompt, "C", "Mago") })) }))(ai.answers.group)
            ai.answers.sheet = ((valid) => (prompt) => {
                const base = valid(prompt) as { escolhas: object }
                const second = prompt.includes("Por que ela foi recusada") ? "Mãos Flamejantes" : "Escudo Arcano"
                return { ...base, escolhas: { ...base.escolhas, truques: ["Luz", "Mãos Mágicas"].map((name) => code(prompt, "S", name)), magias: ["Palavra Curativa", second].map((name) => code(prompt, "S", name)) } }
            })(ai.answers.sheet)
            const draft = await one()
            const [asked, retried] = promptsOf("sheet")
            expect(asked).toMatch(/Palavra Curativa \(1º círculo, cura\)/)
            expect(asked).toMatch(/Mãos Flamejantes \(1º círculo, causa dano\)/)
            expect(retried).toContain("Falta uma ação de combate pronta para rolar")
            expect(draft.blocks).toEqual([])
            const { attacks } = await stored(draft)
            expect(attacks.map((row) => [String(row.name).includes("Mãos Flamejantes"), row.attackBonus])).toEqual([[true, ""]])
            // A cura que o mestre põe nos ataques, até de uma magia fora da lista da ficha, também não vale.
            const manual = { name: String(attacks[0]!.name).replaceAll("Mãos Flamejantes", "Palavra Curativa").replaceAll(String(burn), String(cure)), attackBonus: "", damageType: "2d4" }
            await Pregens.updateOne({ _id: draft.pregenId }, { $set: { attacks: [manual] } })
            expect((await load()).drafts[0]).toMatchObject({ stats: { damage: null } })
            expect((await load()).drafts[0]!.warnings.join()).toContain("“Palavra Curativa” cura, mas está nos ataques da ficha")
            await Pregens.updateOne({ _id: draft.pregenId }, { $pull: { spells: { catalogSpellId: cure } } })
            expect((await approve(item(draft))).refused[0]!.reasons.join()).toContain("Falta uma ação de combate pronta para rolar")
        } finally {
            await db.collection("spells").deleteMany({ _id: { $in: [cure, burn, hands] } })
            await db.collection("characterclasses").updateOne({ _id: cat.wizard }, { $set: { spells } })
        }
    })
    it("quem já joga fica fora do pedido que escreve o texto público, e do banco só entra o que os jogadores veem", async () => {
        const [first] = (await generate({ count: 1 })).drafts
        await approve(item(first!))
        // Personagem criado por um jogador, que ainda não apareceu para o grupo.
        await claim(U.A, first!.pregenId!)
        await Characters.updateMany({ campaignId: world.id }, { $set: { "sheet.name": "Vesper", "sheet.class": "Assassina das Sombras" } })
        await Pregens.updateOne({ _id: first!.pregenId }, { $set: { "sheet.name": "Oferecido" } })
        ai.answers.concept = ((valid) => (prompt) => {
            const { members } = valid(prompt) as { members: object[] }
            return { members: members.map((row) => ({ ...row, name: prompt.includes("não está disponível") ? "Doran" : "Vesper" })) }
        })(ai.answers.concept)
        const { drafts } = await generate({ portraits: true })
        // O nome repetido é trocado sem dizer de quem é.
        expect(drafts.at(-1)!.name).toBe("Doran")
        expect(promptsOf("group").at(-1)).toContain("Vesper: Humano, Assassina das Sombras, nível 1")
        const [open, retry] = promptsOf("concept").slice(-2) as [string, string]
        expect(open).toContain("Oferecido")
        expect(open).not.toContain("Vesper")
        for (const prompt of [open, retry, promptsOf("story").at(-1), promptsOf("sheet").at(-1)]) expect(prompt).not.toContain("Assassina das Sombras")
        // Com a escolha desligada, ninguém além do mestre vê o banco.
        await CampaignModel.updateOne({ _id: world.id }, { $set: { "characterOptions.pregens": false } })
        try {
            ai.answers.concept = ((valid) => (prompt) => ({ members: (valid(prompt) as { members: object[] }).members.map((row) => ({ ...row, name: "Ada" })) }))(ai.answers.concept)
            await generate()
            expect(promptsOf("concept").at(-1)).not.toContain("Oferecido")
        } finally {
            await CampaignModel.updateOne({ _id: world.id }, { $unset: { characterOptions: 1 } })
        }
    })
    it("raça que sai do catálogo antes da ficha é trocada só naquele personagem, com aviso", async () => {
        const races = mongoose.connection.collection("races")
        const elf = new mongoose.Types.ObjectId()
        const human = (await races.findOne({ _id: cat.race }))!
        await races.insertOne({ ...human, _id: elf, name: "Elfo", originalName: "Elf" })
        await read(api("generate", "POST", request()), 202)
        // A primeira passada decide o grupo. A ficha ainda não foi pedida.
        await sweep()
        await races.updateOne({ _id: cat.race }, { $set: { status: "inactive" } })
        try {
            await work()
            const [draft] = (await load()).drafts
            expect(draft).toMatchObject({ name: "Brann", summary: "Elfo · Guerreiro · Nível 1", blocks: [], parts: { sheet: { state: "ready" } } })
            expect(draft!.warnings.join()).toContain("A raça “Humano” saiu do catálogo. A IA pôs “Elfo” no lugar.")
            expect(String((await stored(draft!)).sheet.raceRef)).toBe(String(elf))
            const [swap] = promptsOf("swap")
            for (const text of [TWIST, SECRET]) expect(swap).not.toContain(text)
            // Só a lista do que será trocado.
            expect(swap).not.toMatch(/^[CO]\d+ /m)
            expect(promptsOf("swap")).toHaveLength(1)
        } finally {
            await races.deleteOne({ _id: elf })
            await races.updateOne({ _id: cat.race }, { $set: { status: "active" } })
        }
    })
    it("escolha que nunca fica válida para aquele personagem, com os motivos, sem segurar os outros", async () => {
        ai.answers.sheet = (
            (valid) => (prompt) =>
                prompt.includes("Nome: Lia") ? { ...(valid(prompt) as object), escolhas: { truques: ["Truque inventado"] } } : valid(prompt)
        )(ai.answers.sheet)
        const { drafts } = await generate({ count: 2 })
        const [brann, lia] = drafts
        expect(brann!.blocks).toEqual([])
        expect(lia).toMatchObject({ pregenId: null, ready: false, parts: { sheet: { state: "failed", code: "choices" }, story: { state: "waiting" } } })
        expect(lia!.parts.sheet.problems.length).toBeGreaterThan(0)
        expect(await Pregens.countDocuments({ campaignId: world.id })).toBe(1)
        // Refazer com orientação paga outro pedido e segue até o fim.
        resetAi()
        expect(await redo(lia!, "sheet", "Prefira magias simples.")).toMatchObject({ blocks: [], parts: { sheet: { state: "ready" }, guide: { state: "ready" } } })
        expect(promptsOf("sheet").at(-1)).toContain("Prefira magias simples.")
    })
    it("grupo com código inventado é recusado e o pedido pode ser tentado de novo", async () => {
        ai.answers.group = (
            (valid) => (prompt) => {
                const { members } = valid(prompt) as { members: object[] }
                return { members: members.map((row) => ({ ...row, race: "R999" })) }
            }
        )(ai.answers.group)
        const { batches, drafts } = await generate()
        expect(drafts).toEqual([])
        expect(batches).toMatchObject([{ state: "failed" }])
        resetAi()
        await read(api(`batches/${batches[0]!.id}/retry`, "POST", {}, { rev: batches[0]!.revision }))
        await work()
        expect((await load()).drafts).toHaveLength(1)
    })
    it("repetir o mesmo pedido não cria outro grupo", async () => {
        const body = request()
        await Promise.all([api("generate", "POST", body), api("generate", "POST", body)])
        await read(api("generate", "POST", body), 202)
        await work()
        expect([await pregenBatches().countDocuments(), await pregenDrafts().countDocuments(), promptsOf("group").length, promptsOf("concept").length]).toEqual([1, 1, 1, 1])
    })
})

describe("falha e retomada", () => {
    it("o retrato que falha não apaga nada, e dá para usar sem ele", async () => {
        image.fail = "after"
        const draft = await one({ portraits: true })
        expect(draft).toMatchObject({ blocks: [], ready: false, portraitMissing: true, parts: { sheet: { state: "ready" }, story: { state: "ready" }, guide: { state: "ready" }, portrait: { state: "failed" } } })
        const refused = await approve(item(draft, { withoutPortrait: false }))
        expect(refused).toMatchObject({ approved: [], refused: [{ code: "blocked" }] })
        expect(refused.refused[0]!.reasons.join()).toContain("retrato")
        expect((await approve(item(draft))).approved).toEqual([draft.id])
    })
    it("no lote, só o retrato que falhou é refeito e pago de novo", async () => {
        // O pedido sai e a resposta não volta, uma vez só.
        image.generate.mockImplementationOnce(async (input) => {
            await input.privateGeneration!.dispatch()
            throw new Error("rede")
        })
        const { drafts } = await generate({ count: 3, portraits: true })
        const [broken, ...rest] = drafts.filter((row) => row.parts.portrait.state === "failed")
        expect(rest).toEqual([])
        const others = drafts.filter((row) => row.id !== broken!.id)
        expect(others.map((row) => [row.ready, row.blocks])).toEqual([[true, []], [true, []]])
        const before = await Promise.all(others.map(stored))
        const calls = [ai.generate.mock.calls.length, image.generate.mock.calls.length]
        await on(broken!, "resume")
        await work()
        expect((await load()).drafts.every((row) => row.ready)).toBe(true)
        expect([ai.generate.mock.calls.length, image.generate.mock.calls.length]).toEqual([calls[0], calls[1]! + 1])
        expect(await Promise.all(others.map(stored))).toEqual(before)
    })
    it("a história que falha não segura o guia, e continuar não paga de novo o que já ficou pronto", async () => {
        ai.fail = "story"
        const draft = await one()
        expect(draft.parts).toMatchObject({ sheet: { state: "ready" }, story: { state: "failed", code: "provider" }, guide: { state: "ready" } })
        expect(draft.blocks).toContain("Falta a história.")
        expect(JSON.stringify(await load())).not.toContain("conta-privada")
        ai.fail = null
        const before = { sheet: promptsOf("sheet").length, guide: promptsOf("guide").length }
        await on(draft, "resume")
        await work()
        expect((await load()).drafts[0]).toMatchObject({ blocks: [], parts: { story: { state: "ready" } } })
        expect({ sheet: promptsOf("sheet").length, guide: promptsOf("guide").length }).toEqual(before)
    })
    it("queda no meio: a passada seguinte aproveita a resposta paga", async () => {
        await read(api("generate", "POST", request()), 202)
        await sweep()
        const [row] = await pregenDrafts().find().toArray()
        ai.before = async (stage) => {
            // O processo cai logo depois de a ficha ser cobrada.
            if (stage === "story") await pregenDrafts().updateOne({ _id: row!._id }, { $set: { claim: "outro", until: 0 } })
        }
        await sweep()
        ai.before = null
        await work()
        expect(promptsOf("sheet")).toHaveLength(1)
        expect((await load()).drafts[0]!.blocks).toEqual([])
        expect(await Pregens.countDocuments({ campaignId: world.id })).toBe(1)
    })
    it("parar guarda o que já ficou pronto, e descartar tira do banco", async () => {
        await read(api("generate", "POST", request()), 202)
        await sweep()
        const [running] = (await load()).drafts
        await on(running!, "discard", {}, 409)
        await on(running!, "stop")
        const [stopped] = (await load()).drafts
        expect(stopped).toMatchObject({ busy: false, parts: { sheet: { state: "stopped" } } })
        await on(stopped!, "resume")
        await work()
        const [done] = (await load()).drafts
        expect(done!.blocks).toEqual([])
        await on(done!, "discard")
        expect((await load()).drafts).toEqual([])
        expect(await Pregens.countDocuments({ campaignId: world.id, active: true })).toBe(0)
    })
})

describe("refazer", () => {
    it("troca só a parte pedida e guarda o que o mestre mudou nas outras", async () => {
        const draft = await one()
        await edit(draft, { movementSpeed: "12 metros" })
        const now = (await load()).drafts[0]!
        expect(now.parts.sheet.edited).toBe(true)
        const before = await stored(now)
        ai.take = 2
        const after = await stored(await redo(now, "story", "Mais sombria."))
        expect(String(after.sheet.history)).toContain("(2)")
        expect(after.sheet.movementSpeed).toBe("12 metros")
        expect([after.items, after.brief!.holder]).toEqual([before.items, before.brief!.holder])
        expect(promptsOf("story").at(-1)).toContain("Mais sombria.")
        expect([promptsOf("sheet").length, promptsOf("guide").length]).toEqual([1, 1])
    })
    it("refazer a ficha mantém a história e avisa que os textos são de antes", async () => {
        const draft = await one()
        const { sheet } = await stored(draft)
        const after = await redo(draft, "sheet")
        expect((await stored(after)).sheet.history).toBe(sheet.history)
        expect(after.warnings.join()).toContain("A ficha mudou depois de escrever")
    })
    it("o guia refeito lê a ficha como o mestre deixou", async () => {
        const draft = await one()
        expect(promptsOf("guide")[0]).toContain("Espada longa (em uso)")
        const { items, attacks } = await stored(draft)
        const rename = (row: { name: string }) => ({ ...row, name: String(row.name).replaceAll("Espada longa", "Machado do avô") })
        await Pregens.updateOne({ _id: draft.pregenId }, { $set: { items: items.map(rename), attacks: attacks.map(rename), "sheet.hpMax": 77, "sheet.class": "Cavaleiro", "brief.public.concept": "Lenhador aposentado." } })
        await redo((await load()).drafts[0]!, "guide")
        const prompt = promptsOf("guide").at(-1)!
        expect(prompt).toContain("Machado do avô (em uso)")
        expect(prompt).toMatch(/Machado do avô \+5 1d8\+3/)
        for (const text of ["Pontos de vida: 77", "Classe: Cavaleiro. Origem", "Lenhador aposentado.", SECRET]) expect(prompt).toContain(text)
        expect(prompt).not.toContain("Classe: Guerreiro")
        expect(prompt).not.toContain("Espada longa")
    })
    it("não passa por cima do que o mestre escreveu enquanto a IA trabalhava", async () => {
        const draft = await one()
        ai.before = async (stage) => {
            if (stage === "guide") await edit(draft, { holder: { ...HOLDER, motivation: "Escrito pelo mestre." } }, "/brief")
        }
        const after = await redo(draft, "guide")
        expect(after.parts.guide).toMatchObject({ state: "failed", code: "changed" })
        expect((await stored(after)).brief!.holder!.motivation).toBe("Escrito pelo mestre.")
    })
    it("fica fechado enquanto o personagem está com os jogadores", async () => {
        const draft = await one()
        await approve(item(draft))
        const [approved] = (await load()).drafts
        expect(approved).toMatchObject({ approved: true, locked: true })
        expect((await on(approved!, "redo", { part: "story" }, 409)).code).toBe("PREGEN_LOCKED")
    })
})

describe("aprovação", () => {
    it("o jogador vê a ficha e a história, só quem escolhe recebe o guia, e o bloco do mestre não sai do banco", async () => {
        const draft = await one()
        expect((await approve(item(draft))).approved).toEqual([draft.id])
        const secrets = [...Object.values(HOLDER), ...Object.values(MASTER), SECRET]
        const seen = await read(bank(draft.pregenId!, "GET", undefined, { as: U.A }))
        const listed = await read(bank("", "GET", undefined, { as: U.A }))
        expect(listed).toHaveLength(1)
        expect(seen.brief).toMatchObject({ public: { hook: "Procura a cripta." } })
        // Nem o texto nem a indicação de que existe algo escondido.
        for (const text of [...secrets, "holder", "master", "review"]) expect(JSON.stringify([seen, listed])).not.toContain(text)

        const mine = await claim(U.A, draft.pregenId!)
        const own = JSON.stringify(await read(characters(mine._id, "GET", undefined, { as: U.A })))
        expect(own).toContain(HOLDER.secrets)
        for (const text of [...Object.values(MASTER), SECRET]) expect(own).not.toContain(text)
        const other = await (await characters(mine._id, "GET", undefined, { as: U.B })).text()
        const others = await (await characters("", "GET", undefined, { as: U.B })).text()
        for (const text of secrets) expect(other + others).not.toContain(text)
    })
    it("confere tudo de novo: versão antiga, ficha incompleta e pedido repetido", async () => {
        const { drafts } = await generate({ count: 2 })
        const [brann, lia] = drafts as [PregenDraftDto, PregenDraftDto]
        await Pregens.updateOne({ _id: lia.pregenId }, { $set: { items: [] } })
        await edit(brann, { movementSpeed: "12 metros" })
        const first = await approve(item(brann), item(lia))
        expect(first.approved).toEqual([])
        expect(first.refused.map((row) => [row.name, row.code])).toEqual([["Brann", "conflict"], ["Lia", "blocked"]])
        expect(first.refused[1]!.reasons).toContain("Falta o equipamento inicial.")
        // Um personagem com pendência não segura o outro, e repetir a aprovação não muda nada.
        const now = first.drafts.drafts.map((row) => item(row))
        expect((await approve(...now)).approved).toEqual([brann.id])
        const revision = (await stored(brann)).revision
        expect((await approve(now[0]!)).approved).toEqual([brann.id])
        expect((await stored(brann)).revision).toBe(revision)
    })
    it("retrato marcado como “Só mestre” pede confirmação", async () => {
        const draft = await one({ portraits: true })
        await Assets.updateMany({ campaignId: world.id }, { exposure: "master" })
        expect(await approve(item(draft))).toMatchObject({ approved: [], refused: [{ code: "exposure" }] })
        expect((await approve(item(draft, { exposure: true }))).approved).toEqual([draft.id])
    })
    it("referência que saiu do catálogo impede", async () => {
        const draft = await one()
        await mongoose.connection.collection("items").updateOne({ _id: cat.items.sword }, { $set: { status: "inactive" } })
        try {
            const { refused } = await approve(item(draft))
            expect(refused[0]!.reasons.join()).toContain("Espada longa")
        } finally {
            await mongoose.connection.collection("items").updateOne({ _id: cat.items.sword }, { $set: { status: "active" } })
        }
    })
})

describe("na mesa", () => {
    /** O catálogo de teste para no nível 4: completa o 5 e acrescenta um arco. */
    async function levelFive() {
        const db = mongoose.connection
        const bow = new mongoose.Types.ObjectId()
        await db.collection("items").insertOne({ _id: bow, name: "Arco longo", type: "arma", status: "active", description: "Arco.", damageDice: { quantidade: 1, tipo: "d8" }, damageType: "perfurante", properties: [{ description: "Munição (alcance 45/180)" }, { description: "Duas mãos" }] })
        const extra = { level: 5, description: "Ataque Extra" }
        await db.collection("characterclasses").updateOne({ _id: cat.fighter }, { $push: { traits: extra } } as never)
        await db.collection("characterclasses").updateOne({ _id: cat.wizard }, { $set: { "progressionTable.spellSlots.5": { cantrips: 2, preparedSpells: 3, slots: { 1: 4, 2: 3, 3: 2 } } } })
        await db.collection("spells").updateOne({ _id: cat.spells.fireBolt }, { $set: { damageType: "ígneo" } })
        await db.collection("spells").updateOne({ _id: cat.spells.fireball }, { $set: { baseDice: { quantidade: 8, tipo: "d6" } } })
    }
    const talent = (prompt: string, attributes: object) => [{ nivel: 4, talento: code(prompt, "T", "Aperfeiçoamento da pontuação de atributo"), atributos: attributes }]
    const abilities = (list: number[]) => Object.fromEntries(["Força", "Destreza", "Constituição", "Inteligência", "Sabedoria", "Carisma"].map((label, i) => [label, list[i]]))

    it("cinco personagens de nível 5 para uma investigação saem aprovados, com ataque, dano e magia prontos para rolar", async () => {
        await levelFive()
        ai.answers.sheet = (prompt) => {
            const base = fighter(prompt)
            const champion = { ...base.escolhas, subclasse: code(prompt, "U", "Campeão") }
            if (/^Nome: (Brann|Ivo)$/m.test(prompt)) return { ...base, escolhas: { ...champion, talentos: talent(prompt, { "Força": 1, "Constituição": 1 }) } }
            if (prompt.includes("Nome: Teo"))
                return {
                    atributos: abilities([13, 15, 14, 8, 12, 10]),
                    bonus: { Destreza: 2, "Constituição": 1 },
                    escolhas: { ...champion, talentos: talent(prompt, { Destreza: 1, "Constituição": 1 }), equipamento: [{ item: code(prompt, "I", "Arco longo"), equipado: true }] },
                }
            return {
                atributos: abilities([8, 14, 13, 15, 12, 10]),
                bonus: { Destreza: 2, "Constituição": 1 },
                escolhas: {
                    subclasse: code(prompt, "U", "Evocador"),
                    periciasClasse: ["Arcanismo", "Investigação"],
                    talentos: talent(prompt, { "Inteligência": 2 }),
                    truques: [code(prompt, "S", "Raio de Fogo"), code(prompt, "S", "Luz")],
                    magias: ["Mísseis Mágicos", "Escudo Arcano", "Bola de Fogo"].map((name) => code(prompt, "S", name)),
                    equipamento: [{ item: code(prompt, "I", "Pacote de Aventureiro") }],
                    idiomas: ["Comum"],
                },
            }
        }
        const { drafts } = await generate({ count: 5, level: 5, idea: "Uma investigação na vila." })
        expect(drafts.map((row) => [row.name, row.parts.sheet.problems, row.blocks])).toEqual(["Brann", "Lia", "Teo", "Nara", "Ivo"].map((name) => [name, [], []]))
        expect((await approve(...drafts.map((row) => item(row)))).approved).toHaveLength(5)

        /** A rolagem que a mesa monta com a ficha: dados e soma dos bônus. */
        const roll = (doc: { sheet: unknown; attacks: { _id: unknown; name: string }[] }, name: string, kind: "attack" | "damage") => {
            const choice = String(doc.attacks.find((row) => String(row.name).includes(name))!._id)
            const formula = compose({ operation: randomUUID(), key: "character:x", revision: 1, mode: "normal", roll: kind, choice }, doc as never)?.formula
            return formula ? [formula.terms.map((term) => `${term.quantity}${term.dice}`).join("+"), formula.modifierParts.reduce((sum, part) => sum + part.value, 0)] : null
        }
        const [brann, lia, teo, nara, ivo] = drafts as [PregenDraftDto, PregenDraftDto, PregenDraftDto, PregenDraftDto, PregenDraftDto]
        // Quem escolheu joga com a própria cópia.
        const { _id } = await claim(U.A, brann.pregenId!)
        const copy = (await Characters.findById(_id).lean())!
        expect([roll(copy, "Espada longa", "attack"), roll(copy, "Espada longa", "damage")]).toEqual([["1d20", 7], ["1d8", 4]])
        // Arco usa Destreza (18), e não Força (13).
        const archer = await stored(teo)
        expect([roll(archer, "Arco longo", "attack"), roll(archer, "Arco longo", "damage")]).toEqual([["1d20", 7], ["1d8", 4]])
        // O truque cresce com o nível. Bola de Fogo pede salvaguarda: rola o dano, mas não uma jogada de ataque.
        const mage = (await Characters.findById((await claim(U.B, lia.pregenId!))._id).lean())!
        expect([roll(mage, "Raio de Fogo", "attack"), roll(mage, "Raio de Fogo", "damage")]).toEqual([["1d20", 6], ["2d10", 0]])
        expect([roll(mage, "Bola de Fogo", "attack"), roll(mage, "Bola de Fogo", "damage")]).toEqual([null, ["8d6", 0]])
        expect(roll(await stored(nara), "Raio de Fogo", "attack")).toEqual(["1d20", 6])
        expect(roll(await stored(ivo), "Espada longa", "attack")).toEqual(["1d20", 7])
    })
})

describe("custo e métricas", () => {
    it("sem coleta, criar e aprovar funcionam igual", async () => {
        telemetry.configure({ enabled: false })
        const draft = await one({ portraits: true })
        expect(draft).toMatchObject({ ready: true, blocks: [] })
        expect((await approve(item(draft))).approved).toEqual([draft.id])
        expect(results("pregen.generate")).toEqual({})
    })
    it("soma o gasto de cada personagem com o retrato, e o que não tem preço aparece como desconhecido", async () => {
        const draft = await one({ portraits: true })
        // Ficha, história e guia, mais o retrato.
        expect(draft.spent).toEqual({ usd: expect.closeTo(0.11), unknown: 0, calls: 4 })
        ai.usd = null
        // Repetir um nome que já está no banco volta à IA com o motivo.
        ai.answers.concept = (
            (valid) => (prompt) => {
                const { members } = valid(prompt) as { members: object[] }
                return prompt.includes("O nome Brann não está disponível") ? { members: members.map((row) => ({ ...row, name: "Doran" })) } : { members }
            }
        )(ai.answers.concept)
        const { drafts } = await generate()
        expect(drafts.at(-1)!.name).toBe("Doran")
        expect(drafts.at(-1)!.spent).toEqual({ usd: null, unknown: 3, calls: 3 })
    })
    it("conta o lote, cada personagem e a decisão do mestre, sem inventar descarte", async () => {
        const { drafts } = await generate({ count: 2 })
        await approve(item(drafts[0]!))
        // O mesmo pedido de novo não é outra aprovação.
        expect((await approve(item(drafts[0]!))).approved).toEqual([drafts[0]!.id])
        expect(results("pregen.compose")).toEqual({ ok: 1 })
        expect(results("pregen.generate")).toEqual({ ok: 2 })
        expect(results("pregen.approve")).toEqual({ ok: 1 })
        expect(preparation("requests_total", "pregen.generate")).toEqual({ batch: 2 })
        expect(preparation("suggestions_total", "pregens")).toEqual({ accepted: 1 })
    })
    it("aprovação parcial reenviada não conta outro resultado; um pedido novo conta", async () => {
        const [brann, lia] = (await generate({ count: 2 })).drafts as [PregenDraftDto, PregenDraftDto]
        await Pregens.updateOne({ _id: lia.pregenId }, { $set: { items: [] } })
        const operation = randomUUID()
        const sent = () => approveAs(operation, item(brann), item(lia))
        for (const answer of [await sent(), await sent(), ...(await Promise.all([sent(), sent()]))]) expect(answer).toMatchObject({ approved: [brann.id], refused: [{ id: lia.id }] })
        expect(results("pregen.approve")).toEqual({ ok: 1 })
        expect(preparation("suggestions_total", "pregens")).toEqual({ accepted: 1 })
        await approve(item(lia))
        expect(results("pregen.approve")).toEqual({ ok: 1, refused: 1 })
    })
    it("o mesmo pedido, reenviado depois que o marcador expira, não conta de novo", async () => {
        const [brann, lia, ivo] = (await generate({ count: 3 })).drafts as [PregenDraftDto, PregenDraftDto, PregenDraftDto]
        await Pregens.updateOne({ _id: lia.pregenId }, { $set: { items: [] } })
        const whole = randomUUID()
        const partial = randomUUID()
        const sent = async () => {
            expect((await approveAs(whole, item(brann))).approved).toEqual([brann.id])
            expect(await approveAs(partial, item(ivo), item(lia))).toMatchObject({ approved: [ivo.id], refused: [{ id: lia.id }] })
        }
        await sent()
        expect(results("pregen.approve")).toEqual({ ok: 2 })
        // O índice do banco apaga o marcador depois de sete dias.
        expect((await countedOutcomes().deleteMany({ _id: { $in: [whole, partial].map((operation) => `pregen-approve:${world.id}:${operation}`) } })).deletedCount).toBe(2)
        await sent()
        expect(results("pregen.approve")).toEqual({ ok: 2 })
        expect(preparation("suggestions_total", "pregens")).toEqual({ accepted: 2 })
    })
    it.each(["o marcador do pedido", "a marca no personagem"])("banco parado ao gravar %s: a aprovação é confirmada e avisada, e a medição é descartada", async (stuck) => {
        const draft = await one()
        const operation = randomUUID()
        const release = Promise.withResolvers<void>()
        const rows = pregenDrafts()
        const updateMany = rows.updateMany.bind(rows)
        const held = vi.fn(() => release.promise)
        const spy = vi.spyOn(rows, "updateMany").mockImplementation(async (filter, ...rest) => {
            if (stuck === "a marca no personagem" && "approval.operation" in filter) await held()
            return updateMany(filter, ...rest)
        })
        if (stuck === "o marcador do pedido") outcome.hold = held
        publish.mockClear()
        try {
            // A escrita continua parada: só o prazo devolve a resposta.
            expect((await approveAs(operation, item(draft))).approved).toEqual([draft.id])
            expect(held).toHaveBeenCalledTimes(1)
            expect(publish.mock.calls.some(([, name]) => name === CAMPAIGN_EVENTS.pregens)).toBe(true)
            expect(await stored(draft)).toMatchObject({ available: true })
            expect(results("pregen.approve")).toEqual({})
            release.resolve()
            await vi.waitFor(async () => expect(await rows.findOne({ _id: draft.id })).toMatchObject({ approval: { operation, counted: true } }))
        } finally {
            release.resolve()
            spy.mockRestore()
        }
        // A escrita que chegou tarde não conta, nem o reenvio.
        expect((await approveAs(operation, item(draft))).approved).toEqual([draft.id])
        expect(results("pregen.approve")).toEqual({})
    })
    it("reenvio que conta antes do primeiro pedido registra a aprovação dele, e não uma recusa", async () => {
        const [brann, lia] = (await generate({ count: 2 })).drafts as [PregenDraftDto, PregenDraftDto]
        await Pregens.updateOne({ _id: lia.pregenId }, { $set: { items: [] } })
        const operation = randomUUID()
        const sent = () => approveAs(operation, item(brann), item(lia))
        const reached = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        outcome.hold = () => (reached.resolve(), release.promise)
        const first = sent()
        try {
            await reached.promise
            expect(await stored(brann)).toMatchObject({ available: true })
            expect(await sent()).toMatchObject({ approved: [brann.id], refused: [{ id: lia.id }] })
            expect(results("pregen.approve")).toEqual({ ok: 1 })
        } finally {
            release.resolve()
        }
        expect(await first).toMatchObject({ approved: [brann.id], refused: [{ id: lia.id }] })
        expect(results("pregen.approve")).toEqual({ ok: 1 })
        expect(preparation("suggestions_total", "pregens")).toEqual({ accepted: 1 })
        // Outro pedido, com quem já estava aprovado, só recusa: a aprovação não é dele.
        await approve(item(brann), item(lia))
        expect(results("pregen.approve")).toEqual({ ok: 1, refused: 1 })
    })
})
