import { beforeEach, describe, expect, it, vi } from "vitest"
import type { NextRequest } from "next/server"
import type { SessionAnalysis } from "@/features/campaigns/analysis/types"
import type { JournalMomentsDto } from "@/features/campaigns/journal/types"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import type { ClosingDto } from "@/features/campaigns/play/dto"
import { readAnalysis } from "@/features/campaigns/server/analysis/queries"
import { holdAnalysisWorker } from "@/features/campaigns/server/analysis/worker"
import { removeMember } from "@/features/campaigns/server/members"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { caller, editEntry, journal, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"
import { answer, codeOf, drain, resetAnalysis } from "./ai"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/call/authorization", async () => ({ authorizeCall: async () => ({ user: (await import("../world/mocks")).state.user }) }))
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))
vi.mock("@/features/campaigns/server/dto", async (original) => ({ ...(await original<object>()), userLabels: async () => new Map() }))
vi.mock("@/lib/ai/stream", async () => (await import("./mocks")).stream)
vi.mock("@/features/ai/server/session-analysis", async () => (await import("./mocks")).analysisServer)

setupWorld()
const T = 1_700_000_000_000
const DAY = 86_400_000
let route: (req: NextRequest, ctx: { params: Promise<{ id: string; path?: string[] }> }) => Promise<Response>
beforeEach(async () => {
    route ??= (await import("@/app/api/campaigns/[id]/analysis/[[...path]]/route")).POST as typeof route
    holdAnalysisWorker(true)
    await resetAnalysis()
    await JournalEntries.deleteMany({})
    await JournalMoments.deleteMany({})
    // Cada sessão conta um fato sobre a Mirella; o resumo manual é o próprio fato.
    answer({
        digest: (prompt) => ({ events: prompt.split("\n").flatMap((row) => (/^[A-Z]\d+ \| /.test(row) ? [{ type: "event", nature: "ocorreu", text: row.slice(row.indexOf("Mirella")), about: ["Mirella"], refs: [row.split(" | ")[0]] }] : [])) }),
        wiki: (prompt) => {
            const fact = /Mirella (chegou|partiu|voltou)\./.exec(prompt)?.[0]
            if (!fact || !prompt.split("\n")[0]!.includes("personagens e NPCs")) return { entries: [] }
            return { entries: [{ target: prompt.includes("Nome: Mirella") ? codeOf(prompt, "Nome: Mirella") : "new", kind: "npc", name: "Mirella", text: fact, bond: { chegou: "Conhecida", partiu: "Distante", voltou: "Aliada" }[fact.split(" ")[1]!.replace(".", "")], refs: [codeOf(prompt, fact)] }] }
        },
    })
})
const playApi = caller("plays", playsRoute as unknown as Handler)
const api = caller("analysis", ((...args: Parameters<typeof route>) => route(...args)) as unknown as Handler)
const view = (id: string): Promise<SessionAnalysis> => readAnalysis(world.id, U.gm, id)
const post = (id: string, body: object, status = 200) => read(api(`${id}/review`, "POST", { operation: op(), ...body }), status)
const proposal = async (id: string) => (await view(id)).items.find((item) => item.group === "wiki")!

async function play(day: number, summary: string) {
    const dto = (await read(playApi("manual", "POST", { sessionId: null, title: summary, startedAt: T + day * DAY, endedAt: T + day * DAY + 1000, summary, finished: true }), 201)) as ClosingDto
    await drain()
    return dto.play.id
}
async function approve(id: string, visible = false) {
    let item = await proposal(id)
    const live = await JournalEntries.findOne({ "draft.title": "Mirella", deletedAt: null }).lean()
    if (live && item.proposal!.target !== String(live._id)) {
        const p = item.proposal!
        const target = p.options.find((option) => option.title === "Mirella")?.id ?? p.target
        await post(id, { kind: "edit-proposal", item: item.id, revision: item.review!.revision, content: { title: p.title, kind: p.kind, text: p.text, status: p.status, aliases: p.aliases, relations: [], timeline: p.timeline, attachments: [], mode: "append", target } })
        item = await proposal(id)
    }
    if (visible) {
        await post(id, { kind: "visibility", items: [{ id: item.id, revision: item.review!.revision }], visibility: party })
        item = await proposal(id)
    }
    await post(id, { kind: "apply", item: item.id, revision: item.review!.revision, entry: item.proposal!.current?.revision ?? null })
}
const mirella = async () => (await JournalEntries.findOne({ "draft.title": "Mirella", deletedAt: null }).lean())!
const moments = async (as = U.gm, status = 200) => (await read(journal(`entries/${(await mirella())._id}/moments`, "GET", undefined, { as }), status)) as JournalMomentsDto
const bodies = async (as = U.gm) => Object.fromEntries((await moments(as)).moments.map((row) => [Math.round((row.startedAt - T) / DAY), row.entry.body]))

describe("na época × hoje", () => {
    it("aprovar fora de ordem não leva o que veio depois para a sessão antiga, e a posterior recebe o fato antigo", async () => {
        const [first, second, third] = [await play(1, "Mirella chegou."), await play(2, "Mirella partiu."), await play(3, "Mirella voltou.")]
        await approve(first, true)
        await approve(third)
        expect(await bodies()).toEqual({ 1: "Mirella chegou.", 3: "Mirella chegou.\n\nMirella voltou." })
        await approve(second)
        expect(await bodies()).toEqual({ 1: "Mirella chegou.", 2: "Mirella chegou.\n\nMirella partiu.", 3: "Mirella chegou.\n\nMirella voltou.\n\nMirella partiu." })
        const dto = await moments()
        expect(dto.moments.map((row) => row.entry.details?.bond)).toEqual(["Aliada", "Distante", "Conhecida"])
        expect((await mirella()).draft.details!.bond).toBe("Aliada")
        expect(await bodies(U.A)).toEqual(await bodies())
        expect(JSON.stringify(await moments(U.A))).not.toContain('"master"')
        const listed = async () => ((await read(journal("entries?kind=npc", "GET", undefined, { as: U.A }))) as { items: { moments?: true }[] }).items[0]!.moments
        expect(await listed()).toBe(true)
        await read(journal(`entries/${(await mirella())._id}/moments/hide`, "POST"))
        expect(await listed()).toBeUndefined()
    })

    it("corrigir ou retirar um fato antigo vale também nas épocas posteriores", async () => {
        const [first, second] = [await play(1, "Mirella chegou."), await play(2, "Mirella partiu.")]
        await approve(first)
        await approve(second)
        let item = await proposal(first)
        await post(first, { kind: "reopen", items: [{ id: item.id, revision: item.review!.revision }] })
        item = await proposal(first)
        const p = item.proposal!
        await post(first, { kind: "edit-proposal", item: item.id, revision: item.review!.revision, content: { title: p.title, kind: p.kind, text: "Mirella chegou ferida.", status: p.status, aliases: [], relations: [], timeline: p.timeline, attachments: [], mode: "append", target: p.target } })
        await approve(first)
        expect(await bodies()).toEqual({ 1: "Mirella chegou ferida.", 2: "Mirella chegou ferida.\n\nMirella partiu." })
        item = await proposal(second)
        await post(second, { kind: "withdraw", item: item.id, revision: item.review!.revision })
        expect(await bodies()).toEqual({ 1: "Mirella chegou ferida." })
        const { sessions } = await moments()
        expect(sessions.map((row) => row.moment)).toEqual([first, first])
    })

    it("uma sessão sem época usa a última antes dela, nunca uma posterior", async () => {
        const [first, second] = [await play(1, "Mirella chegou."), await play(2, "Mirella partiu.")]
        await approve(second)
        const dto = await moments()
        expect(dto.sessions.map(({ id, moment }) => [id, moment])).toEqual([
            [second, second],
            [first, null],
        ])
    })

    it("o jogador só recebe a época que via, e só enquanto vê a entrada", async () => {
        const [first, second] = [await play(1, "Mirella chegou."), await play(2, "Mirella partiu.")]
        await approve(first)
        const id = String((await mirella())._id)
        await read(journal(`entries/${id}/moments`, "GET", undefined, { as: U.A }), 404)
        await editEntry(id, (await mirella()).revision, { title: "Mirella", body: "Mirella chegou.", visibility: party })
        await approve(second)
        expect(await bodies(U.A)).toEqual({ 2: "Mirella chegou.\n\nMirella partiu." })
        // O jogador não fica sabendo de uma sessão em que não havia nada para ele.
        expect((await moments(U.A)).sessions.map((row) => row.id)).toEqual([second])
        await removeMember(world.id, U.gm, world.a)
        expect((await JournalMoments.findOne({ session: second }).lean())!.readers).toEqual([world.b])
    })

    it("restringir quem vê fecha as épocas, mesmo que a entrada volte a ser aberta", async () => {
        await approve(await play(1, "Mirella chegou."), true)
        const id = String((await mirella())._id)
        const save = async (over: object) => editEntry(id, (await mirella()).revision, { title: "Mirella", body: "Mirella chegou.", visibility: party, ...over })
        expect((await moments()).open).toBe(true)
        await save({ visibility: { mode: "members", memberIds: [world.b] } })
        await save({})
        expect((await moments(U.A)).moments).toEqual([])
        expect(await bodies()).toEqual({ 1: "Mirella chegou." })
        expect((await moments()).open).toBe(false)
    })

    it.each([
        ["um trecho que virou segredo", { body: "Oi.\n\n> [!segredo]\n> Mirella chegou." }],
        ["um apelido que virou secreto", { body: "Oi.", aliases: [{ name: "chegou", secret: true }] }],
    ])("%s esconde as épocas anteriores", async (_, over) => {
        await approve(await play(1, "Mirella chegou."), true)
        const { _id, revision } = await mirella()
        await editEntry(String(_id), revision, { title: "Mirella", visibility: party, ...over })
        expect((await moments(U.A)).moments).toEqual([])
        expect((await moments()).moments).toHaveLength(1)
    })

    const correct = async (id: string, text: string) => {
        let item = await proposal(id)
        await post(id, { kind: "reopen", items: [{ id: item.id, revision: item.review!.revision }] })
        item = await proposal(id)
        const p = item.proposal!
        await post(id, { kind: "edit-proposal", item: item.id, revision: item.review!.revision, content: { title: p.title, kind: p.kind, text, status: p.status, aliases: [], relations: [], timeline: p.timeline, attachments: [], mode: "append", target: p.target } })
        await approve(id)
    }

    it("corrigir a última sessão não reabre a época que o mestre escondeu", async () => {
        const id = await play(1, "Mirella chegou.")
        await approve(id, true)
        await read(journal(`entries/${(await mirella())._id}/moments/hide`, "POST"))
        await correct(id, "Mirella chegou ferida.")
        expect(await bodies()).toEqual({ 1: "Mirella chegou ferida." })
        expect((await moments()).open).toBe(false)
        expect(await bodies(U.A)).toEqual({})
    })

    it("corrigir não mostra a época a quem só passou a ver a entrada depois", async () => {
        const id = await play(1, "Mirella chegou.")
        await approve(id)
        const { _id, revision } = await mirella()
        await editEntry(String(_id), revision, { title: "Mirella", body: "Mirella chegou.", visibility: party })
        await correct(id, "Mirella chegou ferida.")
        expect((await mirella()).draft.body).toBe("Mirella chegou ferida.")
        expect(await bodies(U.A)).toEqual({})
    })

    it("uma edição comum não fecha nada; o botão do mestre fecha, e o jogador não pode usá-lo", async () => {
        await approve(await play(1, "Mirella chegou."), true)
        const { _id, revision } = await mirella()
        await editEntry(String(_id), revision, { title: "Mirella", body: "Outro texto.", visibility: party })
        expect(await bodies(U.A)).toEqual({ 1: "Mirella chegou." })
        const hide = (as: string, status: number) => read(journal(`entries/${_id}/moments/hide`, "POST", {}, { as }), status)
        await hide(U.A, 403)
        expect(await hide(U.gm, 200)).toEqual({ hidden: 1 })
        expect(await bodies(U.A)).toEqual({})
    })
})
