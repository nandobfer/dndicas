import { randomUUID } from "node:crypto"
import mongoose, { Types } from "mongoose"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TimeRequest } from "@/features/campaigns/improvisation/time"
import type { ImprovisationDto, ImprovisationsDto } from "@/features/campaigns/improvisation/types"
import { CampaignModel } from "@/features/campaigns/models"
import { CombatFacts } from "@/features/campaigns/models/combat-facts"
import { Combats } from "@/features/campaigns/models/combats"
import { encounters } from "@/features/campaigns/models/encounters"
import { improvisationIndexes, improvisations } from "@/features/campaigns/models/improvisations"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { Characters } from "@/features/campaigns/models/preparation"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import type { PaceSettings } from "@/features/campaigns/play/types"
import { improvisationsRoute } from "@/features/campaigns/server/improvisation/route"
import { emptyJournalRefs } from "@/features/campaigns/server/journal/agent-refs"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { decideAction, requestConfirmation } from "@/features/opex-agent/server/confirmations"
import { queueFollowUp } from "@/features/opex-agent/server/runner"
import { compactToolOutput } from "@/features/opex-agent/server/tool-runtime"
import { countTimeRequest } from "@/features/opex-agent/server/time-outcome"
import { withCampaignContext, type OpexServerScope } from "@/features/opex-agent/server/scope"
import type { OpexTimeTurn, OpexToolContext } from "@/features/opex-agent/server/tools/define"
import { findOpexTool } from "@/features/opex-agent/server/tools/registry"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { OpexPendingAction, OpexSession } from "@/lib/db/models/Opex"
import { fresh, outcomes, published } from "../../telemetry/signals"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, journal, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

/** Improvisar dentro do tempo (DND-176), do que o modelo manda até o roteiro. */

const m = vi.hoisted(() => ({ permissions: ["campaigns.play", "campaigns.journal.agent"] }))
vi.mock("@/lib/db", async () => ({ ...(await import("../world/mocks")).db, AcaoAuditoria: { EXECUTAR: "EXECUTAR", ABORTAR: "ABORTAR" } }))
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))
vi.mock("@/features/opex-agent/server/runner", () => ({ queueFollowUp: vi.fn() }))
vi.mock("@/features/opex-agent/server/scope", async (original) => ({
    ...(await original<typeof import("@/features/opex-agent/server/scope")>()),
    reloadScopeActor: async (actor: { id: string }) => ({ ...actor, permissions: m.permissions }),
}))

setupWorld()
const MIN = 60_000
const START = new Date(2026, 11, 25, 19).getTime()
const after = (minutes: number) => vi.setSystemTime(START + minutes * MIN)
const S = P("Descida")
const [GATE, HALL, ALTAR] = [P("Portão"), P("Salão"), P("Altar")]
const paceId = (scene: string) => P(`tempo-${scene}`)
beforeEach(async () => {
    m.permissions = ["campaigns.play", "campaigns.journal.agent"]
    fresh()
    vi.useFakeTimers({ toFake: ["Date"], now: START })
    await Promise.all([improvisations(), plays(), playNotes(), sessionPreps(), sessionBlocks(), sessionVersions(), encounters()].map((rows) => rows.deleteMany({})))
    await Promise.all([CampaignPlans.deleteMany({}), Characters.deleteMany({}), Combats.deleteMany({}), CombatFacts.deleteMany({}), OpexPendingAction.deleteMany({}), OpexSession.deleteMany({})])
    await improvisationIndexes()
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida"), add("Salão", "scene", "Descida"), add("Altar", "scene", "Descida")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    const row = { campaignId: world.id, sessionId: S, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 }
    const pace = (scene: string, minutes: number) => ({ ...row, _id: paceId(scene), sceneId: P(scene), order: 0, content: { ...emptyBlock("pace"), minutes, required: true } })
    await sessionBlocks().insertMany([pace("Portão", 60), pace("Salão", 60), pace("Altar", 60), { ...row, _id: P("chave"), sceneId: GATE, order: 1, content: { ...emptyBlock("clue", "A chave"), truth: "Está no poço." } }, { ...row, _id: P("guarda"), sceneId: GATE, order: 2, content: emptyBlock("encounter", "Os guardas") }] as never)
})
afterEach(() => void vi.useRealTimers())

const ALL = ["campaigns.play", "campaigns.journal.agent"]
const actorOf = (id: string, over: object = {}) => ({ kind: "user" as const, actor: { id, name: id, role: "user" as const, permissions: ALL, ...over } })
const scopeOf = (user = U.gm, over: object = {}, campaign = world.id) => withCampaignContext(actorOf(user, over), campaign)
const turnOf = (request: TimeRequest | null): OpexTimeTurn => ({ request, startedAt: Date.now(), outcome: "none" })
const contextOf = (scope: OpexServerScope, time?: OpexTimeTurn): OpexToolContext => ({ sessionId: "s", actorId: U.gm, scope, journalRefs: emptyJournalRefs(), ...(time ? { time } : {}) })
async function run<T = Record<string, unknown>>(name: string, input: unknown = {}, time?: OpexTimeTurn, scope?: OpexServerScope): Promise<T> {
    const tool = findOpexTool(name)!
    return (await tool.execute(tool.input.parse(input), contextOf(scope ?? (await scopeOf()), time))) as T
}
interface Made {
    improvisacaoId: string
    pedidoId: string
    limite: string
    impasse?: string
    aviso: string
    opcoes: { improvisacaoId: string; soma: string; tempo: string }[]
}
interface Context {
    situacao: string
    tempo: { acompanhado: boolean; resta?: string; minutosPorPedido?: Record<string, number | null> } | null
    fatos: { chave: string; texto: string }[]
    grupo: Record<string, unknown>[]
    combateEmCurso: boolean
    saidasPreparadas?: Record<string, unknown>[]
    oQueOsJogadoresSabem: unknown[]
}
const context = () => run<Context>("get_campaign_play_context")

const playApi = caller("plays", playsRoute as unknown as Handler)
const api = caller("improvisations", improvisationsRoute as unknown as Handler)
let playId = ""
const command = (path: string, body: unknown, rev = 0) => read(playApi(`${playId}/${path}`, "POST", body, { rev, operation: op() }))
const toScene = async (sceneId: string) => command("current", { sceneId, sceneRevision: null }, (await plays().findOne({ _id: playId }))!.current.revision)
const mark = async (sceneId: string, value: string) => command(`scenes/${sceneId}`, { mark: value, currentRevision: null }, (await plays().findOne({ _id: playId }))!.scenes[sceneId]?.revision ?? 0)
const note = (text: string, id: string = randomUUID()) => command("notes", { id, kind: "note", text, sceneId: GATE })
async function start(settings: Partial<PaceSettings> | null = {}) {
    playId = ((await read(playApi("", "POST", { sessionId: S }, { operation: op() }), 201)) as { play: { id: string } }).play.id
    await toScene(GATE)
    if (settings) await command("pace/settings", { on: true, end: { type: "played", minutes: 240 }, climax: ALTAR, reserves: {}, epilogue: 15, ...settings })
}
/** O desvio do critério de aceite: o grupo fez as pazes e o Salão não vai acontecer. Sem tempo guardado, salvo no caso que o confere. */
async function detour(settings: Partial<PaceSettings> = { climax: null, epilogue: 0 }) {
    await start(settings)
    await note("O grupo fez as pazes com os guardas")
    await command(`clues/${P("chave")}`, { found: true, sceneId: GATE })
}
const request = (over: Partial<TimeRequest> = {}): TimeRequest => ({ requestId: randomUUID(), action: "end", minutes: 30, told: "", place: { sessionId: S, sceneId: GATE }, ...over })
const option = (titulo: string, minutos: number, over: object = {}) => ({ titulo, transicao: "Os guardas abrem o portão.", passos: [{ texto: "O capitão oferece um acordo.", minutos }], consequencias: "A cripta continua fechada.", ...over })
const factKey = async (part: string) => (await context()).fatos.find(({ texto }) => texto.includes(part))!.chave
async function prepare(options: object[], asked: TimeRequest = request(), over: object = {}, turn = turnOf(asked)) {
    const { situacao, fatos } = await context()
    return run<Made>("prepare_campaign_time_options", { acao: "end", situacao, opcoes: options.map((row) => ({ fatos: fatos.slice(0, 1).map(({ chave }) => chave), ...row })), ...over }, turn)
}
const get = (id: string) => read(api(id)) as Promise<ImprovisationDto>
const rows = (requestId: string, status = "all") => (read(api(`?request=${requestId}&status=${status}`)) as Promise<ImprovisationsDto>).then(({ items }) => items)
const act = async (id: string, what: string, status = 200, body: unknown = {}) => read(api(what === "delete" ? id : `${id}/${what}`, what === "delete" ? "DELETE" : "POST", body, { rev: (await improvisations().findOne({ _id: id }))!.revision }), status) as Promise<ImprovisationDto & { code: string; error: string }>
const paceOf = async (sceneId: string) => (await sessionBlocks().findOne({ campaignId: world.id, sceneId, "content.kind": "pace" }))!.content as unknown as { minutes: number; required: boolean }
/** O que a preparação e a partida guardam, para provar que nada mudou. */
const snapshot = async () => JSON.stringify([await sessionBlocks().find({}).sort({ _id: 1 }).toArray(), await playNotes().find({}).toArray(), await plays().find({}).toArray(), (await Combats.find({}).lean()).length])
const proposals = (outcome: string) => published("dndicas_campaign_pacing_proposals_total", { outcome })

describe("depois de um desvio, um final em 30 minutos", () => {
    it("o agente recebe o que aconteceu, o que resta e o estado do grupo", async () => {
        await detour({})
        await Characters.collection.insertOne({ campaignId: world.id, memberId: world.a, name: "Lia", active: true, conditions: ["poisoned"], sheet: { name: "Lia", level: 5, hpCurrent: 7, hpMax: 30, spellSlots: { 1: { total: 4, used: 3 } }, resourceCharges: [{ name: "<p>Fúria</p>", total: 3, used: 3 }, { name: "Inspiração", total: 4, used: 1 }, { name: "Sem carga", total: 0, used: 0 }] } } as never)
        after(120)
        const now = await context()
        expect(now.fatos.map(({ texto }) => texto)).toEqual(expect.arrayContaining(["O grupo fez as pazes com os guardas", "Pista “A chave” descoberta"]))
        expect(now.tempo).toMatchObject({ acompanhado: true, guardadoParaEpilogo: "15 min", minutosPorPedido: { end: 120, climax: 120, shorten: 45 } })
        expect(now.grupo).toEqual([expect.objectContaining({ personagem: "Lia", nivel: 5, vida: "7 de 30", espacosDeMagia: ["nível 1: 1 de 4"], recursos: [{ nome: "Fúria", restam: "0 de 3" }, { nome: "Inspiração", restam: "3 de 4" }] })])
        expect(now.combateEmCurso).toBe(false)
    })

    it("guarda opções que partem dos fatos, com a soma feita no servidor, sem tocar no roteiro nem na partida", async () => {
        await detour()
        after(120)
        const fact = await factKey("fez as pazes")
        const before = await snapshot()
        publish.mockClear()
        const asked = request()
        const made = await prepare([option("O acordo", 25, { fatos: [fact], estimativas: [{ cena: HALL, opcional: true }] }), option("A despedida", 30, { fatos: [fact] }), option("A cerimônia", 45, { fatos: [fact] })], asked)
        expect(made).toMatchObject({ campanhaId: world.id, pedidoId: asked.requestId, limite: "30 min", opcoes: [{ soma: "25 min", tempo: "Cabe" }, { soma: "30 min", tempo: "Cabe" }, { soma: "45 min", tempo: "Passa 15 min" }] })
        expect(await snapshot()).toBe(before)
        expect(await rows(asked.requestId)).toMatchObject([
            { kind: "time", status: "draft", content: { time: { facts: [{ key: fact, text: "O grupo fez as pazes com os guardas" }], scenes: [{ sceneId: HALL, minutes: 60, required: false, before: { minutes: 60, required: true } }] } }, time: { option: 0, total: 25, left: 30, fit: { type: "fits" }, stale: [], siblings: 2 } },
            { time: { fit: { type: "fits" } } },
            { time: { fit: { type: "over", by: 15 } } },
        ])
        // Só a invalidação, e só para o mestre.
        expect(JSON.stringify(publish.mock.calls)).not.toMatch(/pazes|acordo/i)
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/O acordo|pazes/)
    })

    it("quando nada cabe, exige dizer o impasse e guarda a menor saída", async () => {
        await detour()
        after(236)
        const asked = request({ minutes: null })
        await expect(prepare([option("O acordo", 20)], asked)).rejects.toThrow("Nenhuma opção cabe em 4 min")
        expect(await improvisations().countDocuments({})).toBe(0)
        const made = await prepare([option("Um gancho", 6)], asked, { impasse: "Só dá para parar aqui." })
        expect(made).toMatchObject({ limite: "4 min", impasse: "Só dá para parar aqui.", opcoes: [{ tempo: "Passa 2 min" }] })
        // Se alguma cabe, não há impasse a mostrar.
        const other = await prepare([option("Curto", 3)], request({ minutes: null }), { impasse: "Não deu." })
        expect((await get(other.improvisacaoId)).time!.impasse).toBe("")
    })

    it("o tempo guardado para o clímax entra na conta mesmo que o modelo o esqueça", async () => {
        await detour({ epilogue: 0 })
        after(180)
        const asked = request({ action: "climax", minutes: null })
        await expect(prepare([option("Direto ao altar", 10)], asked)).rejects.toThrow("somam 1 h 10 min")
        const step = { texto: "O ritual começa.", minutos: 45, cena: ALTAR }
        const made = await prepare([option("Direto ao altar", 10, { passos: [{ texto: "Descem.", minutos: 10 }, step] })], asked)
        expect(made.opcoes[0]).toMatchObject({ soma: "55 min", tempo: "Cabe" })
    })

    it.each(["climax", "adapt", "end"] as const)("%s: o epílogo guardado conta uma vez, citado ou não", async (action) => {
        await detour({ climax: null, epilogue: 10 })
        after(210)
        const asked = request({ action, minutes: null })
        // Restam 30 min: 30 de plano mais 10 de epílogo não cabem.
        await expect(prepare([option("Sem epílogo", 30)], asked)).rejects.toThrow("somam 40 min")
        const made = await prepare([option("Curto", 20), option("Com epílogo", 0, { passos: [{ texto: "Descem.", minutos: 22 }, { texto: "O grupo se despede.", minutos: 8, epilogo: true }] })], asked)
        expect(made).toMatchObject({ limite: "30 min", opcoes: [{ soma: "30 min", tempo: "Cabe" }, { soma: "30 min", tempo: "Cabe" }] })
        expect((await get(made.improvisacaoId)).content.time!.steps.map(({ text, epilogue }) => [text, epilogue])).toEqual([["O capitão oferece um acordo.", undefined], ["Epílogo, com o tempo guardado para ele.", true]])
    })

    it("com fichas cheias, o que o modelo recebe diz o que falta, e o último recurso é lido em páginas", async () => {
        await start()
        const last = `Último ${"x".repeat(80)}`.slice(0, 80)
        const charges = (used: number) => Array.from({ length: 80 }, (_, at) => (at === 79 ? { id: "ultimo", name: last, total: 2, used } : { id: `r${at}`, name: `Recurso ${at + 1} ${"x".repeat(80)}`.slice(0, 80), total: 2, used: 0 }))
        for (const name of ["Lia", "Bram", "Nara", "Teo"]) await Characters.collection.insertOne({ campaignId: world.id, createdBy: U.gm, operation: name, sourceSheetId: name, memberId: world.a, name, active: true, conditions: [], sheet: { name, resourceCharges: charges(name === "Teo" ? 2 : 0) } } as never)
        // Pela saída que o runtime entrega: o que ele cortasse não chegaria ao modelo.
        const seen = async (input: object = {}) => compactToolOutput(await run("get_campaign_play_context", input)) as Record<string, unknown>
        const now = await seen()
        expect(now.truncated).toBeUndefined()
        const grupo = now.grupo as { id: string; personagem: string; recursos: unknown[]; maisRecursos: string }[]
        expect(grupo.map((row) => [row.personagem, row.recursos.length, row.maisRecursos.split(":")[0]])).toEqual(["Lia", "Bram", "Nara", "Teo"].map((name) => [name, 20, "60 fora desta lista"]))
        const lastOf = async (at: number) => {
            const { paginas } = (await seen({ personagem: grupo[at]!.id })) as { paginas: number }
            const page = await seen({ personagem: grupo[at]!.id, pagina: paginas })
            expect(page).toMatchObject({ personagem: grupo[at]!.personagem, pagina: paginas, total: 80 })
            return (page.recursos as unknown[]).at(-1)
        }
        expect([await lastOf(0), await lastOf(3)]).toEqual([{ id: "ultimo", nome: last, restam: "2 de 2" }, { id: "ultimo", nome: last, restam: "0 de 2" }])
        await expect(run("get_campaign_play_context", { personagem: "f".repeat(24) })).rejects.toThrow("não está no grupo")
    })

    it("nomes longos que só diferem no fim: a leitura do grupo avisa, e as páginas dizem qual foi gasto sem perder nenhum", async () => {
        await start()
        // Aspas dobram de tamanho na saída: a página se mede pelo que é enviado.
        const names = Array.from({ length: 30 }, (_, at) => `${'"'.repeat(1_980)} forma ${at + 1}`)
        const resourceCharges = names.map((name, at) => ({ id: `r${at + 1}`, name, total: 1, used: at === 1 ? 1 : 0 }))
        await Characters.collection.insertOne({ campaignId: world.id, createdBy: U.gm, operation: "Lia", memberId: world.a, name: "Lia", active: true, conditions: [], sheet: { name: "Lia", resourceCharges } } as never)
        const seen = async (input: object = {}) => compactToolOutput(await run("get_campaign_play_context", input)) as Record<string, unknown>
        const [lia] = (await seen()).grupo as { id: string; recursos: { nome: string }[]; maisRecursos: string }[]
        expect([new Set(lia!.recursos.map((row) => row.nome)).size, lia!.maisRecursos.split(":")[0]]).toEqual([1, "nomes cortados"])
        const all: unknown[] = []
        for (let pagina = 1, paginas = 1; pagina <= paginas; pagina++) {
            const page = await seen({ personagem: lia!.id, pagina })
            expect(page.truncated).toBeUndefined()
            paginas = page.paginas as number
            all.push(...(page.recursos as unknown[]))
        }
        expect(all).toEqual(names.map((nome, at) => ({ id: `r${at + 1}`, nome, restam: at === 1 ? "0 de 1" : "1 de 1" })))
    })

    it("dois nomes longos que só diferem por um caractere literal chegam ao modelo com o saldo de cada um", async () => {
        await start()
        const prefix = "Marca do guardião ".repeat(6)
        // Como a ficha guarda: o campo de nome é rico, e o nome manual pode vir sem marcação.
        const resourceCharges = [
            { id: "gasto", name: `<p>${prefix}Selo</p>`, total: 1, used: 1 },
            { id: "livre", name: `<p>${prefix}Selo*</p>`, total: 1, used: 0 },
            { id: "simples", name: `${prefix}**Selo_#**`, total: 2, used: 1 },
        ]
        await Characters.collection.insertOne({ campaignId: world.id, createdBy: U.gm, operation: "Lia", memberId: world.a, name: "Lia", active: true, conditions: [], sheet: { name: "Lia", resourceCharges } } as never)
        const seen = async (input: object = {}) => compactToolOutput(await run("get_campaign_play_context", input)) as Record<string, unknown>
        const [lia] = (await seen()).grupo as { id: string }[]
        expect((await seen({ personagem: lia!.id })).recursos).toEqual([
            { id: "gasto", nome: `${prefix}Selo`, restam: "0 de 1" },
            { id: "livre", nome: `${prefix}Selo*`, restam: "1 de 1" },
            { id: "simples", nome: `${prefix}**Selo_#**`, restam: "1 de 2" },
        ])
    })

    it("num final apressado, a cena guardada sai da conta quando o plano a deixa de fora", async () => {
        await detour({})
        const cut = { passos: [{ texto: "Todos voltam à vila.", minutos: 25, epilogo: true }], estimativas: [{ cena: ALTAR, opcional: true }] }
        await expect(prepare([option("Esquecido", 25)])).rejects.toThrow("somam 1 h 40 min")
        expect((await prepare([option("O acordo", 25, cut)])).opcoes[0]).toMatchObject({ soma: "25 min", tempo: "Cabe" })
    })

    it("as opções ficam onde o mestre pediu, mesmo que o modelo não diga a cena ou diga outra", async () => {
        await detour()
        const listed = async (scene: string) => ((await read(api(`?session=${S}&scene=${scene}&status=draft`))) as ImprovisationsDto).items.map((row) => row.content.title)
        await prepare([option("No salão", 20)], request({ action: "shorten", place: { sessionId: S, sceneId: HALL } }))
        await prepare([option("Também no salão", 20)], request({ action: "shorten", place: { sessionId: S, sceneId: HALL } }), { cena: GATE })
        await prepare([option("Na sessão inteira", 20)], request({ place: { sessionId: S, sceneId: null } }))
        expect([(await listed(HALL)).sort(), await listed("none"), await listed(GATE)]).toEqual([["No salão", "Também no salão"], ["Na sessão inteira"], []])
        await expect(prepare([option("Longe", 20)], request({ place: { sessionId: S, sceneId: randomUUID() } }))).rejects.toThrow("saiu do plano")
    })

    it("só aceita fato, cena e situação da partida de agora", async () => {
        await detour()
        const { situacao } = await context()
        const send = (over: object, more: object = {}) => prepare([option("O acordo", 20, over)], request(), more)
        await expect(send({ fatos: [`nota:${randomUUID()}`] })).rejects.toThrow("não é um fato desta partida")
        await expect(send({ fatos: [] })).rejects.toThrow("parte de algo que aconteceu")
        await expect(send({ estimativas: [{ cena: randomUUID(), opcional: true }] })).rejects.toThrow("não está na sessão")
        await toScene(HALL)
        await expect(send({}, { situacao })).rejects.toThrow("A partida mudou depois da sua leitura")
        await mark(GATE, "done")
        await expect(send({ passos: [{ texto: "Voltam.", minutos: 5, cena: GATE }] })).rejects.toThrow("já foi concluída ou pulada")
        expect(await improvisations().countDocuments({})).toBe(0)
    })

    it("sem partida, vale o que o mestre contou e a duração que ele disse", async () => {
        const asked = request({ told: "Eles querem ir embora" })
        const { situacao, tempo } = await context()
        expect(tempo).toBeNull()
        const made = await run<Made>("prepare_campaign_time_options", { acao: "shorten", cena: GATE, situacao, opcoes: [option("O acordo", 20, { fatos: ["relato"] })] }, turnOf(asked))
        // O pedido do menu vence a ação que o modelo escreveu.
        expect(await get(made.improvisacaoId)).toMatchObject({ time: { action: "end", asked: 30, total: 20 }, content: { time: { facts: [{ key: "relato", text: "Eles querem ir embora" }] } } })
    })

    it("a saída usada num encontro vira fato, e as preparadas chegam para resolver sem luta", async () => {
        await start()
        const exit = { id: randomUUID(), kind: "negotiation", title: "Pagar o pedágio", condition: "Se conversarem", how: "50 PO", consequences: "Deixam passar", origin: "master", edited: true }
        const doc = { _id: P("guarda"), campaignId: world.id, sessionId: S, revision: 1, alternatives: [exit], outcome: null, started: null }
        await encounters().insertOne(doc as never)
        expect((await context()).saidasPreparadas).toEqual([{ bloco: P("guarda"), encontro: "Os guardas", tipo: "Negociação", titulo: "Pagar o pedágio", quando: "Se conversarem", como: "50 PO", depois: "Deixam passar" }])
        await encounters().updateOne({ _id: P("guarda") }, { $set: { outcome: { kind: "deal", note: "Pagaram 50 PO", at: new Date() }, started: { combat: "luta-1" } } } as never)
        await CombatFacts.create({ campaignId: world.id, operation: "x", kind: "end", at: new Date(), encounter: "luta-1", round: 2 })
        const now = await context()
        expect(now.saidasPreparadas).toBeUndefined()
        expect(now.fatos).toEqual([{ chave: expect.stringContaining(`encontro:${P("guarda")}@`), texto: "Encontro “Os guardas”: acordo. Pagaram 50 PO" }])
    })
})

describe("o que cada jogador sabe", () => {
    it("o agente recebe por jogador só o que foi revelado a ele", async () => {
        await start()
        const npc = await addEntry({ title: "Mirella", body: "Guia do grupo.", visibility: party })
        const knowledge = { kind: "fact", text: "Ela trai o grupo.", grants: [{ to: world.a, how: "", session: null, by: [] }], truth: "true" }
        await read(journal(`entries/${npc.id}/knowledge`, "POST", { knowledge, release: null }), 201)
        await journal(`entries/${npc.id}/knowledge`, "POST", { knowledge: { ...knowledge, text: "Ela é uma espiã.", grants: [] }, release: null })
        for (const [memberId, name] of [[world.a, "Lia"], [world.b, "Bram"]]) await Characters.collection.insertOne({ campaignId: world.id, createdBy: U.gm, operation: name, memberId, name, active: true, conditions: [], sheet: { name } } as never)
        // O que ninguém soube não aparece como sabido.
        expect((await context()).oQueOsJogadoresSabem).toEqual([{ texto: "Ela trai o grupo.", quem: ["Lia"] }])
    })
})

describe("incorporar uma opção", () => {
    it("guarda o plano como nota da cena, muda a duração prevista e tira as outras opções", async () => {
        await detour()
        const asked = request()
        const made = await prepare([option("O acordo", 25, { estimativas: [{ cena: HALL, opcional: true }, { cena: ALTAR, minutos: 20, opcional: false }] }), option("A despedida", 30)], asked)
        const [first, second] = made.opcoes.map((row) => row.improvisacaoId) as [string, string]
        const notes = await playNotes().countDocuments({})
        expect(await act(first, "incorporate")).toMatchObject({ status: "incorporated", result: { sceneId: GATE, play: "updated" } })
        expect([await paceOf(HALL), await paceOf(ALTAR)]).toMatchObject([{ minutes: 60, required: false }, { minutes: 20, required: true }])
        const added = await sessionBlocks().find({ sceneId: GATE, "content.kind": "notes" }).toArray()
        expect(JSON.stringify(added)).toContain("O capitão oferece um acordo.")
        expect((await get(second)).status).toBe("discarded")
        // Nenhuma cena é pulada, nenhuma anotação nasce e nenhuma luta começa.
        const play = (await plays().findOne({ _id: playId }))!
        expect([play.scenes, await playNotes().countDocuments({}), play.pace!.settings!.reserves]).toEqual([{}, notes, {}])
        expect(await Combats.countDocuments({ "fight.status": "running" })).toBe(0)
        // Repetir devolve o mesmo, sem escrever de novo.
        const after = await snapshot()
        await read(api(`${first}/incorporate`, "POST", {}, { rev: 1 }))
        expect(await snapshot()).toBe(after)
    })

    it("de duas opções ao mesmo tempo, só uma entra", async () => {
        await detour()
        const made = await prepare([option("O acordo", 25), option("A despedida", 30)])
        const answers = await Promise.all(made.opcoes.map((row) => api(`${row.improvisacaoId}/incorporate`, "POST", {}, { rev: 1 })))
        expect(answers.map((row) => row.status).sort()).toEqual([200, 409])
        expect((await rows(made.pedidoId)).map((row) => row.status).sort()).toEqual(["discarded", "incorporated"])
        expect(await sessionBlocks().countDocuments({ "content.kind": "notes" })).toBe(1)
    })

    it("numa cena nova, a duração prevista também muda", async () => {
        await detour()
        const made = await prepare([option("O acordo", 25, { estimativas: [{ cena: HALL, opcional: true }] })])
        await act(made.improvisacaoId, "incorporate", 200, { destination: { type: "new-scene", sessionId: S, title: "O acordo" } })
        expect(await paceOf(HALL)).toMatchObject({ required: false })
    })

    it("pelo chat, a confirmação diz o que muda e o que sai", async () => {
        await detour()
        const made = await prepare([option("O acordo", 25, { estimativas: [{ cena: HALL, opcional: true }] }), option("A despedida", 30)])
        const describeAction = findOpexTool("incorporate_campaign_improvisation")!.describeAction!
        const { summary } = await describeAction({ improvisacaoId: made.improvisacaoId, revisao: 1, registros: [] }, contextOf(await scopeOf()))
        expect(summary).toContain("guarda o plano como nota da cena e muda a duração de 1 cena; descarta 1 outra opção deste pedido")
        await toScene(HALL)
        await expect(describeAction({ improvisacaoId: made.improvisacaoId, revisao: 1, registros: [] }, contextOf(await scopeOf()))).rejects.toThrow("O grupo está em outra cena.")
    })
})

describe("a partida mudou", () => {
    const stale = async (id: string, reason: string) => {
        const before = await snapshot()
        expect(await act(id, "incorporate", 409)).toMatchObject({ code: "IMPROVISATION_STALE" })
        expect(await snapshot()).toBe(before)
        expect((await get(id)).time).toMatchObject({ stale: [reason], canRevalidate: true })
    }
    const withPlan = async () => (await prepare([option("O acordo", 25, { fatos: [await factKey("fez as pazes")], estimativas: [{ cena: HALL, opcional: true }] })])).improvisacaoId

    it.each<[string, string, () => Promise<unknown>]>([
        ["outra cena em jogo", "scene", () => toScene(ALTAR)],
        ["uma cena do plano concluída", "resolved", () => mark(HALL, "done")],
        ["a anotação de que ele partiu foi apagada", "fact", async () => playNotes().deleteMany({})],
        ["a duração da cena mudou no roteiro", "estimate", () => sessionBlocks().updateOne({ _id: paceId("Salão") }, { $set: { "content.minutes": 30 }, $inc: { revision: 1 } })],
        ["resta bem menos tempo do que ele pede", "time", async () => after(11)],
    ])("não entra: %s; conferido, entra sem a IA", async (_name, reason, change) => {
        await detour()
        const id = await withPlan()
        await change()
        await stale(id, reason)
        expect(await act(id, "revalidate")).toMatchObject({ revision: 2, status: "draft", time: { stale: [] } })
        expect(await act(id, "incorporate")).toMatchObject({ status: "incorporated" })
        expect(await paceOf(HALL)).toMatchObject({ required: reason === "resolved" })
    })

    it("aumentar o tempo do epílogo vence o final que cabia; conferido, a soma passa a contar com ele", async () => {
        await detour({ climax: null, epilogue: 10 })
        after(210)
        const { improvisacaoId } = await prepare([option("O acordo", 20)], request({ minutes: null }))
        expect((await get(improvisacaoId)).time).toMatchObject({ total: 30, fit: { type: "fits" }, stale: [] })
        const { settings, settingsRevision } = (await plays().findOne({ _id: playId }))!.pace!
        await command("pace/settings", { ...settings, epilogue: 20 }, settingsRevision)
        await stale(improvisacaoId, "reserve")
        const checked = await act(improvisacaoId, "revalidate")
        expect(checked.content.time!.steps.map(({ minutes, epilogue }) => [minutes, !!epilogue])).toEqual([[20, false], [20, true]])
        expect(checked.time).toMatchObject({ total: 40, fit: { type: "over", by: 10 }, stale: [] })
        await act(improvisacaoId, "incorporate")
    })

    it("um plano de dez passos aceita o tempo guardado depois: é conferido, editado e incorporado", async () => {
        await detour()
        after(200)
        const passos = Array.from({ length: 10 }, (_, at) => ({ texto: `Passo ${at + 1}. ${"x".repeat(280)}`, minutos: 2 }))
        const long = { passos, transicao: "t".repeat(800), consequencias: "c".repeat(1200) }
        const { improvisacaoId } = await prepare([option("O acordo", 0, long)], request({ minutes: null }))
        const { settings, settingsRevision } = (await plays().findOne({ _id: playId }))!.pace!
        await command("pace/settings", { ...settings, epilogue: 5, reserves: { [HALL]: 10 } }, settingsRevision)
        await stale(improvisacaoId, "reserve")
        const checked = await act(improvisacaoId, "revalidate")
        expect(checked.content.time!.steps).toHaveLength(12)
        expect(checked.time).toMatchObject({ total: 35, fit: { type: "fits" }, stale: [] })
        const steps = checked.content.time!.steps.map(({ id, text, minutes }) => ({ id, text, minutes }))
        await read(api(improvisacaoId, "PATCH", { title: "O pacto", records: [], blocks: [], time: { transition: "t".repeat(800), consequences: "c".repeat(1200), steps } }, { rev: checked.revision }))
        await act(improvisacaoId, "incorporate")
        const notes = await sessionBlocks().find({ sceneId: GATE, "content.kind": "notes" }).toArray()
        expect(JSON.stringify(notes)).toContain("Epílogo, com o tempo guardado para ele.")
    })

    it("dez passos do agente mais o tempo guardado também nascem; onze escritos por ele, não", async () => {
        await detour({ climax: null, epilogue: 5 })
        const passos = (count: number) => Array.from({ length: count }, (_, at) => ({ texto: `Passo ${at + 1}`, minutos: 2 }))
        expect((await prepare([option("O acordo", 0, { passos: passos(10) })])).opcoes[0]).toMatchObject({ soma: "25 min", tempo: "Cabe" })
        await expect(prepare([option("O acordo", 0, { passos: passos(11) })])).rejects.toThrow()
    })

    it("corrigir a anotação de que ele partiu vence o rascunho, mesmo com o mesmo registro", async () => {
        await detour()
        const id = randomUUID()
        await note("O grupo aceitou o acordo", id)
        const { improvisacaoId } = await prepare([option("O acordo", 25, { fatos: [await factKey("aceitou")] })])
        await read(playApi(`${playId}/notes/${id}`, "PATCH", { kind: "note", text: "O grupo recusou o acordo" }, { rev: (await playNotes().findOne({ _id: id }))!.revision, operation: op() }))
        await stale(improvisacaoId, "fact")
        // Conferido, o cartão passa a dizer o que vale agora.
        expect(await act(improvisacaoId, "revalidate")).toMatchObject({ content: { time: { facts: [{ text: "O grupo recusou o acordo" }] } }, time: { stale: [] } })
        await act(improvisacaoId, "incorporate")
    })

    it("a anotação corrigida enquanto o modelo escrevia o manda ler de novo", async () => {
        await detour()
        const id = randomUUID()
        await note("O grupo aceitou o acordo", id)
        const read1 = await factKey("aceitou")
        await read(playApi(`${playId}/notes/${id}`, "PATCH", { kind: "note", text: "O grupo recusou o acordo" }, { rev: (await playNotes().findOne({ _id: id }))!.revision, operation: op() }))
        await expect(prepare([option("O acordo", 25, { fatos: [read1] })])).rejects.toThrow("A partida mudou depois da sua leitura")
    })

    it("anotação nova só avisa; a pausa não gasta o prazo", async () => {
        await detour()
        const id = await withPlan()
        await note("Alguém espirrou")
        await command("pace/clock", { paused: true })
        after(200)
        expect((await get(id)).time).toMatchObject({ stale: [], notices: ["notes"], left: 30 })
        await act(id, "incorporate")
    })

    it("a partida encerrada deixa o rascunho só para consulta", async () => {
        await detour()
        const id = await withPlan()
        await read(playApi(`${playId}/end`, "POST", {}, { operation: op() }))
        expect((await get(id)).time).toMatchObject({ stale: ["ended"], canRevalidate: false })
        for (const what of ["incorporate", "revalidate"]) expect(await act(id, what, 409)).toMatchObject({ code: "IMPROVISATION_ENDED" })
        expect(await act(id, "delete")).toMatchObject({ status: "discarded" })
    })

    it("refazer troca as opções antigas de uma vez, e nada sai se a nova falhar", async () => {
        await detour()
        const old = request()
        await prepare([option("O acordo", 25), option("A despedida", 30)], old)
        await toScene(HALL)
        const again = request({ minutes: 20, replaces: old.requestId })
        await expect(prepare([option("Longo", 60)], again)).rejects.toThrow("Nenhuma opção cabe em 20 min")
        expect((await rows(old.requestId)).map((row) => row.status)).toEqual(["draft", "draft"])
        await prepare([option("Rápido", 15)], again)
        expect((await rows(old.requestId)).map((row) => row.status)).toEqual(["discarded", "discarded"])
        expect((await rows(again.requestId))[0]!.time).toMatchObject({ asked: 20, stale: [] })
    })

    it("o agente refaz uma opção no lugar, com a conta de agora", async () => {
        await detour()
        const id = await withPlan()
        await toScene(HALL)
        after(10)
        const { situacao } = await context()
        const tempo = { ...(({ titulo: _titulo, ...rest }) => rest)(option("", 15)), fatos: [await factKey("fez as pazes")], situacao }
        await run("update_campaign_improvisation", { improvisacaoId: id, revisao: 1, titulo: "Mais curto", tempo })
        expect(await get(id)).toMatchObject({ revision: 2, content: { title: "Mais curto" }, time: { total: 15, asked: 20, left: 20, stale: [], fit: { type: "fits" } } })
        await expect(run("update_campaign_improvisation", { improvisacaoId: id, revisao: 2, titulo: "Sem tempo" })).rejects.toThrow()
    })
})

describe("repetir um pedido", () => {
    it("o mesmo pedido, em seguida ou ao mesmo tempo, não duplica rascunhos", async () => {
        await detour()
        const asked = request()
        const [one, two] = await Promise.all([prepare([option("O acordo", 25), option("A despedida", 30)], asked), prepare([option("Outro", 20), option("Mais um", 10)], asked)])
        expect(two.improvisacaoId).toBe(one.improvisacaoId)
        const third = await prepare([option("Terceiro", 20)], asked)
        expect(third.aviso).toContain("já tinha rascunhos")
        expect(await improvisations().countDocuments({ campaignId: world.id })).toBe(2)
        expect(outcomes("pacing.improvise").ok).toBeGreaterThanOrEqual(1)
    })

    /** O card de confirmação de um pedido do menu. */
    async function confirmationOf(asked: TimeRequest, turn = turnOf(asked)) {
        const { situacao } = await context()
        const session = await OpexSession.create({ userId: U.gm, title: "Mesa", status: "idle", nextSeq: 0, messageCount: 0 })
        const input = { acao: "adapt", situacao, opcoes: [option("O acordo", 25, { fatos: [await factKey("fez as pazes")] })] }
        return requestConfirmation(String(session._id), new Types.ObjectId().toHexString(), findOpexTool("prepare_campaign_time_options")!, input, "call", contextOf(await scopeOf(), turn))
    }
    const decide = (actionId: string, decision: "confirm" | "cancel") => decideAction(actionId, decision, U.gm, actorOf(U.gm), world.id)

    it("com a confirmação ligada, o pedido do menu continua sendo o mesmo depois do clique", async () => {
        await detour()
        const asked = request({ told: "Eles querem ir embora", place: { sessionId: S, sceneId: HALL } })
        const confirmation = await confirmationOf(asked)
        expect(confirmation.summary).toBe("Guardar uma opção para “Encerrar a sessão”, em rascunho.")
        expect(await decide(confirmation.actionId, "confirm")).toMatchObject({ status: "confirmed", error: null })
        expect(await rows(asked.requestId)).toMatchObject([{ place: { sceneId: HALL }, time: { action: "end", asked: 30, told: "Eles querem ir embora" } }])
        expect((await OpexPendingAction.findById(confirmation.actionId).lean())!.input).toBeNull()
    })

    it("refazer pela confirmação também tira as opções antigas", async () => {
        await detour()
        const old = request()
        await prepare([option("O acordo", 25), option("A despedida", 30)], old)
        const again = request({ replaces: old.requestId })
        const { actionId } = await confirmationOf(again)
        expect((await rows(old.requestId)).map((row) => row.status)).toEqual(["draft", "draft"])
        await decide(actionId, "confirm")
        expect([(await rows(old.requestId)).map((row) => row.status), (await rows(again.requestId)).map((row) => row.status)]).toEqual([["discarded", "discarded"], ["draft"]])
    })

    it("a decisão conta o desfecho do pedido, uma vez por resultado, com o tempo desde o envio", async () => {
        await detour()
        const counted = () => ({ ok: 0, refused: 0, cancelled: 0, ...outcomes("pacing.improvise") })
        const seconds = () => published("dndicas_campaign_operation_duration_seconds_sum", { operation: "pacing.improvise" })
        const [base, start] = [counted(), seconds()]
        const asked = request()
        for (const _ of [1, 2]) await decide((await confirmationOf(asked)).actionId, "cancel")
        expect(counted()).toMatchObject({ ok: base.ok, cancelled: base.cancelled + 1 })
        // A partida mudou antes do clique: nada é guardado, e o agente recebe o mesmo pedido para tentar de novo.
        const late = await confirmationOf(asked)
        await toScene(HALL)
        expect(await decide(late.actionId, "confirm")).toMatchObject({ status: "failed" })
        expect(vi.mocked(queueFollowUp).mock.calls.at(-1)![1]).toMatchObject({ kind: "confirmation", time: asked })
        expect(counted()).toMatchObject({ ok: base.ok, refused: base.refused + 1 })
        const turn = turnOf(asked)
        const last = await confirmationOf(asked, turn)
        const before = seconds()
        vi.setSystemTime(turn.startedAt + 90_000)
        await decide(last.actionId, "confirm")
        expect(counted()).toMatchObject({ ok: base.ok + 1, refused: base.refused + 1, cancelled: base.cancelled + 1 })
        expect([before >= start, Math.round(seconds() - before)]).toEqual([true, 90])
    })
})

describe("quem pode", () => {
    it("jogador, outro mestre, simulação e campanha arquivada ficam de fora", async () => {
        await detour()
        const { situacao } = await context()
        const { improvisacaoId: id } = await prepare([option("O acordo", 25)])
        const input = { acao: "end", minutos: 30, situacao, opcoes: [option("O acordo", 25)] }
        const outsiders = [await scopeOf(U.A), await scopeOf(U.admin), await scopeOf(U.gm, { realUserId: U.admin }), await scopeOf(U.gm, { permissions: ["campaigns.play"] }), actorOf(U.gm)]
        for (const scope of outsiders) await expect(run("prepare_campaign_time_options", input, undefined, scope as OpexServerScope)).rejects.toThrow("Só o mestre")
        for (const as of [U.A, U.B]) expect((await api(`${id}/revalidate`, "POST", {}, { as, rev: 1 })).status).toBe(403)
        state.realUserId = U.admin
        expect((await api(`${id}/revalidate`, "POST", {}, { rev: 1 })).status).toBe(404)
        state.realUserId = undefined
        // A partida de outra campanha não empresta fatos.
        await expect(run("prepare_campaign_time_options", { ...input, opcoes: [option("X", 20, { fatos: [await factKey("fez as pazes")] })] }, undefined, await scopeOf(U.gm, {}, world.other))).rejects.toThrow()
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await expect(run("prepare_campaign_time_options", input)).rejects.toMatchObject({ code: "ARCHIVED" })
        expect((await api(`${id}/revalidate`, "POST", {}, { rev: 1 })).status).toBeGreaterThanOrEqual(400)
        expect(await improvisations().countDocuments({})).toBe(1)
    })
})

describe("telemetria", () => {
    it("conta cada pedido e cada destino uma vez, sem texto nem identificador", async () => {
        await detour()
        const base = { ok: outcomes("pacing.improvise").ok ?? 0, incorporated: proposals("incorporated"), discarded: proposals("discarded"), stale: proposals("stale") }
        const asked = request()
        const made = await prepare([option("O acordo", 25), option("A despedida", 30)], asked)
        await prepare([option("O acordo", 25)], asked)
        expect(outcomes("pacing.improvise").ok! - base.ok).toBe(1)
        const [first] = made.opcoes.map((row) => row.improvisacaoId) as [string]
        await toScene(HALL)
        // Insistir no mesmo rascunho vencido conta uma vez.
        await act(first, "incorporate", 409)
        await act(first, "incorporate", 409)
        expect(proposals("stale") - base.stale).toBe(1)
        await act(first, "revalidate")
        await act(first, "incorporate")
        // A outra opção saiu junto: não foi o mestre que a descartou.
        expect([proposals("incorporated") - base.incorporated, proposals("discarded") - base.discarded]).toEqual([1, 0])
        const other = await prepare([option("Outro", 10)])
        await act(other.improvisacaoId, "delete")
        expect(proposals("discarded") - base.discarded).toBe(1)
        const text = telemetry.render()
        for (const secret of [world.id, first, asked.requestId, "acordo", "pazes"]) expect(text).not.toContain(secret)
    })

    it("sem o banco confirmar que o desfecho é o primeiro, ele não conta, e nada para", async () => {
        const errors = () => outcomes("pacing.improvise").error ?? 0
        const base = errors()
        const requestId = randomUUID()
        await countTimeRequest(world.id, requestId, "error")
        expect(errors()).toBe(base + 1)
        const down = vi.spyOn(mongoose.mongo.Collection.prototype, "updateOne").mockRejectedValue(new Error("tempo esgotado"))
        try {
            for (const id of [requestId, randomUUID()]) await expect(countTimeRequest(world.id, id, "error")).resolves.toBeUndefined()
            expect(down).toHaveBeenCalledTimes(2)
        } finally {
            down.mockRestore()
        }
        expect(errors()).toBe(base + 1)
        await countTimeRequest(world.id, randomUUID(), "error")
        expect(errors()).toBe(base + 2)
    })
})
