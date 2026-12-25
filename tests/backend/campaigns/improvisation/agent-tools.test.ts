import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ImprovisationContent } from "@/features/campaigns/improvisation/schema"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { improvisations } from "@/features/campaigns/models/improvisations"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { Characters } from "@/features/campaigns/models/preparation"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { Tokens } from "@/features/campaigns/models/tokens"
import { simulations } from "@/features/campaigns/models/coherence"
import { coherenceRoute } from "@/features/campaigns/server/coherence/route"
import { focusNote } from "@/features/campaigns/server/improvisation/focus"
import { emptyJournalRefs } from "@/features/campaigns/server/journal/agent-refs"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { MonsterModel } from "@/features/monsters/models/monster"
import { createOpexDynamicTurn } from "@/features/opex-agent/server/dynamic-tools"
import { decideAction, requestConfirmation } from "@/features/opex-agent/server/confirmations"
import { withCampaignContext, type OpexServerScope } from "@/features/opex-agent/server/scope"
import { enabledOpexTools, findOpexTool, needsConfirmation } from "@/features/opex-agent/server/tools/registry"
import type { OpexToolContext } from "@/features/opex-agent/server/tools/define"
import { OpexPendingAction, OpexSession } from "@/lib/db/models/Opex"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, U } from "../world/mocks"

const m = vi.hoisted(() => ({ followUp: vi.fn(), permissions: ["campaigns.play", "campaigns.journal.agent"] }))
vi.mock("@/lib/db", async () => ({ ...(await import("../world/mocks")).db, AcaoAuditoria: { EXECUTAR: "EXECUTAR", ABORTAR: "ABORTAR" } }))
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))
vi.mock("@/features/opex-agent/server/runner", () => ({ queueFollowUp: m.followUp }))
vi.mock("@/features/opex-agent/server/scope", async (original) => ({
    ...(await original<typeof import("@/features/opex-agent/server/scope")>()),
    reloadScopeActor: async (actor: { id: string }) => ({ ...actor, permissions: m.permissions }),
}))

setupWorld()
const S = P("Descida")
const GATE = P("Portão")
const ALL = ["campaigns.play", "campaigns.journal.agent"]
beforeEach(async () => {
    m.permissions = ALL
    await Promise.all([improvisations().deleteMany({}), plays().deleteMany({}), playNotes().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({}), Characters.deleteMany({}), Tokens.deleteMany({}), MonsterModel.collection.deleteMany({}), OpexPendingAction.deleteMany({}), OpexSession.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida"), add("Altar", "scene", "Descida")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    const row = { campaignId: world.id, sessionId: S, sceneId: GATE, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 }
    await sessionBlocks().insertMany([
        { ...row, _id: P("runas"), order: 0, content: { ...emptyBlock("aloud"), text: "Runas brilham." } },
        { ...row, _id: P("chave"), order: 1, content: { ...emptyBlock("clue", "A chave"), truth: "Está no poço.", ways: [{ id: randomUUID(), text: "Procurar no poço", source: null, sceneId: null }] } },
    ])
})

const actorOf = (id: string, over: object = {}) => ({ kind: "user" as const, actor: { id, name: id, role: "user" as const, permissions: ALL, ...over } })
const scopeOf = (user = U.gm, campaign = world.id, over: object = {}) => withCampaignContext(actorOf(user, over), campaign)
const contextOf = (scope: OpexServerScope): OpexToolContext => ({ sessionId: "s", actorId: U.gm, scope, journalRefs: emptyJournalRefs() })
type Result = Record<string, unknown> & { improvisacaoId: string; revisao: number }
async function run(name: string, input: unknown = {}, scope?: OpexServerScope): Promise<Result> {
    const tool = findOpexTool(name)!
    return (await tool.execute(tool.input.parse(input), contextOf(scope ?? (await scopeOf())))) as Result
}
const playApi = caller("plays", playsRoute as unknown as Handler)
async function start() {
    const { play } = (await read(playApi("", "POST", { sessionId: S }, { operation: op() }), 201)) as { play: { id: string } }
    await read(playApi(`${play.id}/current`, "POST", { sceneId: GATE, sceneRevision: null }, { rev: 0, operation: op() }))
    return play.id
}
const stored = async (id: string): Promise<ImprovisationContent> => (await improvisations().findOne({ _id: id }))!.content
const written = () => Promise.all([JournalEntries.countDocuments({ campaignId: world.id }), sessionBlocks().countDocuments({ campaignId: world.id })])

const PREP = ["get_campaign_play_context", "get_campaign_script_scene", "assess_campaign_encounter", "prepare_campaign_improvisation", "update_campaign_improvisation", "incorporate_campaign_improvisation"]
const shopInput = (city: string) => ({
    tipo: "merchant",
    titulo: "Empório da Coruja",
    registros: [
        { chave: "dono", tipo: "npc", nome: "Bram", texto: "Fala rápido.", relacoes: [{ com: "loja", rotulo: "dono de" }] },
        { chave: "loja", tipo: "location", nome: "Empório da Coruja", texto: "Uma loja torta.", estoque: [{ item: "Corda", preco: "1 PO", quantidade: 3 }], relacoes: [{ com: city, rotulo: "fica em" }] },
        { chave: "boato", tipo: "clue", nome: "A luz no moinho", texto: "Dizem que há luz.", segredo: "É a bruxa.", relacoes: [{ com: city, rotulo: "ouvido em" }] },
    ],
    npcs: [{ nome: "Bram", registro: "dono", quer: "Vender rápido." }],
})

describe("quem recebe as ferramentas", () => {
    it("só o mestre, com a campanha aberta; ninguém mais as alcança nem pelo nome", async () => {
        const names = async (scope: OpexServerScope) => enabledOpexTools([], "user", scope).map((tool) => tool.name)
        expect(await names(await scopeOf())).toEqual(expect.arrayContaining(PREP))
        const outsiders: OpexServerScope[] = [await scopeOf(U.A), actorOf(U.gm), await scopeOf(U.admin), await scopeOf(U.gm, world.id, { permissions: ["campaigns.play"] }), await scopeOf(U.gm, world.id, { realUserId: U.admin }), { kind: "anonymous", anonymousId: "x" }]
        for (const scope of outsiders) {
            expect((await names(scope)).filter((name) => PREP.includes(name))).toEqual([])
            for (const name of PREP.filter((item) => item.startsWith("get_"))) await expect(run(name, {}, scope)).rejects.toThrow("Só o mestre")
        }
        // Com as ferramentas sob demanda, o índice do jogador nem cita o grupo.
        expect(JSON.stringify(createOpexDynamicTurn(enabledOpexTools([], "user", await scopeOf(U.A))))).not.toContain("improvisation")
        // Papel de administrador não abre a preparação de outra pessoa.
        expect(await names(await scopeOf(U.admin, world.id, { role: "admin", permissions: ["*"] }))).not.toEqual(expect.arrayContaining(PREP))
    })

    it("preparar nunca espera confirmação; incorporar sempre espera, mesmo com o ajuste desligado", () => {
        for (const name of PREP.slice(0, 3)) expect(needsConfirmation(findOpexTool(name)!, { [name]: true })).toBe(false)
        for (const name of PREP.slice(3, 5)) expect(needsConfirmation(findOpexTool(name)!)).toBe(false)
        expect(needsConfirmation(findOpexTool(PREP[5]!)!, { [PREP[5]!]: false })).toBe(true)
    })
})

describe("ler a situação", () => {
    it("traz a cena em jogo, o que falta descobrir e o roteiro com as revisões", async () => {
        await start()
        const now = await run("get_campaign_play_context")
        expect(now).toMatchObject({ partida: { titulo: "Descida", cenaEmJogo: { cena: GATE, titulo: "Portão" } }, sessao: { sessao: S }, cenas: [{ titulo: "Portão" }, { titulo: "Altar" }], pistas: [{ bloco: P("chave"), descoberta: false, cena: "Portão" }] })
        const scene = await run("get_campaign_script_scene")
        expect(scene).toMatchObject({ cena: GATE, trechos: [{ bloco: P("runas"), revisao: 1, conteudo: { text: "Runas brilham." } }, { bloco: P("chave") }] })
    })
    it("sem partida, mostra a próxima sessão; cena de fora é recusada", async () => {
        expect(await run("get_campaign_play_context")).toMatchObject({ partida: null, sessao: { sessao: S } })
        await expect(run("get_campaign_script_scene")).rejects.toThrow("Não há cena em jogo")
        await expect(run("get_campaign_script_scene", { cena: randomUUID() })).rejects.toThrow("não está no plano")
    })
})

describe("hipótese aberta no E se…", () => {
    it("nada do que o Opex lê da preparação a mostra", async () => {
        const bram = await addEntry({ title: "Bram", kind: "npc", status: "alive" })
        const simulation = caller("coherence", coherenceRoute as unknown as Handler)
        await start()
        const reads = async () => JSON.stringify([await run("get_campaign_play_context"), await run("get_campaign_script_scene")])
        const before = await reads()
        const { revision } = (await read(simulation("simulation"))) as { revision: number }
        await read(simulation("simulation", "PUT", { hypothesis: { type: "being", entryId: bram.id, status: "dead" }, context: "HIPOTESE-DO-MESTRE" }, { rev: revision }))
        expect(JSON.stringify(await simulations().find({}).toArray())).toContain("HIPOTESE-DO-MESTRE")
        expect(await reads()).toBe(before)
    })
})

describe("preparar", () => {
    it("monta a loja com comerciante, estoque e rumor ligados à cidade, sem tocar na campanha", async () => {
        const city = await addEntry({ title: "Vallaki", kind: "location" })
        await start()
        const before = await written()
        const made = await run("prepare_campaign_improvisation", shopInput(city.id))
        expect(made).toMatchObject({ campanhaId: world.id, revisao: 1, situacao: "Rascunho", cena: "Portão", registros: [{ chave: "dono" }, { chave: "loja", itensNoEstoque: 1 }, { chave: "boato" }] })
        // O segredo não volta para o texto da conversa.
        expect(JSON.stringify(made)).not.toContain("bruxa")
        const { records, blocks } = await stored(made.improvisacaoId)
        const [owner, shop, rumor] = records
        expect(owner!.relations).toEqual([{ entryId: shop!.id, label: "dono de" }])
        expect([shop!.relations[0]!.entryId, rumor!.relations[0]!.entryId]).toEqual([city.id, city.id])
        expect(blocks[0]!.content).toMatchObject({ kind: "npc", title: "Bram", ref: { type: "entry", id: owner!.id }, objective: "Vender rápido." })
        expect(await written()).toEqual(before)
    })

    it("diz o que falta e recusa referência inventada, sem guardar nada", async () => {
        const [, shop, rumor] = shopInput(new Types.ObjectId().toHexString()).registros
        await expect(run("prepare_campaign_improvisation", { tipo: "merchant", titulo: "Loja", registros: [{ ...shop, relacoes: [] }] })).rejects.toThrow("Falta o comerciante")
        await expect(run("prepare_campaign_improvisation", { tipo: "rumor", titulo: "Boato", registros: [rumor] })).rejects.toThrow("não existe nesta campanha")
        await expect(run("prepare_campaign_improvisation", { tipo: "rumor", titulo: "Boato", registros: [{ ...rumor, relacoes: [{ com: "Vallaki", rotulo: "em" }] }] })).rejects.toThrow("Vallaki")
        await expect(run("prepare_campaign_improvisation", { tipo: "chase", titulo: "Fuga", encontros: [{ nome: "Fuga", testes: [] }] })).rejects.toThrow("perseguição")
        await expect(run("prepare_campaign_improvisation", { tipo: "npc", titulo: "X", campanhaId: world.other })).rejects.toThrow()
        expect(await improvisations().countDocuments({})).toBe(0)
    })

    it("um encontro com criaturas do catálogo já sai com a dificuldade estimada", async () => {
        const goblin = await MonsterModel.collection.insertOne({ name: "Goblin", status: "active", challengeRating: "1/4" } as never)
        await Characters.create({ campaignId: world.id, createdBy: U.A, memberId: world.a, operation: op(), sheet: { name: "Lia", slug: "lia", userId: U.A, level: 3 } })
        const made = await run("prepare_campaign_improvisation", { tipo: "encounter", cena: GATE, titulo: "Emboscada", encontros: [{ nome: "Emboscada", natureza: "combat", participantes: [{ nome: "Goblin", registro: `monstro:${goblin.insertedId}`, quantidade: 2 }] }] })
        expect(made).toMatchObject({ trechos: [{ titulo: "Emboscada", dificuldadeEstimada: expect.any(String) }] })
        expect(JSON.stringify(made)).not.toContain("Sem dados")
    })

    it("adaptar e recuperar uma pista partem do trecho lido e guardam o que não mudou", async () => {
        const swap = { substitui: { bloco: P("chave"), revisao: 1 } }
        const made = await run("prepare_campaign_improvisation", { tipo: "clue", cena: GATE, titulo: "A chave de novo", pistas: [{ ...swap, caminhos: [{ texto: "O guarda a vende" }] }] })
        expect((await stored(made.improvisacaoId)).blocks[0]).toMatchObject({ replaces: { id: P("chave"), revision: 1 }, content: { title: "A chave", truth: "Está no poço.", ways: [{ text: "O guarda a vende" }] } })
        await sessionBlocks().updateOne({ _id: P("chave") }, { $set: { revision: 2 } })
        await expect(run("prepare_campaign_improvisation", { tipo: "clue", cena: GATE, titulo: "Tarde", pistas: [{ ...swap, verdade: "x" }] })).rejects.toThrow("mudou depois da leitura")
    })

    it("refazer mantém a identidade dos registros e respeita a edição do mestre", async () => {
        const city = await addEntry({ title: "Vallaki", kind: "location" })
        const input = shopInput(city.id)
        const { tipo: _tipo, ...rest } = input
        const made = await run("prepare_campaign_improvisation", input)
        const before = await stored(made.improvisacaoId)
        const next = await run("update_campaign_improvisation", { improvisacaoId: made.improvisacaoId, revisao: 1, ...rest, npcs: [{ trecho: before.blocks[0]!.id, atitude: "Desconfiado" }] })
        const after = await stored(made.improvisacaoId)
        expect(next.revisao).toBe(2)
        expect(after.records.map((row) => row.id)).toEqual(before.records.map((row) => row.id))
        expect(after.blocks[0]).toMatchObject({ id: before.blocks[0]!.id, content: { objective: "Vender rápido.", attitude: "Desconfiado" } })
        await expect(run("update_campaign_improvisation", { improvisacaoId: made.improvisacaoId, revisao: 1, ...rest })).rejects.toMatchObject({ code: "REVISION_CONFLICT" })
    })

    it("campanha arquivada não recebe improviso", async () => {
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await expect(run("prepare_campaign_improvisation", { tipo: "npc", titulo: "Bram", registros: [{ chave: "a", tipo: "npc", nome: "Bram" }] })).rejects.toMatchObject({ code: "ARCHIVED" })
    })
})

describe("incorporar com confirmação", () => {
    async function ask(extra: object = {}) {
        const city = await addEntry({ title: "Vallaki", kind: "location" })
        await start()
        const { improvisacaoId } = await run("prepare_campaign_improvisation", shopInput(city.id))
        const scope = await scopeOf()
        const session = await OpexSession.create({ userId: U.gm, title: "Mesa", status: "idle", nextSeq: 0, messageCount: 0 })
        const confirmation = await requestConfirmation(String(session._id), new Types.ObjectId().toHexString(), findOpexTool("incorporate_campaign_improvisation")!, { improvisacaoId, revisao: 1, ...extra }, "call", contextOf(scope))
        return { improvisacaoId, scope, confirmation, decide: (decision: "confirm" | "cancel", screen: string | null) => decideAction(confirmation.actionId, decision, U.gm, actorOf(U.gm), screen) }
    }
    const statusOf = async (id: string) => (await improvisations().findOne({ _id: id }))!.status

    it("o cartão diz o que entra e onde; confirmado, entra uma vez e a auditoria não cita a preparação", async () => {
        const { improvisacaoId, confirmation, decide } = await ask()
        expect(confirmation.summary).toBe("Incorporar “Empório da Coruja” na cena “Portão”: cria 3 registros no diário, só para o mestre; leva 1 trecho para o roteiro. Nada é revelado aos jogadores; fichas e retratos continuam no Elenco.")
        expect(await statusOf(improvisacaoId)).toBe("draft")
        audit.mockClear()
        expect(await decide("confirm", world.id)).toMatchObject({ status: "confirmed", error: null })
        expect(await statusOf(improvisacaoId)).toBe("incorporated")
        expect(await JournalEntries.countDocuments({ campaignId: world.id, publication: null, "visibility.mode": "master" })).toBe(4)
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/Empório|Bram|moinho|bruxa/)
        await expect(decide("confirm", world.id)).rejects.toMatchObject({ code: "OPEX_ACTION_DECIDED" })
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(4)
    })

    it("o diário mudou entre o cartão e o clique: valem os registros que o cartão mostrou", async () => {
        const known = await addEntry({ title: "Bram", kind: "npc", body: "O velho Bram." })
        const { improvisacaoId, confirmation, decide } = await ask()
        expect(confirmation.summary).toContain("usa “Bram”, que já existe")
        // O escolhido ganha outro nome, e aparece alguém com o nome de um registro que o cartão disse criar.
        await JournalEntries.updateOne({ _id: known.id }, { $set: { "draft.title": "Ezmerelda" } })
        const shop = await addEntry({ title: "Empório da Coruja", kind: "location" })
        expect(await decide("confirm", world.id)).toMatchObject({ status: "confirmed", error: null })
        const { entries } = (await improvisations().findOne({ _id: improvisacaoId }))!.result!
        expect(entries.filter((row) => !row.created).map((row) => row.entryId)).toEqual([known.id])
        expect(entries.map((row) => row.entryId)).not.toContain(shop.id)
    })

    it("o registro escolhido sumiu depois do cartão: recusa sem criar outro no lugar", async () => {
        const known = await addEntry({ title: "Bram", kind: "npc" })
        const { improvisacaoId, decide } = await ask()
        await JournalEntries.deleteOne({ _id: known.id })
        const before = await written()
        expect(await decide("confirm", world.id)).toMatchObject({ status: "failed" })
        expect(await written()).toEqual(before)
        expect(await statusOf(improvisacaoId)).toBe("draft")
    })

    it("nem chega a pedir confirmação se o texto sobre quem já existe se perderia", async () => {
        await addEntry({ title: "Bram", kind: "npc" })
        await expect(ask({ destino: { tipo: "mundo" } })).rejects.toThrow("“Bram” se perderia")
        expect(await OpexPendingAction.countDocuments({})).toBe(0)
    })

    it("trocar de campanha com a confirmação aberta não grava nada e deixa a ação valendo na dela", async () => {
        const { improvisacaoId, decide } = await ask()
        const before = await Promise.all([written(), JournalEntries.countDocuments({ campaignId: world.other })])
        for (const screen of [world.other, null]) await expect(decide("confirm", screen)).rejects.toMatchObject({ status: 409, code: "OPEX_ACTION_OTHER_CAMPAIGN" })
        expect(await Promise.all([written(), JournalEntries.countDocuments({ campaignId: world.other })])).toEqual(before)
        expect(await statusOf(improvisacaoId)).toBe("draft")
        expect(m.followUp).not.toHaveBeenCalled()
        expect(await decide("confirm", world.id)).toMatchObject({ status: "confirmed" })
        expect(await JournalEntries.countDocuments({ campaignId: world.other })).toBe(0)
    })

    it("permissão revogada ou vínculo trocado antes do clique recusam; cancelar vale em qualquer tela", async () => {
        const { improvisacaoId, decide } = await ask()
        m.permissions = ["campaigns.play"]
        await expect(decide("confirm", world.id)).rejects.toMatchObject({ status: 403 })
        m.permissions = ALL
        await MemberModel.updateOne({ campaignId: world.id, userId: U.gm }, { $set: { status: "removed" } })
        await expect(decide("confirm", world.id)).rejects.toMatchObject({ status: 403 })
        const cancelled = await decide("cancel", world.other)
        expect(cancelled.status).toBe("cancelled")
        expect(cancelled.summary).not.toContain("Empório")
        expect(await statusOf(improvisacaoId)).toBe("draft")
    })

    it("o mestre mudou o rascunho depois do pedido: falha sem gravar", async () => {
        const { improvisacaoId, decide } = await ask()
        await improvisations().updateOne({ _id: improvisacaoId }, { $set: { revision: 2 } })
        const before = await written()
        expect(await decide("confirm", world.id)).toMatchObject({ status: "failed" })
        expect(await written()).toEqual(before)
    })
})

describe("foco da tela", () => {
    it("o mestre leva cena, registro e token; o que é de fora é ignorado com aviso", async () => {
        const city = await addEntry({ title: "Vallaki", kind: "location" })
        await Tokens.create([{ campaignId: world.id, sceneId: "a", id: "t1", live: { name: "Strahd" } }, { campaignId: world.other, sceneId: "b", id: "t2", live: { name: "Intruso" } }] as never)
        const refs = emptyJournalRefs()
        const note = await focusNote(await scopeOf(), [{ kind: "scene", id: GATE }, { kind: "entry", id: city.id }, { kind: "token", id: "t1" }, { kind: "token", id: "t2" }, { kind: "scene", id: randomUUID() }], refs)
        expect(note).toContain(`cena do roteiro "Portão" (cena ${GATE})`)
        expect(note).toContain("Vallaki")
        expect(note).toContain('token "Strahd"')
        expect(note).toContain("foi ignorada")
        expect(note).not.toContain("Intruso")
        expect([...refs.campaigns]).toEqual([world.id])
    })
    it("o jogador só leva o que já lê no diário, com o título que ele vê", async () => {
        const [open, secret] = [await addEntry({ title: "Taverna", kind: "location", visibility: party }), await addEntry({ title: "Covil da bruxa", kind: "location" })]
        await Tokens.create([{ campaignId: world.id, sceneId: "a", id: "t1", live: { name: "Strahd" } }] as never)
        const refs = emptyJournalRefs()
        const note = await focusNote(await scopeOf(U.A), [{ kind: "scene", id: GATE }, { kind: "token", id: "t1" }, { kind: "entry", id: open.id }, { kind: "entry", id: secret.id }], refs)
        expect(note).toContain("Taverna")
        expect(note).not.toMatch(/bruxa|Strahd|Portão/)
        expect([...refs.entries]).toEqual([open.id])
        expect(await focusNote(actorOf(U.gm), [{ kind: "scene", id: GATE }], refs)).toBeNull()
    })
})
