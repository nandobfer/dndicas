import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { PARTY, type EntryKnowledgeDto } from "@/features/campaigns/journal/knowledge"
import { emptyKnowledge, knowledgeInput } from "@/features/campaigns/journal/knowledge-form"
import type { ChronologyDto, JournalEntryDto } from "@/features/campaigns/journal/types"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { JournalKnowledge } from "@/features/campaigns/models/knowledge"
import { CampaignPlans, CampaignPlanVersions, type CampaignPlanDoc, type CampaignPlanVersionDoc } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { events, sessions, type Recording } from "@/features/campaigns/models/recordings"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { applyPlan } from "@/features/campaigns/plan/commands"
import type { PlanCommand } from "@/features/campaigns/plan/schema"
import type { PlayDto, PlayScriptDto, PlaysDto, PlayStateDto } from "@/features/campaigns/play/dto"
import { contentOf } from "@/features/campaigns/server/plan/plan"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { linkToOpenPlay } from "@/features/campaigns/server/plays/recordings"
import { ownerTransaction } from "@/features/campaigns/server/journal/entries"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { PREP_LIMITS } from "@/features/campaigns/session-prep/constants"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { add, P, plan, remove, update } from "../plan/build"
import { addEntry, caller, journal, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
beforeEach(async () => {
    await Promise.all([plays().deleteMany({}), playNotes().deleteMany({}), sessions().deleteMany({}), events().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({}), Scenes.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida"), add("Altar", "scene", "Descida"), add("Fuga", "scene", "Descida"), add("Ritual", "session", "A cripta")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    await sessionBlocks().insertMany([
        { _id: P("runas"), campaignId: world.id, sessionId: P("Descida"), sceneId: P("Portão"), order: 0, content: { ...emptyBlock("aloud"), text: "Runas brilham." }, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 },
        { _id: P("anel"), campaignId: world.id, sessionId: P("Descida"), sceneId: P("Altar"), order: 0, content: { ...emptyBlock("clue", "O anel do duque"), truth: "O duque está vivo." }, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 },
    ])
})

const S = P("Descida")
const api = caller("plays", playsRoute as unknown as Handler)
const prepApi = caller("session-prep", sessionPrepRoute as unknown as Handler)
const list = () => read(api("")) as Promise<PlaysDto>
const load = (id: string) => read(api(id)) as Promise<PlayDto>
const start = (sessionId = S, status = 201, operation = op()) => read(api("", "POST", { sessionId }, { operation }), status) as Promise<PlayDto & { code: string }>
const send = (path: string, body: unknown, rev = 0, status = 200, operation = op(), method = "POST") => read(api(path, method, body, { rev, operation }), status) as Promise<PlayStateDto & { code: string; error: string }>
/** `seen`: a revisão do outro item que o comando muda junto. */
const toPlay = (name: string, seen: number | null = null) => ({ sceneId: P(name), sceneRevision: seen })
const as = (mark: string | null, seen: number | null = null) => ({ mark, currentRevision: seen })
const mutate = async (...commands: PlanCommand[]) => {
    const doc = await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>()
    await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { ...applyPlan(contentOf(doc), commands) }, $inc: { revision: 1 } })
}
const rewrite = (text: string) => sessionBlocks().updateOne({ _id: P("runas") }, { $set: { "content.text": text } })
const aloud = (dto: { script: PlayScriptDto }) => dto.script.blocks.find((block) => block.id === P("runas"))?.content
const recording = async (over: Partial<Recording> = {}) => {
    const row = { _id: randomUUID(), instance: deployment("livekit").instance, campaignId: world.id, createdBy: U.gm, open: true, status: "recording", startedAt: Date.now(), endedAt: 0, intervals: [], revision: 1, visibility: "owner", ...over } as unknown as Recording
    await sessions().insertOne(row)
    return row._id
}

describe("consultar e começar", () => {
    it("consultar não cria partida, versão, gravação, registro nem cena ativa", async () => {
        const before = await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>()
        expect(await list()).toMatchObject({ open: null, past: [], sessions: [{ title: "Descida", scenes: 3, written: true }, { title: "Ritual", scenes: 0, written: false }] })
        const script = (await read(api(`script?session=${S}`))) as PlayScriptDto
        expect(script).toMatchObject({ session: { title: "Descida", chapter: "A cripta" }, scenes: [{ title: "Portão" }, { title: "Altar" }, { title: "Fuga" }], before: {}, previous: null })
        for (const rows of [plays(), sessionPreps(), sessionVersions(), sessions()]) expect(await rows.countDocuments({} as never)).toBe(0)
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(0)
        expect(publish).not.toHaveBeenCalled()

        await start()
        // Começar também não toca no plano, no diário, na mesa nem na gravação: só guarda a cópia do plano usada em jogo.
        expect(await CampaignPlans.findOne({ campaignId: world.id }).lean()).toEqual({ ...before, lastVersion: before!.lastVersion + 1 })
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(0)
        expect(await sessions().countDocuments({})).toBe(0)
        expect((await CampaignModel.findById(world.id).lean()) as object).not.toHaveProperty("activeSceneId", expect.any(String))
    })

    it("a sessão só aparece como já vivida quando a entrada ligada está marcada no diário", async () => {
        const entry = await addEntry({ title: "A descida", kind: "event" })
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": S }, { $set: { "nodes.$.entryId": entry.id } })
        const lived = async () => (await list()).sessions.find((session) => session.id === S)!.lived
        expect(await lived()).toBe(false)
        await JournalEntries.updateOne({ _id: entry.id }, { $set: { happened: true } })
        expect(await lived()).toBe(true)
    })

    it("há uma partida aberta por campanha, e repetir o pedido devolve a mesma", async () => {
        const operation = op()
        const answers = await Promise.all([api("", "POST", { sessionId: S }), api("", "POST", { sessionId: P("Ritual") })])
        expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
        const { open } = await list()
        expect((await start(S, 409)).code).toBe("PLAY_OPEN")
        await read(api(`${open!.id}/end`, "POST", {}))
        const first = await start(S, 201, operation)
        expect((await start(S, 201, operation)).play.id).toBe(first.play.id)
        expect(await plays().countDocuments({ campaignId: world.id })).toBe(2)
        await read(api("", "POST", { sessionId: P("nada") }), 409)
        await read(api(`${first.play.id}/end`, "POST", {}))
        await start(P("nada"), 404)
        await start(P("Portão"), 404)
    })

    it("sessão sem roteiro pode ser jogada só com registros", async () => {
        const { play, versions, script } = await start(P("Ritual"))
        expect(versions).toEqual([{ version: null, at: play.startedAt }])
        expect(script.scenes).toEqual([])
        expect(await sessionPreps().countDocuments({})).toBe(0)
        expect((await send(`${play.id}/notes`, { id: op(), kind: "fact", text: "Aliança com os anões.", sceneId: null })).state.notes).toMatchObject([{ text: "Aliança com os anões." }])
        await send(`${play.id}/current`, toPlay("Portão"), 0, 404)
    })

    it("campanha arquivada só consulta", async () => {
        const { play } = await start()
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect(await load(play.id)).toMatchObject({ canEdit: false, play: { status: "open" } })
        expect((await send(`${play.id}/current`, toPlay("Portão"), 0, 409)).code).toBe("ARCHIVED")
        await read(api(`${play.id}/end`, "POST", {}), 409)
    })
})

describe("versão usada", () => {
    it("guarda também o plano inteiro, e só repete a cópia quando ele mudou", async () => {
        const played = async (id: string) => (await plays().findOne({ _id: id }))!.versions.at(-1)!.plan
        const copies = () => CampaignPlanVersions.find({ campaignId: world.id, kind: "play" }).sort({ version: 1 }).lean<CampaignPlanVersionDoc[]>()
        const first = (await start()).play.id
        await read(api(`${first}/end`, "POST", {}))
        const second = (await start()).play.id
        await read(api(`${second}/end`, "POST", {}))
        expect(await played(second)).toBe(await played(first))
        expect(await copies()).toHaveLength(1)

        await mutate(update("Altar", { title: "Altar partido" }))
        const third = (await start()).play.id
        expect(await played(third)).not.toBe(await played(first))
        const titles = (await copies()).map((copy) => copy.content.nodes.find((node) => node.id === P("Altar"))!.title)
        expect(titles).toEqual(["Altar", "Altar partido"])
    })

    it("sobrevive à limpeza, à edição do roteiro e à saída da sessão do plano", async () => {
        const { play, versions, changed } = await start()
        expect(changed).toBe(false)
        expect((await sessionVersions().findOne({ sessionId: S }))!.kind).toBe("play")
        // Mais cópias automáticas do que as que ficam guardadas.
        for (let i = 0; i < PREP_LIMITS.autoVersions + 3; i++) {
            await sessionPreps().updateOne({ _id: S }, { $unset: { editedAt: 1 } })
            const row = (await sessionBlocks().findOne({ _id: P("runas") }))!
            await read(prepApi(`${S}/blocks/${P("runas")}`, "POST", { type: "edit", content: { ...row.content, text: `Runas ${i}.` } }, { rev: row.revision }))
        }
        expect(await sessionVersions().countDocuments({ sessionId: S, kind: "auto" })).toBe(PREP_LIMITS.autoVersions)
        const after = await load(play.id)
        expect(after).toMatchObject({ changed: true, versions })
        expect(aloud(after)).toMatchObject({ text: "Runas brilham." })
        await mutate(remove("Descida"))
        const gone = await load(play.id)
        expect(gone).toMatchObject({ changed: false, play: { title: "Descida", chapter: "A cripta" }, script: { scenes: [{ title: "Portão" }, {}, {}] } })
        await read(api(`${play.id}/script`, "POST", {}), 404)
    })

    it("usar o roteiro atual guarda as duas versões e mantém as marcas", async () => {
        const { play } = await start()
        const same = (await read(api(`${play.id}/script`, "POST", {}))) as PlayDto
        expect(same.versions).toHaveLength(1)
        await send(`${play.id}/scenes/${P("Altar")}`, as("done"))
        await send(`${play.id}/current`, toPlay("Portão"))
        await rewrite("Runas apagadas.")
        await mutate(remove("Portão"))
        const next = (await read(api(`${play.id}/script`, "POST", {}))) as PlayDto
        expect(next).toMatchObject({ changed: false, versions: [{ version: 1 }, { version: 2 }], state: { current: { sceneId: null, revision: 2 }, scenes: { [P("Altar")]: { mark: "done" } } } })
        expect(next.script.scenes.map((scene) => scene.title)).toEqual(["Altar", "Fuga"])
    })

    it("o resumo da sessão também é o da versão, e mudá-lo avisa", async () => {
        await mutate(update("Descida", { summary: "O grupo desce." }))
        const { play, script } = await start()
        expect(script.session.summary).toBe("O grupo desce.")
        await mutate(update("Descida", { summary: "O grupo sobe." }))
        expect(await load(play.id)).toMatchObject({ changed: true, script: { session: { summary: "O grupo desce." } } })
        expect(await read(api(`${play.id}/script`, "POST", {}))).toMatchObject({ changed: false, versions: [{ version: 1 }, { version: 2 }], script: { session: { summary: "O grupo sobe." } } })
        await mutate(remove("Descida"))
        expect(await load(play.id)).toMatchObject({ changed: false, script: { session: { summary: "O grupo sobe." } } })
    })

    it("sem roteiro, o resumo também fica guardado", async () => {
        await mutate(update("Ritual", { summary: "O culto espera." }))
        const { play } = await start(P("Ritual"))
        await mutate(update("Ritual", { summary: "O culto fugiu." }))
        expect(await load(play.id)).toMatchObject({ changed: true, versions: [{ version: null }], script: { session: { summary: "O culto espera." } } })
        expect(await read(api(`${play.id}/script`, "POST", {}))).toMatchObject({ changed: false, versions: [{ version: null }, { version: null }], script: { session: { summary: "O culto fugiu." } } })
    })

    it("textos são os da versão; ligações e nomes, os de agora", async () => {
        const mira = await addEntry({ title: "Mira" })
        await sessionBlocks().updateOne({ _id: P("anel") }, { $set: { "content.ref": { type: "entry", kind: "npc", id: mira.id } } })
        const { play, script } = await start()
        expect(script.entries.map((entry) => entry.title)).toEqual(["Mira"])
        const row = await Scenes.create({ campaignId: world.id, name: "Portão da cripta" } as never)
        await mutate(update("Portão", { sceneId: String(row._id) }))
        expect((await load(play.id)).script.scenes[0]).toMatchObject({ sceneId: String(row._id), resources: [{ kind: "scene", state: "linked", label: "Portão da cripta" }, {}] })
        await Scenes.deleteMany({})
        await JournalEntries.updateOne({ _id: mira.id }, { $set: { deletedAt: new Date() } })
        const later = await load(play.id)
        expect(later.script.scenes[0]!.sceneId).toBeNull()
        expect(later.script.entries).toEqual([])
    })
})

describe("condução", () => {
    it("fora de ordem, com adiar, pular e retomar, e a repetição não aplica duas vezes", async () => {
        const { play } = await start()
        const operation = op()
        await send(`${play.id}/current`, toPlay("Fuga"), 0, 200, operation)
        const again = await send(`${play.id}/current`, toPlay("Fuga"), 0, 200, operation)
        expect(again.state.current).toEqual({ sceneId: P("Fuga"), revision: 1 })
        expect((await send(`${play.id}/scenes/${P("Fuga")}`, as("postponed", 1))).state).toMatchObject({ current: { sceneId: null, revision: 2 }, scenes: { [P("Fuga")]: { mark: "postponed", revision: 1 } } })
        await send(`${play.id}/scenes/${P("Altar")}`, as("skipped"))
        expect((await send(`${play.id}/current`, toPlay("Fuga", 1), 2)).state).toMatchObject({ current: { sceneId: P("Fuga") }, scenes: { [P("Fuga")]: { mark: null }, [P("Altar")]: { mark: "skipped" } } })
        expect((await send(`${play.id}/scenes/${P("Altar")}`, as("done"), 0, 409)).code).toBe("REVISION_CONFLICT")
        await send(`${play.id}/scenes/${P("nada")}`, as("done"), 0, 404)
        expect((await send(`${play.id}/clues/${P("anel")}`, { found: true, sceneId: P("Fuga") })).state.clues[P("anel")]).toMatchObject({ found: true, sceneId: P("Fuga") })
        // Só pista se marca como descoberta.
        await send(`${play.id}/clues/${P("runas")}`, { found: true, sceneId: null }, 0, 404)
        await send(`${play.id}/scenes/${P("Altar")}`, as("outra"), 1, 400)
    })

    it("a pista descoberta chega ao diário pela mão do mestre, ligada à partida e sem a verdade dela", async () => {
        const ring = await addEntry({ title: "Anel", kind: "item", body: "Um anel antigo.\n\n> [!segredo]\n> NOTA-DO-MESTRE", visibility: party })
        await sessionBlocks().updateOne({ _id: P("anel") }, { $set: { "content.reveals": "O anel tem o brasão do duque.", "content.ref": { type: "entry", id: ring.id } } })
        const { play } = await start()
        const path = `entries/${ring.id}/knowledge`
        const seen = (as: string) => read(journal(`entries/${ring.id}`, "GET", undefined, { as })) as Promise<JournalEntryDto>
        await send(`${play.id}/clues/${P("anel")}`, { found: true, sceneId: P("Altar") })
        expect((await seen(U.A)).knowledge ?? []).toEqual([])

        // O que `ClueDiscovery` preenche e o diálogo envia, com a sessão resolvida pela lista que o servidor devolve.
        const { script, state: now } = await load(play.id)
        const clue = script.blocks.find(({ id }) => id === P("anel"))!.content
        if (clue.kind !== "clue") throw new Error("O trecho não é uma pista")
        const scene = script.scenes.find(({ id }) => id === now.clues[P("anel")]!.sceneId)!.title
        const session = ((await read(journal(path))) as EntryKnowledgeDto).sessions.find((row) => row.play === play.id)!.id
        const { input } = knowledgeInput(emptyKnowledge({ text: clue.reveals, to: [PARTY], discovery: { how: `Na cena “${scene}”`, session, by: [] } }))
        await read(journal(path, "POST", { knowledge: input, release: null }, { as: U.A }), 403)
        await read(journal(path, "POST", { knowledge: input, release: null }), 201)

        expect(await JournalKnowledge.find({ campaignId: world.id }).lean()).toMatchObject([{ entryId: ring.id, createdBy: U.gm, updatedBy: U.gm, grants: [{ to: PARTY, session: play.id }] }])
        for (const as of [U.A, U.B]) {
            const entry = await seen(as)
            const chronology = (await read(journal("chronology", "GET", undefined, { as }))) as ChronologyDto
            const told = { text: "O anel tem o brasão do duque.", discovery: { how: "Na cena “Altar”", session: { id: play.id } } }
            expect(entry.knowledge).toMatchObject([told])
            expect(chronology.sessions[0]!.discoveries).toMatchObject([{ entry: { id: ring.id }, knowledge: told }])
            expect(JSON.stringify([entry, chronology])).not.toMatch(/está vivo|NOTA-DO-MESTRE|"truth"|"master"/)
        }
    })

    it("pôr em jogo com atraso não apaga a marca que outra aba salvou", async () => {
        const { play } = await start()
        await send(`${play.id}/current`, toPlay("Portão"))
        // A aba A ficou sem conexão com "pôr Altar em jogo"; a B conclui o Altar, o que não muda a cena em jogo.
        await send(`${play.id}/scenes/${P("Altar")}`, as("done"))
        expect((await send(`${play.id}/current`, toPlay("Altar"), 1, 409)).code).toBe("REVISION_CONFLICT")
        expect((await load(play.id)).state).toMatchObject({ current: { sceneId: P("Portão"), revision: 1 }, scenes: { [P("Altar")]: { mark: "done", revision: 1 } } })
        // Tendo visto a marca, é retomar. A de uma revisão antiga também é recusada.
        await send(`${play.id}/scenes/${P("Altar")}`, as("postponed"), 1)
        await send(`${play.id}/current`, toPlay("Altar", 1), 1, 409)
        expect((await send(`${play.id}/current`, toPlay("Altar", 2), 1)).state).toMatchObject({ current: { sceneId: P("Altar") }, scenes: { [P("Altar")]: { mark: null } } })
        await send(`${play.id}/current`, { sceneId: P("Fuga") }, 2, 400)
    })

    it("marcar com atraso não encerra a cena que outra aba pôs em jogo", async () => {
        const { play } = await start()
        await send(`${play.id}/current`, toPlay("Altar"))
        await send(`${play.id}/scenes/${P("Altar")}`, as("done"), 0, 409)
        expect((await load(play.id)).state).toMatchObject({ current: { sceneId: P("Altar") }, scenes: {} })
        // Marcar outra cena não tem nada a ver com a que está em jogo.
        await send(`${play.id}/scenes/${P("Fuga")}`, as("skipped"))
        expect((await send(`${play.id}/scenes/${P("Altar")}`, as("done", 1))).state.current.sceneId).toBeNull()
    })

    it("cada mudança avança a revisão da partida que vai nas respostas", async () => {
        const { play, revision } = await start()
        const marked = await send(`${play.id}/scenes/${P("Altar")}`, as("done"))
        const noted = await send(`${play.id}/notes`, { id: op(), kind: "fact", text: "x", sceneId: null })
        await ownerTransaction(world.id, U.gm, async (_viewer, session) => linkToOpenPlay(world.id, await recording(), session))
        expect([revision, marked.revision, noted.revision, (await load(play.id)).revision]).toEqual([1, 2, 3, 4])
    })

    it("dois comandos ao mesmo tempo em itens diferentes valem os dois", async () => {
        const { play } = await start()
        await Promise.all([send(`${play.id}/scenes/${P("Altar")}`, as("done")), send(`${play.id}/scenes/${P("Fuga")}`, as("skipped")), send(`${play.id}/notes`, { id: op(), kind: "note", text: "x", sceneId: null })])
        expect((await load(play.id)).state).toMatchObject({ scenes: { [P("Altar")]: { mark: "done" }, [P("Fuga")]: { mark: "skipped" } }, notes: [{ text: "x" }] })
    })

    it("o conflito numa anotação não afeta outra, e a repetida não duplica", async () => {
        const { play } = await start()
        const [a, b, operation] = [op(), op(), op()]
        const note = { id: a, kind: "fact", text: "Aliança", sceneId: P("Portão") }
        await send(`${play.id}/notes`, note, 0, 200, operation)
        await send(`${play.id}/notes`, note, 0, 200, operation)
        expect((await send(`${play.id}/notes`, note, 0, 409)).code).toBe("REVISION_CONFLICT")
        await send(`${play.id}/notes`, { ...note, id: b, kind: "note", text: "Outra", sceneId: P("nada") })
        await send(`${play.id}/notes/${a}`, { kind: "fact", text: "Aliança com os anões" }, 1, 200, op(), "PATCH")
        await send(`${play.id}/notes/${a}`, { kind: "fact", text: "Atrasada" }, 1, 409, op(), "PATCH")
        await send(`${play.id}/notes/${b}`, { kind: "note", text: "Outra, revista" }, 1, 200, op(), "PATCH")
        expect((await load(play.id)).state.notes).toMatchObject([{ text: "Aliança com os anões", sceneId: P("Portão"), revision: 2 }, { text: "Outra, revista", sceneId: null, revision: 2 }])
        await send(`${play.id}/notes/${a}`, undefined, 2, 200, op(), "DELETE")
        await send(`${play.id}/notes/${a}`, { kind: "fact", text: "Tarde" }, 2, 409, op(), "PATCH")
        expect((await load(play.id)).state.notes).toHaveLength(1)
        await send(`${play.id}/notes`, { ...note, id: op(), text: "   " }, 0, 400)
    })

    it("encerrada, não conduz mais, mas aceita registros; a próxima mostra o que ficou, sem copiar marcas", async () => {
        const { play } = await start()
        await send(`${play.id}/scenes/${P("Portão")}`, as("done"))
        await send(`${play.id}/scenes/${P("Altar")}`, as("postponed"))
        await read(api(`${play.id}/end`, "POST", {}))
        await read(api(`${play.id}/end`, "POST", {}))
        expect((await send(`${play.id}/scenes/${P("Fuga")}`, as("done"), 0, 409)).code).toBe("PLAY_CLOSED")
        await send(`${play.id}/notes`, { id: op(), kind: "fact", text: "O duque fugiu.", sceneId: null })
        const next = await start()
        expect(next.state).toEqual({ current: { sceneId: null, revision: 0 }, scenes: {}, clues: {}, notes: [], pace: { track: [{ at: next.play.startedAt, sceneId: null, paused: false }], clockRevision: 0, settings: null, settingsRevision: 0, dismissed: [] } })
        expect(next.script).toMatchObject({ before: { [P("Portão")]: { mark: "done" }, [P("Altar")]: { mark: "postponed" } }, previous: { id: play.id, postponed: ["Altar"], facts: ["O duque fugiu."] } })
        expect(await list()).toMatchObject({ open: { id: next.play.id }, past: [{ id: play.id, status: "closed" }] })
    })
})

describe("gravação", () => {
    it("vincula nas duas ordens, aceita várias e pode desvincular", async () => {
        const first = await recording()
        const { play, recordings } = await start()
        expect(recordings.map((row) => row.id)).toEqual([first])
        await sessions().updateOne({ _id: first }, { $set: { open: false, status: "completed" } })
        const second = await recording({ startedAt: Date.now() + 1000 })
        const link = () => ownerTransaction(world.id, U.gm, (_viewer, session) => linkToOpenPlay(world.id, second, session))
        expect(await link()).toBe(true)
        await link()
        expect((await load(play.id)).recordings.map((row) => row.id)).toEqual([first, second])
        const without = (await read(api(`${play.id}/recordings/${first}`, "DELETE"))) as PlayDto
        expect(without).toMatchObject({ recordings: [{ id: second }], linkable: [{ id: first }] })
        // Desvincular não toca na gravação, e encerrar a partida não a encerra.
        await read(api(`${play.id}/end`, "POST", {}))
        expect(await sessions().findOne({ _id: second })).toMatchObject({ open: true, status: "recording", revision: 1 })
        expect(((await read(api(`${play.id}/recordings/${first}`, "POST"))) as PlayDto).recordings).toHaveLength(2)
    })

    it("sem partida aberta não vincula nada; a de outra campanha não entra, e a que está terminando também não", async () => {
        const id = await recording({ status: "finalizing" })
        expect(await ownerTransaction(world.id, U.gm, (_viewer, session) => linkToOpenPlay(world.id, id, session))).toBe(false)
        const { play, recordings } = await start()
        expect(recordings).toEqual([])
        const foreign = await recording({ campaignId: world.other })
        await read(api(`${play.id}/recordings/${foreign}`, "POST"), 404)
    })
})

describe("sigilo", () => {
    it("recusa jogador, ex-mestre, administrador e simulação em toda chamada", async () => {
        const { play } = await start()
        const attempts: [string, string, unknown?][] = [["", "GET"], [`script?session=${S}`, "GET"], [play.id, "GET"], ["", "POST", { sessionId: S }], [`${play.id}/current`, "POST", { sceneId: null, sceneRevision: null }], [`${play.id}/scenes/${P("Altar")}`, "POST", as("done")], [`${play.id}/clues/${P("anel")}`, "POST", { found: true, sceneId: null }], [`${play.id}/notes`, "POST", { id: op(), kind: "fact", text: "x", sceneId: null }], [`${play.id}/notes/${op()}`, "PATCH", { kind: "fact", text: "x" }], [`${play.id}/notes/${op()}`, "DELETE"], [`${play.id}/script`, "POST", {}], [`${play.id}/recordings/${op()}`, "POST"], [`${play.id}/recordings/${op()}`, "DELETE"], [`${play.id}/end`, "POST", {}]]
        await MemberModel.updateOne({ campaignId: world.id, userId: U.B }, { $set: { status: "left" } })
        for (const [path, method, data] of attempts) {
            await read(api(path, method, data, { as: U.A }), 403)
            await read(api(path, method, data, { as: U.B }), 404)
            state.permissions = ["*", "campaigns.play"]
            await read(api(path, method, data, { as: U.admin }), 404)
            state.permissions = ["campaigns.play"]
            state.realUserId = U.admin
            await read(api(path, method, data), 404)
            state.realUserId = undefined
        }
        await read(api(play.id, "GET", undefined, { campaign: world.other }), 404)
        await read(api(`${play.id}/nada`, "POST", {}), 404)
        // Sem identificar a operação, nada muda.
        const bare = new NextRequest(`http://localhost/api/campaigns/${world.id}/plays/${play.id}/end`, { method: "POST" })
        expect((await playsRoute(bare, { params: Promise.resolve({ id: world.id, path: [play.id, "end"] }) as Promise<{ id: string }> })).status).toBe(400)
        expect((await load(play.id)).play.status).toBe("open")
    })

    it("o aviso vai só ao mestre e leva só a campanha; auditoria e log não citam textos", async () => {
        const warn = vi.spyOn(logger, "warn")
        const { play } = await start()
        await send(`${play.id}/notes`, { id: op(), kind: "fact", text: "SEGREDO do mestre", sceneId: P("Portão") })
        await send(`${play.id}/scenes/${P("Altar")}`, as("done"))
        expect(publish).toHaveBeenCalledTimes(3)
        for (const [channels, event, data] of publish.mock.calls) {
            expect(channels).toEqual([expect.stringContaining(U.gm)])
            expect([event, data]).toEqual(["campaigns.play.changed", { campaignId: world.id }])
        }
        const written = JSON.stringify([audit.mock.calls, warn.mock.calls])
        expect(audit).toHaveBeenCalledTimes(3)
        for (const secret of ["SEGREDO", "Descida", "Portão", "Altar", "cripta"]) expect(written).not.toContain(secret)
        warn.mockRestore()
    })

    it("uma falha ao avisar não desfaz a partida", async () => {
        publish.mockRejectedValueOnce(new Error("fora"))
        await start()
        expect(await plays().countDocuments({ status: "open" })).toBe(1)
    })
})

it("o roteiro da sessão continua abrindo e mostra a versão usada na partida", async () => {
    await start()
    expect(((await read(prepApi(S))) as SessionPrepDto).run).toMatchObject({ manual: true })
    expect(await read(prepApi(`${S}/versions`))).toMatchObject([{ kind: "play", scenes: 3, blocks: 2 }])
})
