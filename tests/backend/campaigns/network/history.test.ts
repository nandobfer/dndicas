import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"
import { JournalEntries, type JournalEntryDoc } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { sessions } from "@/features/campaigns/models/recordings"
import type { ClosingDto } from "@/features/campaigns/play/dto"
import { readAnalysis } from "@/features/campaigns/server/analysis/queries"
import { holdAnalysisWorker } from "@/features/campaigns/server/analysis/worker"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { answer, codeOf, drain, resetAnalysis } from "../closing/ai"
import { addEntry, caller, editEntry, journal, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { addNight, between, graph, network, patchLink, revisionOf, DAY, T0 } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/call/authorization", async () => ({ authorizeCall: async () => ({ user: (await import("../world/mocks")).state.user }) }))
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))
vi.mock("@/features/campaigns/server/dto", async (original) => ({ ...(await original<object>()), userLabels: async () => new Map() }))
vi.mock("@/lib/ai/stream", async () => (await import("../closing/mocks")).stream)
vi.mock("@/features/ai/server/session-analysis", async () => (await import("../closing/mocks")).analysisServer)

setupWorld()
let route: (req: NextRequest, ctx: { params: Promise<{ id: string; path?: string[] }> }) => Promise<Response>
const playApi = caller("plays", playsRoute as unknown as Handler)
const api = caller("analysis", ((...args: Parameters<typeof route>) => route(...args)) as unknown as Handler)
beforeEach(async () => {
    route ??= (await import("@/app/api/campaigns/[id]/analysis/[[...path]]/route")).POST as typeof route
    holdAnalysisWorker(true)
    await resetAnalysis()
    await Promise.all([JournalEntries.deleteMany({}), JournalMoments.deleteMany({}), sessions().deleteMany({})])
    const fact = "Mirella jurou caçar o Duque."
    answer({
        digest: (prompt) => ({ events: [{ type: "event", nature: "ocorreu", text: fact, about: ["Mirella"], refs: [codeOf(prompt, fact)] }] }),
        wiki: (prompt) => (prompt.split("\n")[0]!.includes("personagens e NPCs") ? { entries: [{ target: "new", kind: "npc", name: "Mirella", text: fact, relations: [{ name: "Duque", label: "persegue", type: "rivalry" }], refs: [codeOf(prompt, fact)] }] } : { entries: [] }),
    })
})
const proposal = async (play: string) => (await readAnalysis(world.id, U.gm, play)).items.find((item) => item.group === "wiki")!
const review = async (play: string, body: object) => {
    const item = await proposal(play)
    return read(api(`${play}/review`, "POST", { operation: op(), item: item.id, revision: item.review!.revision, ...body }))
}

/** A primeira sessão, que o grupo ouve, aprovada: Mirella nasce dela como rival do Duque. */
async function approved() {
    const duke = (await addEntry({ title: "Duque", body: "", visibility: party })).id
    const { play } = (await read(playApi("manual", "POST", { sessionId: null, title: "Caçada", startedAt: T0 + DAY, endedAt: T0 + DAY + 1000, summary: "Mirella jurou caçar o Duque.", finished: true }), 201)) as ClosingDto
    await drain()
    const item = await proposal(play.id)
    await read(api(`${play.id}/review`, "POST", { operation: op(), kind: "visibility", items: [{ id: item.id, revision: item.review!.revision }], visibility: party }))
    await review(play.id, { kind: "apply", entry: null })
    const { _id } = (await JournalEntries.findOne({ "draft.title": "Mirella" }).lean<JournalEntryDoc>())!
    const mirella = String(_id)
    return { duke, mirella, play: play.id, link: between(await graph(), mirella, duke)[0]!.id }
}
/** O jogador conhece a sessão pela gravação dela. */
const heard = async (day: number) => (await addNight(day, { shared: true })).recordingId!

describe("a rede numa sessão passada", () => {
    it("mostra o que o vínculo dizia naquela época, e hoje o que ele diz agora", async () => {
        const { duke, mirella, play, link } = await approved()
        await patchLink(link, { type: "alliance", label: "protege", context: "Fizeram as pazes." })
        const recording = await heard(1)
        for (const [user, at] of [[U.gm, play], [U.A, recording]] as const) {
            expect(between(await graph(user, `at=${at}`), mirella, duke)).toMatchObject([{ id: link, type: "rivalry", label: "persegue", context: "", ended: false }])
            expect(between(await graph(user), mirella, duke)).toMatchObject([{ id: link, type: "alliance", label: "protege", context: "Fizeram as pazes." }])
        }
        // Excluir é correção: o vínculo sai também do passado.
        await read(network(`links/${link.replace(":", "/")}`, "DELETE", undefined, { rev: await revisionOf(mirella) }))
        expect((await graph(U.gm, `at=${play}`)).links).toEqual([])
    })

    it("soma as mudanças registradas à mão ao que a época guardou", async () => {
        const { duke, mirella, play, link } = await approved()
        const later = await addNight(8, { shared: true })
        await read(network(`links/${link.replace(":", "/")}/change`, "POST", { id: randomUUID(), session: later.playId, type: "alliance", label: "protege" }, { rev: await revisionOf(mirella) }), 201)
        const natures = async (query: string) => between(await graph(U.gm, query), mirella, duke).map(({ type, ended }) => [type, ended])
        expect(await natures(`at=${play}`)).toEqual([["rivalry", false]])
        expect(await natures(`at=${later.playId}`)).toEqual([["alliance", false]])
        expect(await natures("")).toEqual([["rivalry", true], ["alliance", false]])
    })

    it("ocultar as épocas no diário esconde dos jogadores os vínculos do passado", async () => {
        const [before, first, second] = [await heard(0), await heard(1), await heard(8)]
        const { mirella, duke, link } = await approved()
        const known = (await graph()).sessions.at(-1)!.id
        await patchLink(link, { until: known })
        expect(between(await graph(U.A, `at=${first}`), mirella, duke)).toMatchObject([{ ended: false }])
        await read(journal(`entries/${mirella}/moments/hide`, "POST"))
        for (const at of [before, first, second]) expect((await graph(U.A, `at=${at}`)).links).toEqual([])
        expect(await graph(U.gm, `at=${first === known ? second : first}&as=${world.a}`)).toMatchObject({ links: [] })
        // O texto de hoje continua com o que o mestre manteve nele, e o mestre ainda vê o passado.
        expect(between(await graph(U.A), mirella, duke)).toMatchObject([{ ended: true }])
        expect((await graph(U.gm, `at=${(await graph()).sessions[1]!.id}`)).links).toHaveLength(1)
    })

    it("não conta ao jogador a época em que ele não via a entrada", async () => {
        const { mirella, duke } = await approved()
        const recording = await heard(1)
        await JournalMoments.updateOne({ entryId: mirella }, { $set: { readers: [world.b] } })
        expect((await graph(U.A, `at=${recording}`)).links).toEqual([])
        expect(between(await graph(U.B, `at=${recording}`), mirella, duke)).toHaveLength(1)
    })
})

describe("desfazer uma proposta", () => {
    it("tira o vínculo que ela trouxe, mas não o que o mestre corrigiu na rede", async () => {
        const { duke, mirella, play, link } = await approved()
        // Uma etiqueta do mestre: a entrada fica, e só o que veio da proposta sai.
        await editEntry(mirella, await revisionOf(mirella), { title: "Mirella", body: "Mirella jurou caçar o Duque.", tags: ["caçadora"], visibility: party, relations: (await JournalEntries.findById(mirella).lean<JournalEntryDoc>())!.draft.relations })
        await patchLink(link, { type: "debt" })
        await review(play, { kind: "withdraw" })
        expect(between(await graph(), mirella, duke)).toMatchObject([{ id: link, type: "debt", label: "persegue" }])
    })
})
