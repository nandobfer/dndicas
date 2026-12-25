import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"
import type { AnalysisItem, BatchResult, SessionAnalysis } from "@/features/campaigns/analysis/types"
import { MemberModel } from "@/features/campaigns/models"
import { JournalEntries, JournalStates, JournalVersions } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { analyses, items } from "@/features/campaigns/models/session-analysis"
import type { ClosingDto } from "@/features/campaigns/play/dto"
import { readAnalysis } from "@/features/campaigns/server/analysis/queries"
import { holdAnalysisWorker } from "@/features/campaigns/server/analysis/worker"
import { getEntry } from "@/features/campaigns/server/journal/entries"
import { readState } from "@/features/campaigns/server/journal/state"
import { loadViewer } from "@/features/campaigns/server/journal/visibility"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, editEntry, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { addPeople, addRecording, answer, codeOf, drain, generateCount, prompts, resetAnalysis, type Answers } from "./ai"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
// A rota exige o cookie da sessão, fora do que se testa aqui: dono e vínculo continuam conferidos pelo serviço.
vi.mock("@/features/campaigns/server/call/authorization", async () => ({ authorizeCall: async () => ({ user: (await import("../world/mocks")).state.user }) }))
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))
vi.mock("@/features/campaigns/server/dto", async (original) => ({ ...(await original<object>()), userLabels: async () => new Map() }))
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/session-analysis", async () => (await import("./mocks")).analysisServer)

setupWorld()
const S = P("Descida")
const SCENE = P("Portão")
beforeEach(async () => {
    holdAnalysisWorker(true)
    await resetAnalysis()
    await JournalEntries.deleteMany({})
    await JournalStates.deleteMany({})
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida"), add("Altar", "scene", "Descida")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    answer(story)
})

const T = 1_700_000_000_000
const DAY = 86_400_000
const playApi = caller("plays", playsRoute as unknown as Handler)
const SUMMARY = "O grupo salvou Mirella.\n\nToren encontrou o Cetro Solar.\n\nO grupo aceitou resgatar o irmão de Mirella.\n\nO portão foi aberto.\n\nGarrick quer atacar o duque amanhã."
const FACTS = ["Mirella foi salva pelo grupo", "Toren achou o Cetro Solar", "O grupo aceitou o resgate", "O portão se abriu"]
const SOURCES = ["salvou Mirella", "Cetro Solar", "aceitou resgatar", "portão foi aberto"]
/** Uma leitura do resumo do mestre, com o cenário da tarefa: aliado, item e missão confirmados, e um plano que não aconteceu. */
const story: Answers = {
    digest: (prompt) => ({
        events: [
            ...FACTS.map((text, i) => ({ type: "event", nature: "ocorreu", text, about: [], refs: [codeOf(prompt, SOURCES[i]!)] })),
            { type: "decision", nature: "intencao", text: "Garrick quer atacar o duque", about: ["Garrick"], refs: [codeOf(prompt, "atacar o duque")] },
        ].filter((event) => event.refs[0] !== "X0"),
    }),
    recap: (prompt) => ({ title: "Resgate", summary: [{ text: "Mirella foi salva.", refs: [codeOf(prompt, FACTS[0]!)] }] }),
    wiki: (prompt) => {
        const head = prompt.split("\n")[0]!
        const row = (fact: number, over: object) => ({ target: "new", refs: [codeOf(prompt, FACTS[fact]!)], ...over })
        if (head.includes("personagens e NPCs")) return { entries: [row(0, { kind: "npc", name: "Mirella", text: "Aliada salva pelo grupo.", bond: "Aliada" })] }
        if (head.includes("locais, facções")) return { entries: [row(1, { kind: "item", name: "Cetro Solar", text: "Encontrado por Toren.", holder: "Mirella" })] }
        if (head.includes("missões")) return { entries: [row(2, { kind: "quest", name: "Resgatar o irmão", text: "O grupo aceitou o resgate.", relations: [{ name: "Mirella", label: "pediu" }], steps: [{ text: "Achar o cativeiro", done: false }] })] }
        if (head.includes("acontecimentos")) return { entries: [row(3, { kind: "event", name: "O portão aberto", text: "O portão se abriu.", timeline: "" })] }
        return { entries: [] }
    },
    plan: (prompt) => ({ items: [{ target: codeOf(prompt, "Portão"), text: "O portão foi aberto.", refs: [codeOf(prompt, FACTS[3]!)] }] }),
    state: (prompt) => ({ items: [{ field: "situation", text: "Mirella está a salvo.", refs: [codeOf(prompt, FACTS[0]!)] }] }),
}

let route: (req: NextRequest, ctx: { params: Promise<{ id: string; path?: string[] }> }) => Promise<Response>
beforeEach(async () => void (route ??= (await import("@/app/api/campaigns/[id]/analysis/[[...path]]/route")).POST as typeof route))
const api = caller("analysis", ((...args: Parameters<typeof route>) => route(...args)) as unknown as Handler)

async function play(over: Record<string, unknown> = {}) {
    const dto = (await read(playApi("manual", "POST", { sessionId: S, title: "", startedAt: T, endedAt: T + 3_600_000, summary: SUMMARY, finished: true, ...over }), 201)) as ClosingDto
    await drain()
    return dto.play.id
}
const view = (id: string) => readAnalysis(world.id, U.gm, id)
type View = SessionAnalysis
const find = (v: View, title: string, group = "wiki") => v.items.find((item) => item.group === group && (item.proposal?.title ?? item.content.title) === title)!
const refOf = (item: AnalysisItem) => ({ item: item.id, revision: item.review!.revision })
const post = (id: string, body: object, status = 200, as = U.gm) => read(api(`${id}/review`, "POST", { operation: op(), ...body }, { as }), status) as Promise<{ code?: string; error?: string }>
const batch = (id: string, list: AnalysisItem[], operation = op()) => read(api(`${id}/batch`, "POST", { operation, items: list.map((item) => ({ id: item.id, revision: item.review!.revision, entry: item.proposal?.current?.revision ?? null })) })) as Promise<BatchResult>
const apply = async (id: string, title: string, over: object = {}, status = 200) => {
    const item = find(await view(id), title)
    return post(id, { kind: "apply", ...refOf(item), entry: item.proposal!.current?.revision ?? null, ...over }, status)
}
const entry = (title: string) => JournalEntries.findOne({ campaignId: world.id, "draft.title": title, deletedAt: null }).lean()
const node = async (id: string) => (await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes.find((row) => row.id === id)!
const contentOf = ({ proposal: p }: AnalysisItem, over: object = {}) => ({ title: p!.title, kind: p!.kind, text: p!.text, status: p!.status, aliases: p!.aliases, relations: p!.relations.map(({ name, label }) => ({ name, label })), timeline: p!.timeline, attachments: p!.attachments, mode: p!.mode, target: p!.target, ...over })

describe("aprovar em conjunto", () => {
    it("aliado, item e missão entram ligados; a intenção fica fora; repetir não duplica", async () => {
        const id = await play()
        const before = await view(id)
        const outside = before.items.filter((item) => item.group === "outside")
        expect(outside.map((item) => [item.nature, item.content.text])).toEqual([["intencao", "Garrick quer atacar o duque"]])
        const list = before.items.filter((item) => item.group === "wiki" || item.group === "plan")
        const operation = op()
        const result = await batch(id, list, operation)
        expect(result.left).toEqual([])
        expect(result.applied).toHaveLength(list.length)
        const [mirella, cetro, quest, event] = await Promise.all([entry("Mirella"), entry("Cetro Solar"), entry("Resgatar o irmão"), entry("O portão aberto")])
        expect(mirella).toMatchObject({ kind: "npc", visibility: { mode: "master" }, draft: { details: { bond: "Aliada" } } })
        expect(cetro!.draft.details!.holder).toBe(String(mirella!._id))
        expect(quest!.draft.relations.map((r) => [String(r.entryId), r.label])).toEqual([[String(mirella!._id), "pediu"]])
        expect(quest!.draft.details!.steps).toEqual([{ text: "Achar o cativeiro", done: false }])
        expect(cetro!.draft.sources).toMatchObject([{ kind: "play", playId: id }])
        // O roteiro usa o acontecimento que o diário acabou de receber, e a sessão, o capítulo dela.
        expect(event).toMatchObject({ happened: true })
        expect((await node(SCENE)).entryId).toBe(String(event!._id))
        expect((await node(S)).entryId).toBe(String((await entry("Resgate"))!._id))
        expect((await plays().findOne({ _id: id }))!.scenes[SCENE]!.mark).toBe("done")
        const count = await JournalEntries.countDocuments({})
        expect((await batch(id, list, operation)).left).toEqual([])
        expect(await JournalEntries.countDocuments({})).toBe(count)
        expect(JSON.stringify(await JournalEntries.find({}).lean())).not.toContain("duque")
        // Reprocessar também não: o que foi aprovado é reconhecido.
        const { revision } = await view(id)
        await read(api(`${id}/reprocess`, "POST", { operation: op(), revision }))
        await drain()
        expect((await view(id)).items.filter((item) => item.group === "wiki" && item.review!.status === "pending")).toEqual([])
        expect(await JournalEntries.countDocuments({})).toBe(count)
    })

    it("a ligação com quem ainda não foi aprovado é completada depois", async () => {
        const id = await play()
        await apply(id, "Resgatar o irmão")
        await apply(id, "Cetro Solar")
        expect((await entry("Resgatar o irmão"))!.draft.relations).toEqual([])
        expect(find(await view(id), "Cetro Solar").proposal!.waiting).toEqual(["Mirella"])
        await apply(id, "Mirella")
        const mirella = String((await entry("Mirella"))!._id)
        expect((await entry("Resgatar o irmão"))!.draft.relations.map((r) => String(r.entryId))).toEqual([mirella])
        expect((await entry("Cetro Solar"))!.draft.details!.holder).toBe(mirella)
        expect(find(await view(id), "Cetro Solar").proposal!.waiting).toEqual([])
    })

    it("o que mudou no meio fica de fora com o motivo, e o resto entra", async () => {
        const id = await play()
        const before = await view(id)
        const list = [find(before, "Mirella"), find(before, "Cetro Solar")]
        await post(id, { kind: "edit-proposal", ...refOf(list[0]!), content: contentOf(list[0]!, { title: "Mirella de Varn" }) })
        const result = await batch(id, [...list, before.items.find((item) => item.group === "state")!, before.items.find((item) => item.group === "outside")!])
        expect(result.applied).toEqual([list[1]!.id])
        expect(result.left).toHaveLength(3)
        expect(result.left.every((row) => row.reason.length > 10)).toBe(true)
        expect(await entry("Cetro Solar")).toBeTruthy()
        expect(await entry("Mirella")).toBeNull()
    })

    it("jogador não aprova, não registra fato e não corrige", async () => {
        const id = await play()
        const item = find(await view(id), "Mirella")
        for (const [path, body] of [["batch", { items: [{ id: item.id, revision: 1 }] }], ["fact", { title: "x", text: "y" }], ["review", { kind: "withdraw", ...refOf(item) }]] as const)
            expect((await api(`${id}/${path}`, "POST", { operation: op(), ...body }, { as: U.A })).status).toBeGreaterThanOrEqual(403)
        expect(await JournalEntries.countDocuments({})).toBe(0)
    })
})

describe("corrigir e retirar", () => {
    const edit = async (id: string, title: string, over: object) => {
        await post(id, { kind: "reopen", items: [{ id: find(await view(id), title).id, revision: find(await view(id), title).review!.revision }] })
        const item = find(await view(id), title)
        await post(id, { kind: "edit-proposal", ...refOf(item), content: contentOf(item, over) })
    }

    it("troca só o trecho da sessão, sem repetir o que já estava lá", async () => {
        const id = await play()
        await apply(id, "Mirella")
        const saved = (await entry("Mirella"))!
        await JournalEntries.updateOne({ _id: saved._id }, { $set: { "draft.body": `${saved.draft.body}\n\nNota do mestre.` }, $inc: { revision: 1 } })
        await edit(id, "Mirella", { text: "Aliada que o grupo salvou da cripta." })
        await apply(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe("Aliada que o grupo salvou da cripta.\n\nNota do mestre.")
        expect(await JournalEntries.countDocuments({})).toBe(1)
    })

    it("se o mestre já mexeu no trecho, pergunta antes", async () => {
        const id = await play()
        await apply(id, "Mirella")
        await JournalEntries.updateOne({ campaignId: world.id }, { $set: { "draft.body": "Reescrito." }, $inc: { revision: 1 } })
        await edit(id, "Mirella", { text: "Outra versão." })
        expect((await apply(id, "Mirella", {}, 409)).code).toBe("TEXT_CHANGED")
        await apply(id, "Mirella", { changed: "append" })
        expect((await entry("Mirella"))!.draft.body).toBe("Reescrito.\n\nOutra versão.")
    })

    it("“Isto não aconteceu” exclui a que nasceu dali; numa entrada mudada, tira só o que pôs", async () => {
        const id = await play()
        await apply(id, "Mirella")
        await apply(id, "Cetro Solar")
        const cetro = (await entry("Cetro Solar"))!
        await JournalEntries.updateOne({ _id: cetro._id }, { $set: { "draft.body": `${cetro.draft.body}\n\nBrilha à noite.` }, $inc: { revision: 1 } })
        for (const title of ["Mirella", "Cetro Solar"]) await post(id, { kind: "withdraw", ...refOf(find(await view(id), title)) })
        expect(await entry("Mirella")).toBeNull()
        expect((await JournalEntries.findOne({ "draft.title": "Mirella" }).lean())!.deletedAt).toBeTruthy()
        const left = (await entry("Cetro Solar"))!
        expect(left.draft.body).toBe("Brilha à noite.")
        expect(left.draft.sources).toEqual([])
        expect(find(await view(id), "Mirella").review!.status).toBe("rejected")
        // Rejeitado continua rejeitado depois de refazer a análise.
        const { revision } = await view(id)
        await read(api(`${id}/reprocess`, "POST", { operation: op(), revision }))
        await drain()
        expect((await view(id)).items.filter((item) => item.proposal?.title === "Mirella").map((item) => item.review!.status)).toEqual(["rejected"])
    })
})

describe("o que a correção e a retirada não podem apagar", () => {
    const correct = async (id: string, title: string, over: object) => {
        const item = find(await view(id), title)
        if (item.review!.status !== "pending") await post(id, { kind: "reopen", items: [{ id: item.id, revision: item.review!.revision }] })
        const open = find(await view(id), title)
        await post(id, { kind: "edit-proposal", ...refOf(open), content: contentOf(open, over) })
    }
    const change = async (title: string, set: object) => JournalEntries.updateOne({ campaignId: world.id, "draft.title": title, deletedAt: null }, { $set: set, $inc: { revision: 1 } })
    /** O mestre salva pelo diário, que guarda a versão anterior. */
    const saveBody = async (body: string, title = "Mirella") => {
        const { _id, kind, revision, draft } = (await entry(title))!
        await editEntry(String(_id), revision, { kind, title, body, status: draft.status, sources: [], details: draft.details ?? null, timeline: draft.timeline ?? null })
    }
    const drop = async (id: string, title: string) => post(id, { kind: "withdraw", ...refOf(find(await view(id), title)) })

    it.each([
        ["o nome", { "draft.title": "Mirella de Varn" }],
        ["uma etiqueta", { "draft.tags": ["aliada"] }],
    ])("retirar não exclui a entrada em que o mestre mudou %s", async (_, set) => {
        const id = await play()
        await apply(id, "Mirella")
        const { _id } = (await entry("Mirella"))!
        await change("Mirella", set)
        await drop(id, "Mirella")
        expect(await JournalEntries.findById(_id).lean()).toMatchObject({ deletedAt: null, draft: { body: "", title: (set as Record<string, unknown>)["draft.title"] ?? "Mirella" } })
    })

    it("a ligação completada pela revisão não conta como mudança do mestre", async () => {
        const id = await play()
        await apply(id, "Cetro Solar")
        await apply(id, "Mirella")
        expect((await entry("Cetro Solar"))!.draft.details!.holder).toBeTruthy()
        await drop(id, "Cetro Solar")
        expect(await entry("Cetro Solar")).toBeNull()
    })

    it("corrigir uma proposta que substituiu o texto mantém o parágrafo que o mestre escreveu depois", async () => {
        await addEntry({ title: "Mirella", body: "Texto antigo." })
        const id = await play()
        const target = find(await view(id), "Mirella").proposal!.options.find((option) => option.title === "Mirella")!.id
        await correct(id, "Mirella", { target, mode: "replace", text: "Aliada do grupo." })
        await apply(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe("Aliada do grupo.")
        await change("Mirella", { "draft.body": "Aliada do grupo.\n\nTeme o duque." })
        await correct(id, "Mirella", { target, mode: "replace", text: "Aliada fiel do grupo." })
        expect(find(await view(id), "Mirella").proposal!.applied!.next).toBe("Aliada fiel do grupo.\n\nTeme o duque.")
        await apply(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe("Aliada fiel do grupo.\n\nTeme o duque.")
    })

    it.each(["Aliada que o grupo salvou da cripta.", "Aliada"])("item aprovado antes da DND-132: corrigir para “%s” troca o fato, sem deixar as duas versões", async (text) => {
        const id = await play()
        await apply(id, "Mirella")
        await items().updateMany({}, { $unset: { "applied.made": 1, "applied.created": 1 } })
        await saveBody("Aliada salva pelo grupo.\n\nNota do mestre.")
        await correct(id, "Mirella", { text })
        const next = `${text}\n\nNota do mestre.`
        expect(find(await view(id), "Mirella").proposal!.applied!.next).toBe(next)
        await apply(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe(next)
        expect((await JournalMoments.findOne({ campaignId: world.id, entryId: String((await entry("Mirella"))!._id) }).lean())!.now.draft.body).not.toContain("salva pelo grupo")
    })

    it.each([
        ["repetido pelo mestre", (text: string) => `${text}\n\nO vigia repetiu: ${text}`],
        ["só dentro de uma frase do mestre", (text: string) => `O vigia repetiu: ${text}`],
    ])("trecho %s: retirar e corrigir perguntam antes e não cortam a frase dele", async (_, bodyOf) => {
        const id = await play()
        await apply(id, "Mirella")
        const text = bodyOf((await entry("Mirella"))!.draft.body)
        await change("Mirella", { "draft.body": text })
        const item = find(await view(id), "Mirella")
        expect(item.proposal!.applied).toMatchObject({ intact: false })
        expect((await post(id, { kind: "withdraw", ...refOf(item) }, 409)).code).toBe("TEXT_UNKNOWN")
        await correct(id, "Mirella", { text: "Fugiu da cripta." })
        expect((await apply(id, "Mirella", {}, 409)).code).toBe("TEXT_UNKNOWN")
        await apply(id, "Mirella", { changed: "append" })
        expect((await entry("Mirella"))!.draft.body).toBe(`${text}\n\nFugiu da cripta.`)
        await drop(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe(text)
    })

    /** O mestre repete do outro lado algo que continua acima do trecho, que não saiu do lugar. */
    const CONTEXT = "## Contexto\n\nChovia.\n\n## Registro\n\nRelato do vigia."
    const NESTED = "# Norte\n\nA torre.\n\n# Sul\n\n## Registro\n\nRelato do vigia."
    const REPEATED: [string, string, (text: string) => string][] = [
        ["título de outra seção", CONTEXT, (text) => `${CONTEXT}${text}\n\n## Contexto\n\nA chuva parou.`],
        ["parágrafo de outra seção", CONTEXT, (text) => `${CONTEXT}${text}\n\n## Mais tarde\n\nChovia.`],
        ["outro título-pai", NESTED, (text) => `${NESTED}${text}\n\n# Norte\n\nA torre caiu.`],
        ["título da seção, mas dentro de código,", CONTEXT, (text) => `${CONTEXT}${text}\n\n~~~\n## Registro\n~~~\n\nA chuva parou.`],
        ["separador, só abaixo,", "## Registro da sessão\n\n---\n\nRelato do vigia.", (text) => `## Registro da sessão\n\n---\n\nRelato do vigia.${text}\n\n---\n\n## Cenas adiadas\n\nA torre.`],
        ["separador, com edição acima,", "## Registro da sessão\n\nChove.\n\n---\n\nRelato do vigia.", (text) => `## Registro da sessão\n\nChove muito.\n\n---\n\nRelato do vigia.${text}\n\n---\n\nA torre.`],
    ]
    /** Num salvamento só, o mestre leva o parágrafo de cima e o trecho para outra parte da entrada; o que vem abaixo não muda. */
    const RETOLD = (inserted: string, below: string): [(text: string) => string[], string] => [
        (text) => [`## Registro\n\nRelato do vigia.\n\n${text}\n\n${below}`, `## Registro\n\n${inserted}\n\nRelato do vigia.\n\n${text}\n\n${below}`],
        "## Registro\n\nRelato do vigia.",
    ]
    const CODE = "~~~\n# Exemplo\n~~~"
    const VIGIA = "## Relato do vigia\n\nO vigia chegou."
    /** Como o mestre chega a um texto em que o único trecho igual ao aprovado é dele. */
    const COPIED: [string, (text: string) => string[], string?][] = [
        ["copiou para uma seção que já existia e apagou a original", (text) => [`${VIGIA}\n\n${text}`], `${VIGIA}\n\n## Registro da sessão`],
        ["copiou para baixo de outro separador igual", (text) => [`Vive em Varn.\n\n---\n\n${text}`], "Vive em Varn.\n\n---\n\nTeme o duque.\n\n---"],
        ["copiou para uma seção nova de mesmo título, antes da original", (text) => [`## Registro da sessão\n\n${text}\n\n## Registro da sessão`], "## Registro da sessão"],
        ["recontou em seção nova com o título de outra que ficou abaixo", ...RETOLD("## Cenas adiadas", "## Cenas adiadas\n\nA torre.")],
        ["recontou em seção nova de título inédito", ...RETOLD("## Segunda noite", "## Cenas adiadas\n\nA torre.")],
        ["recontou em seção nova com o título da original", ...RETOLD("## Registro", "## Cenas adiadas\n\nA torre.")],
        ["recontou depois de um separador igual ao que ficou abaixo", ...RETOLD("---", "---\n\nA torre.")],
        ["recontou acima e deixou o título da seção original", (text) => [`## Registro\n\nRelato do vigia.\n\n${text}\n\n## Registro\n\nA torre.`], "## Registro\n\nRelato do vigia."],
        ["recontou sob outro título-pai", (text) => [`# Sul\n\n# Norte\n\nA torre.\n\n## Registro\n\nRelato do vigia.\n\n${text}\n\n# Sul\n\nNotas da revisão.`], NESTED],
        ["recontou acima e deixou o título-pai da original", (text) => [`${NESTED}\n\n${text}\n\n# Sul\n\nNotas da revisão.`], NESTED],
        ["recontou sob outro título em negrito", (text) => [`**Sul**\n\n**Norte**\n\nA torre.\n\nRelato do vigia.\n\n${text}\n\n**Sul**\n\nNotas da revisão.`], "**Norte**\n\nA torre.\n\n**Sul**\n\nRelato do vigia."],
        ["recontou em outra seção, com um título só aparente em código", (text) => [`# Norte\n\nA torre.\n\n${CODE}\n\nRelato do vigia.\n\n${text}`], `# Norte\n\nA torre.\n\n# Sul\n\n${CODE}\n\nRelato do vigia.`],
        ["recontou em outra seção, com os títulos sublinhados", (text) => [`Norte\n=====\n\nA torre.\n\nRelato do vigia.\n\n${text}`], "Norte\n=====\n\nA torre.\n\nSul\n===\n\nRelato do vigia."],
        ["passou para baixo um parágrafo que estava acima", (text) => [`Teme o duque.\n\nVive em Varn.\n\n${text}\n\nCanta bem.`], "Canta bem.\n\nTeme o duque.\n\nVive em Varn."],
        ["apagou o de cima, onde podia estar o original", (text) => [text]],
        ["copiou para outro título e apagou o original", (text) => [`Vive em Varn.\n\n${text}\n\n## Relato do vigia\n\n${text}`, `Vive em Varn.\n\n## Relato do vigia\n\n${text}`]],
        ["apagou o original e o de cima", (text) => [`Vive em Varn.\n\n${text}\n\n## Relato do vigia\n\n${text}`, `## Relato do vigia\n\n${text}`]],
        ["trocou de título num salvamento só", (text) => [`Vive em Varn.\n\n## Relato do vigia\n\n${text}`]],
        ["trocou tudo por um relato num salvamento só", (text) => [`## Relato do vigia\n\n${text}`]],
        ["levou para o começo", (text) => [`${text}\n\nVive em Varn.`]],
        ["apagou e escreveu de novo", (text) => ["Vive em Varn.", `Vive em Varn.\n\n${text}`]],
    ]

    it.each(COPIED)("o mestre %s: retirar e corrigir perguntam antes, e o texto dele fica", async (_, steps, start = "Vive em Varn.") => {
        await addEntry({ title: "Mirella", body: start })
        const id = await play()
        const target = find(await view(id), "Mirella").proposal!.options.find((option) => option.title === "Mirella")!.id
        await correct(id, "Mirella", { target })
        await apply(id, "Mirella")
        const texts = steps("Aliada salva pelo grupo.")
        for (const text of texts) await saveBody(text)
        const item = find(await view(id), "Mirella")
        expect(item.proposal!.applied).toMatchObject({ intact: false, unknown: true })
        expect((await post(id, { kind: "withdraw", ...refOf(item) }, 409)).code).toBe("TEXT_UNKNOWN")
        await correct(id, "Mirella", { target, text: "Fugiu da cripta." })
        expect((await apply(id, "Mirella", {}, 409)).code).toBe("TEXT_UNKNOWN")
        await post(id, { kind: "withdraw", ...refOf(find(await view(id), "Mirella")), changed: "keep" })
        expect((await entry("Mirella"))!.draft).toMatchObject({ body: texts.at(-1), details: null })
    })

    it("editar em volta do trecho não o torna do mestre", async () => {
        await addEntry({ title: "Mirella", body: "Vive em Varn." })
        const id = await play()
        const target = find(await view(id), "Mirella").proposal!.options.find((option) => option.title === "Mirella")!.id
        await correct(id, "Mirella", { target })
        await apply(id, "Mirella")
        const text = "Aliada salva pelo grupo."
        for (const body of [`Vive em Varn.\n\n${text}\n\nCanta bem.`, `É ruiva.\n\nVive em Varn.\n\n${text}\n\nCanta mal.`, `Vive em Varn.\n\n${text}\n\n## Medos\n\nO duque.`]) await saveBody(body)
        expect(find(await view(id), "Mirella").proposal!.applied).toMatchObject({ intact: true })
        await drop(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe("Vive em Varn.\n\n## Medos\n\nO duque.")
    })

    it.each(REPEATED)("%s repetido longe do trecho: corrigir e retirar mexem só nele", async (_, start, around) => {
        await addEntry({ title: "Mirella", body: start })
        const id = await play()
        const target = find(await view(id), "Mirella").proposal!.options.find((option) => option.title === "Mirella")!.id
        await correct(id, "Mirella", { target })
        await apply(id, "Mirella")
        const text = "Aliada salva pelo grupo."
        await saveBody(`${start}\n\n${text}\n\n---\n\nA torre.`)
        await saveBody(around(`\n\n${text}`))
        await correct(id, "Mirella", { target, text: "Fugiu da cripta." })
        await apply(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe(around("\n\nFugiu da cripta."))
        await drop(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe(around(""))
    })

    it("escrever abaixo do trecho que abre a entrada não o torna do mestre", async () => {
        const id = await play()
        await apply(id, "Mirella")
        const text = "Aliada salva pelo grupo."
        for (const body of [`${text}\n\nCanta bem.`, `${text}\n\n## Medos\n\nO duque.`]) await saveBody(body)
        await drop(id, "Mirella")
        expect((await entry("Mirella"))!.draft.body).toBe("## Medos\n\nO duque.")
    })

    it("no roteiro também: corrigir não troca a cópia do mestre", async () => {
        const id = await play()
        await post(id, { kind: "apply-plan", ...refOf(find(await view(id), "Portão", "plan")), entry: "new" })
        const text = "O portão foi aberto."
        const copy = `## Relato do vigia\n\n${text}`
        for (const body of [`${text}\n\n${copy}`, copy]) await saveBody(body, "Portão")
        const node = async () => find(await view(id), "Portão", "plan")
        await post(id, { kind: "reopen", items: [{ id: (await node()).id, revision: (await node()).review!.revision }] })
        await post(id, { kind: "edit-plan", ...refOf(await node()), content: { title: "Portão", text: "O portão caiu.", outcome: "happened" } })
        const again = { kind: "apply-plan", entry: String((await entry("Portão"))!._id) }
        expect((await post(id, { ...again, ...refOf(await node()) }, 409)).code).toBe("TEXT_UNKNOWN")
        await post(id, { ...again, ...refOf(await node()), changed: "keep" })
        expect((await entry("Portão"))!.draft.body).toBe(copy)
    })

    describe("aprovação antiga, sem registro do que acrescentou", () => {
        const TEXT = "Aliada salva pelo grupo."
        /** Aprova numa entrada que o mestre já tinha e deixa os dados como a DND-103 gravava: sem a contribuição e com a gravação como fonte. */
        const approveOld = async (body: string, meanwhile?: (id: string) => Promise<void>) => {
            await addEntry({ title: "Mirella", body })
            const id = await play()
            await meanwhile?.(id)
            const target = find(await view(id), "Mirella").proposal!.options.find((option) => option.title === "Mirella")!.id
            await correct(id, "Mirella", { target, mode: "append" })
            await apply(id, "Mirella")
            await items().updateMany({}, { $unset: { "applied.made": 1, "applied.created": 1, "applied.revision": 1 } })
            const sources = [{ kind: "recording", recordingId: id, at: null, lineId: null }]
            // Sem mexer nas datas, que dizem em que ordem cada texto entrou.
            await JournalEntries.updateMany({ "draft.sources.0": { $exists: true } }, { $set: { "draft.sources": sources } }, { timestamps: false })
            await JournalVersions.updateMany({ "snapshot.sources.0": { $exists: true } }, { $set: { "snapshot.sources": sources } }, { timestamps: false })
            return { id, target }
        }
        const body = async () => (await entry("Mirella"))!.draft.body
        const save = async (text: string, sources: object[] = [], over: object = {}) => {
            const { _id, revision, draft } = (await entry("Mirella"))!
            await editEntry(String(_id), revision, { title: "Mirella", body: text, sources, details: draft.details ?? null, ...over })
        }
        const asksAndKeeps = async (id: string, text: string) => {
            const item = find(await view(id), "Mirella")
            expect(item.proposal!.applied).toMatchObject({ intact: false, unknown: true })
            expect((await post(id, { kind: "withdraw", ...refOf(item) }, 409)).code).toBe("TEXT_UNKNOWN")
            expect(await body()).toBe(text)
        }

        it.each([
            ["a aprovação ainda mudou a entrada", {}],
            ["a aprovação não mudou nada", { status: "same" }],
        ])("o mestre salva o texto com a mesma fonte logo antes de aprovar, e ele não sai: %s", async (_, { status }: { status?: string }) => {
            const { id } = await approveOld("Vive em Varn.", async (session) => {
                const item = find(await view(session), "Mirella")
                await save(`Vive em Varn.\n\n${TEXT}`, [{ kind: "play", playId: session, at: null, lineId: null }], status ? { status: item.proposal!.status, details: { bond: "Aliada" } } : {})
            })
            const saved = (await entry("Mirella"))!
            const versions = await JournalVersions.find({ entryId: String(saved._id) }).sort({ version: 1 }).lean()
            // Sem mudança, a aprovação não guarda versão: o histórico sozinho parece dizer que foi ela que trouxe o texto.
            expect([saved.revision, versions.length]).toEqual([3, status ? 1 : 2])
            expect(versions[0]!.snapshot.body).toBe("Vive em Varn.")
            await asksAndKeeps(id, `Vive em Varn.\n\n${TEXT}`)
            await save(`Vive em Varn.\n\n${TEXT}\n\nTeme o duque.`)
            await asksAndKeeps(id, `Vive em Varn.\n\n${TEXT}\n\nTeme o duque.`)
        })

        it("reaberto com um texto que o mestre escreveu depois da aprovação, também não é dela", async () => {
            const { id, target } = await approveOld("Vive em Varn.", async (session) => {
                const item = find(await view(session), "Mirella")
                await save(`Vive em Varn.\n\n${TEXT}`, [{ kind: "play", playId: session, at: null, lineId: null }], { status: item.proposal!.status, details: { bond: "Aliada" } })
            })
            const later = `Vive em Varn.\n\n${TEXT}\n\nTeme o duque de Varn.`
            await save(later)
            await save(`${later}\n\nCanta bem.`)
            await correct(id, "Mirella", { target, text: "Teme o duque de Varn." })
            expect(find(await view(id), "Mirella").proposal!.applied).toMatchObject({ intact: false, unknown: true })
            expect((await apply(id, "Mirella", {}, 409)).code).toBe("TEXT_UNKNOWN")
            expect(await body()).toBe(`${later}\n\nCanta bem.`)
        })

        it("reaberto antes da DND-132, o trecho que ela acrescentou continua sendo dela", async () => {
            const { id } = await approveOld("Vive em Varn.")
            await items().updateMany({ applied: { $exists: true } }, { $set: { status: "pending" } })
            expect(find(await view(id), "Mirella").proposal!.applied).toMatchObject({ intact: true })
            await save(`Vive em Varn.\n\n${TEXT}\n\nCanta bem.`)
            expect(find(await view(id), "Mirella").proposal!.applied).toMatchObject({ intact: true })
        })

        it("com a fonte já citada e o texto repetido depois pelo mestre, nenhuma das ocorrências sai", async () => {
            const { id, target } = await approveOld("Vive em Varn.", (session) => save("Vive em Varn.", [{ kind: "play", playId: session, at: null, lineId: null }]))
            const versions = await JournalVersions.find({ entryId: String((await entry("Mirella"))!._id) }).sort({ version: 1 }).lean()
            // A aprovação não trouxe fonte nova: só o histórico do texto mostra que o trecho é dela.
            expect(versions.at(-1)!.snapshot).toMatchObject({ body: "Vive em Varn.", sources: [{ recordingId: id }] })
            expect(find(await view(id), "Mirella").proposal!.applied).toMatchObject({ intact: true })
            const repeated = `Vive em Varn.\n\n${TEXT}\n\nO vigia repetiu: ${TEXT}`
            await save(repeated)
            await asksAndKeeps(id, repeated)
            await correct(id, "Mirella", { target, text: "Fugiu da cripta." })
            expect((await apply(id, "Mirella", {}, 409)).code).toBe("TEXT_UNKNOWN")
            expect(await body()).toBe(repeated)
            await post(id, { kind: "withdraw", ...refOf(find(await view(id), "Mirella")), changed: "keep" })
            expect(await body()).toBe(repeated)
        })

        it.each(COPIED)("o mestre %s: o que restou não sai", async (_, steps, start = "Vive em Varn.") => {
            const { id } = await approveOld(start)
            const texts = steps(TEXT)
            for (const text of texts) await save(text)
            await asksAndKeeps(id, texts.at(-1)!)
        })

        it.each(REPEATED)("%s repetido longe do trecho: retirar tira só o dela", async (_, start, around) => {
            const { id } = await approveOld(start)
            await save(around(`\n\n${TEXT}`))
            await drop(id, "Mirella")
            expect(await body()).toBe(around(""))
        })

        it("faltando versões depois da aprovação, o texto fica", async () => {
            const { id } = await approveOld("Vive em Varn.")
            const copy = `Vive em Varn.\n\n${TEXT}\n\nTeme o duque.`
            await change("Mirella", { "draft.body": copy })
            await asksAndKeeps(id, copy)
        })

        it("se só restou a frase do mestre que cita o texto, ela não é cortada", async () => {
            const { id } = await approveOld("Vive em Varn.")
            const quoted = `Vive em Varn.\n\nO vigia repetiu: ${TEXT}`
            await save(quoted)
            await asksAndKeeps(id, quoted)
        })

        it("o texto que o mestre já tinha escrito não sai ao retirar", async () => {
            const { id } = await approveOld(TEXT)
            expect(await body()).toBe(TEXT)
            const item = find(await view(id), "Mirella")
            expect(item.proposal!.applied).toMatchObject({ intact: false, unknown: true })
            expect((await post(id, { kind: "withdraw", ...refOf(item) }, 409)).code).toBe("TEXT_UNKNOWN")
            expect(await body()).toBe(TEXT)
            await post(id, { kind: "withdraw", ...refOf(item), changed: "keep" })
            expect(await body()).toBe(TEXT)
            expect(find(await view(id), "Mirella").review!.status).toBe("rejected")
        })

        it("nem ao corrigir: o mestre escolhe, e o texto dele fica", async () => {
            const { id, target } = await approveOld(TEXT)
            await correct(id, "Mirella", { target, text: "Fugiu da cripta." })
            expect((await apply(id, "Mirella", {}, 409)).code).toBe("TEXT_UNKNOWN")
            expect(await body()).toBe(TEXT)
            await apply(id, "Mirella", { changed: "append" })
            expect(await body()).toBe(`${TEXT}\n\nFugiu da cripta.`)
        })

        it("o trecho que o histórico mostra que ela acrescentou sai sozinho", async () => {
            const { id } = await approveOld("Vive em Varn.")
            expect(await body()).toBe(`Vive em Varn.\n\n${TEXT}`)
            expect(find(await view(id), "Mirella").proposal!.applied).toMatchObject({ intact: true })
            await drop(id, "Mirella")
            expect(await body()).toBe("Vive em Varn.")
        })
    })

    it("completar a ligação de outra entrada não leva aos jogadores o que o mestre não salvou nela", async () => {
        const id = await play()
        for (const title of ["Resgatar o irmão", "Mirella"]) {
            const item = find(await view(id), title)
            await post(id, { kind: "visibility", items: [{ id: item.id, revision: item.review!.revision }], visibility: party })
        }
        await apply(id, "Resgatar o irmão")
        const { draft } = (await entry("Resgatar o irmão"))!
        await change("Resgatar o irmão", { "draft.body": `${draft.body}\n\nO irmão é o traidor.`, dirty: true })
        await apply(id, "Mirella")
        const quest = (await entry("Resgatar o irmão"))!
        expect(quest.dirty).toBe(true)
        expect(quest.draft.relations).toHaveLength(1)
        const dto = JSON.stringify(await getEntry(await loadViewer(world.id, U.A), String(quest._id)))
        expect(dto).toContain("O grupo aceitou o resgate.")
        expect(dto).toContain(String((await entry("Mirella"))!._id))
        expect(dto).not.toContain("traidor")
    })
})

describe("roteiro", () => {
    it("com falas gravadas, a cena narrada traz a fala do mestre, e a que só foi citada ou inventada fica sem registro", async () => {
        const gm = String((await MemberModel.findOne({ campaignId: world.id, userId: U.gm }))!._id)
        const recording = await addRecording(T, [[gm, "O portão range e se abre."], [world.a, "Quero ir ao altar amanhã."], [gm, "O corredor está vazio."]])
        await addPeople(recording, [{ member: gm, user: U.gm, name: "Ana", owner: true }, { member: world.a, user: U.A, name: "Bia" }])
        const event = (text: string, ref: string) => ({ type: "event", nature: "ocorreu", text, about: [], refs: [ref] })
        answer({
            digest: (prompt) => ({ events: [event("A passagem se abriu", codeOf(prompt, "O portão range")), event("O grupo foi ao altar", codeOf(prompt, "Quero ir ao altar")), event("O altar desabou", "L99")] }),
            plan: (prompt) => ({
                items: [
                    { target: codeOf(prompt, "cena: Portão"), text: "O portão se abriu.", refs: [codeOf(prompt, "A passagem se abriu"), "E99"] },
                    { target: codeOf(prompt, "cena: Altar"), text: "O altar desabou.", refs: ["E99"] },
                ],
            }),
        })
        const { nodes } = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        const id = await play({ summary: "", recordings: [recording] })

        // A fala do jogador e o código inexistente não viram fato para a comparação.
        expect(prompts("plan")).toHaveLength(1)
        expect(prompts("plan")[0]).not.toMatch(/foi ao altar|desabou/)
        const review = await view(id)
        const [portao, altar] = ["Portão", "Altar"].map((title) => find(review, title, "plan"))
        expect(portao!.plan).toMatchObject({ nodeId: SCENE, outcome: "happened", marked: false })
        expect(portao!.evidence).toEqual([{ at: T + 10_000, lineId: `${recording}-0`, link: expect.stringContaining(recording), speaker: "mestre (narração)", text: "O portão range e se abre." }])
        expect(altar).toMatchObject({ plan: { nodeId: P("Altar"), outcome: "unknown" }, evidence: [] })
        expect(JSON.stringify(review)).not.toContain("desabou")
        expect(review.items.filter((item) => item.group === "outside")).toMatchObject([{ nature: "intencao", evidence: [{ lineId: `${recording}-1`, speaker: "jogador Bia (fora do personagem)" }] }])

        expect((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes).toEqual(nodes)
        expect((await plays().findOne({ _id: id }))!.scenes).toEqual({})
        expect(await JournalEntries.countDocuments({})).toBe(0)
        await post(review.recordingId, { kind: "apply-plan", ...refOf(portao!), entry: "new" })
        expect((await node(SCENE)).entryId).toBe(String((await entry("Portão"))!._id))
        expect((await node(P("Altar"))).entryId).toBeNull()
    })

    it("retirar devolve o plano e a marca da cena ao que eram, com a versão de antes guardada", async () => {
        const id = await play()
        const portao = find(await view(id), "Portão", "plan")
        expect(portao.plan).toMatchObject({ nodeId: SCENE, outcome: "happened", suggestions: [] })
        const { lastVersion } = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        await post(id, { kind: "apply-plan", ...refOf(portao), entry: "new" })
        const saved = (await entry("Portão"))!
        expect(saved).toMatchObject({ kind: "event", happened: true, draft: { body: "O portão foi aberto." } })
        expect((await node(SCENE)).entryId).toBe(String(saved._id))
        const doc = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        expect(doc.lastVersion).toBe(lastVersion + 1)
        await post(id, { kind: "withdraw", ...refOf(find(await view(id), "Portão", "plan")) })
        expect((await node(SCENE)).entryId).toBeNull()
        expect((await plays().findOne({ _id: id }))!.scenes[SCENE]!.mark).toBeNull()
        expect(await entry("Portão")).toBeNull()
    })

    it("adiada fica só na partida; sem registro não vira “não aconteceu”", async () => {
        const id = await play()
        const altar = find(await view(id), "Altar", "plan")
        expect(altar.plan!.outcome).not.toBe("happened")
        await post(id, { kind: "edit-plan", ...refOf(altar), content: { title: "Altar", text: "Ficou para depois.", outcome: "postponed" } })
        await post(id, { kind: "apply-plan", ...refOf(find(await view(id), "Altar", "plan")), entry: "none" })
        expect((await plays().findOne({ _id: id }))!.scenes[P("Altar")]!.mark).toBe("postponed")
        expect((await node(P("Altar"))).entryId).toBeNull()
        expect(await JournalEntries.countDocuments({})).toBe(0)
    })

    it("a sessão que continua outra noite não é dada como vivida; ao terminar, aparece sem refazer o resto", async () => {
        const id = await play({ finished: false })
        expect(find(await view(id), "Descida", "plan")).toBeUndefined()
        const { closing } = (await read(playApi(`${id}/closing`))) as ClosingDto
        const calls = generateCount()
        const { summary, notes, without, shared } = closing
        await read(playApi(`${id}/closing`, "POST", { summary, notes, without, shared, finished: true }, { rev: closing.revision }))
        await drain()
        expect(find(await view(id), "Descida", "plan").plan).toMatchObject({ kind: "session", outcome: "happened" })
        expect(generateCount() - calls).toBeLessThanOrEqual(1)
    })
})

describe("situação atual e sessões posteriores", () => {
    it("vale na hora para o grupo, confere o que o mestre viu e volta ao ser retirada", async () => {
        const id = await play()
        const before = await view(id)
        const item = before.items.find((row) => row.group === "state")!
        expect(item.state).toMatchObject({ current: "", late: false })
        const items = [{ id: item.id, revision: item.review!.revision }]
        await post(id, { kind: "apply-state", items, state: before.stateRevision! + 1 }, 409)
        await post(id, { kind: "apply-state", items, state: before.stateRevision })
        const player = await loadViewer(world.id, U.A)
        expect(JSON.stringify(await readState(player))).toContain("Mirella está a salvo.")
        await post(id, { kind: "withdraw", ...refOf((await view(id)).items.find((row) => row.group === "state")!) })
        expect(JSON.stringify(await readState(player))).not.toContain("Mirella está a salvo.")
    })

    it("uma sessão antiga não desfaz a posse que a posterior mudou, nem a situação atual", async () => {
        const last = await play({ startedAt: T + 7 * DAY, endedAt: T + 7 * DAY + 1000, sessionId: null, title: "Depois" })
        await apply(last, "Mirella")
        await apply(last, "Cetro Solar")
        const v = await view(last)
        await post(last, { kind: "apply-state", items: v.items.filter((row) => row.group === "state").map((row) => ({ id: row.id, revision: row.review!.revision })), state: v.stateRevision })
        const mirella = String((await entry("Mirella"))!._id)
        answer({ ...story, wiki: (prompt) => (prompt.split("\n")[0]!.includes("locais, facções") ? { entries: [{ target: codeOf(prompt, "Cetro Solar"), kind: "item", name: "Cetro Solar", text: "Visto na cripta.", holder: "Bram", refs: [codeOf(prompt, FACTS[1]!)] }] } : { entries: [] }) })
        const first = await play({ sessionId: null, title: "Antes" })
        const old = await view(first)
        expect(old.items.find((row) => row.group === "state")!.state!.late).toBe(true)
        expect((await post(first, { kind: "apply-state", items: old.items.filter((row) => row.group === "state").map((row) => ({ id: row.id, revision: row.review!.revision })), state: old.stateRevision }, 409)).code).toBe("LATER_SESSION")
        const cetro = find(old, "Cetro Solar")
        await post(first, { kind: "apply", ...refOf(cetro), entry: cetro.proposal!.current?.revision ?? null })
        const saved = (await entry("Cetro Solar"))!
        expect(saved.draft.details!.holder).toBe(mirella)
        expect(saved.draft.body).toContain("Visto na cripta.")
        expect(await JournalEntries.countDocuments({ "draft.title": "Cetro Solar" })).toBe(1)
    })
})

describe("fora da história e fatos à mão", () => {
    it("“Isto aconteceu” vira proposta sem IA, uma vez só, e fica depois de refazer", async () => {
        const id = await play()
        const item = (await view(id)).items.find((row) => row.group === "outside")!
        await post(id, { kind: "approve", items: [{ id: item.id, revision: item.review!.revision }] }, 409)
        const calls = generateCount()
        await post(id, { kind: "happened", ...refOf(item), title: "Ataque ao duque" })
        expect(generateCount()).toBe(calls)
        const after = await view(id)
        expect(find(after, "Ataque ao duque").proposal).toMatchObject({ kind: "event", text: "Garrick quer atacar o duque" })
        await post(id, { kind: "happened", ...refOf(after.items.find((row) => row.id === item.id)!), title: "De novo" }, 409)
        await read(api(`${id}/reprocess`, "POST", { operation: op(), revision: after.revision }))
        await drain()
        expect(find(await view(id), "Ataque ao duque")).toBeTruthy()
    })

    it("sem IA, o mestre registra o fato e o aprova; repetir o pedido devolve o mesmo", async () => {
        const { ai } = await import("./mocks")
        const { settings } = await import("./ai")
        ai.settings = settings({}, false)
        const id = await play()
        const operation = op()
        const send = () => read(api(`${id}/fact`, "POST", { operation, title: "A queda da ponte", text: "A ponte caiu.", kind: "event" })) as Promise<{ item: string }>
        const { item } = await send()
        expect((await send()).item).toBe(item)
        expect(await items().countDocuments({ manual: true })).toBe(1)
        await apply(id, "A queda da ponte")
        expect(await entry("A queda da ponte")).toMatchObject({ happened: true, draft: { sources: [{ kind: "play", playId: id }] } })
        expect(await analyses().countDocuments({ _id: id })).toBe(1)
    })

    it("o jogador que vê a entrada recebe o texto na hora, sem a origem nem a partida", async () => {
        const id = await play()
        const item = find(await view(id), "Mirella")
        await post(id, { kind: "visibility", items: [{ id: item.id, revision: item.review!.revision }], visibility: { mode: "party", memberIds: [] } })
        await apply(id, "Mirella")
        const dto = JSON.stringify(await getEntry(await loadViewer(world.id, U.A), String((await entry("Mirella"))!._id)))
        expect(dto).toContain("Aliada salva pelo grupo.")
        expect(dto).not.toContain(id)
    })
})
