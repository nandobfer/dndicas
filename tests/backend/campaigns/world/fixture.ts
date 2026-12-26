import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, expect, vi } from "vitest"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { holdAssemblyWorker } from "@/features/campaigns/server/atlas/assembly/wake"
import { holdDistributionWorker } from "@/features/campaigns/server/cast/distribution/wake"
import { journalRoute } from "@/features/campaigns/server/journal/route"
import { worldRoute } from "@/features/campaigns/server/world/route"
import type { WorldRecordDto } from "@/features/campaigns/world/types"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { GET as npcRoute } from "@/app/api/campaigns/[id]/npcs/[[...path]]/route"
import { GET as characterRoute } from "@/app/api/campaigns/[id]/characters/[[...path]]/route"
import { seedPlayers } from "../accounts"
import { state, U } from "./mocks"

/** Campanha com mestre e dois jogadores, chamada pelas rotas reais. */
export const world = { id: "", other: "", a: "", b: "" }
export const op = () => randomUUID()

export function setupWorld() {
    let repl: MongoMemoryReplSet
    beforeAll(async () => {
        repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
        await mongoose.connect(repl.getUri())
        await ensureCampaignIndexes()
    }, 180000)
    afterAll(async () => {
        await mongoose.disconnect()
        await repl?.stop()
    })
    beforeEach(async () => {
        vi.clearAllMocks()
        // Toda aprovação pede a montagem do atlas (DND-155): só roda quando o teste manda.
        holdAssemblyWorker(true)
        // O mesmo vale para a distribuição do elenco (DND-157).
        holdDistributionWorker(true)
        Object.assign(state, { user: U.gm, realUserId: undefined, permissions: ["campaigns.play"] })
        await seedPlayers([U.gm, U.A, U.B])
        world.id = String((await CampaignModel.create({ name: "Ravenloft", ownerId: U.gm }))._id)
        world.other = String((await CampaignModel.create({ name: "Outra", ownerId: U.gm }))._id)
        const members = await MemberModel.create([U.gm, U.A, U.B].map((userId) => ({ userId, campaignId: world.id, role: userId === U.gm ? ("owner" as const) : ("player" as const), primaryColor: "#eeeeee" })))
        await MemberModel.create({ userId: U.gm, campaignId: world.other, role: "owner", primaryColor: "#eeeeee" })
        world.a = String(members[1]!._id)
        world.b = String(members[2]!._id)
    })
}

interface Options {
    as?: string
    /** Nula: sem `If-Match`. */
    rev?: number | null
    operation?: string
    campaign?: string
    /** Há quanto tempo, em ms, o comando foi dado (`X-Operation-Age`). */
    age?: number
}
export type Handler = (req: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>
export const caller =
    (section: string, handler: Handler) =>
    async (path: string, method = "GET", body?: unknown, options: Options = {}) => {
        state.user = options.as ?? U.gm
        const id = options.campaign ?? world.id
        const req = new NextRequest(`http://localhost/api/campaigns/${id}/${section}/${path}`, {
            method,
            body: body === undefined ? undefined : JSON.stringify(body),
            headers: { "Content-Type": "application/json", ...(options.rev === null ? {} : { "If-Match": String(options.rev ?? 1) }), "X-Operation": options.operation ?? op(), ...(options.age === undefined ? {} : { "X-Operation-Age": String(options.age) }) },
        })
        return handler(req, { params: Promise.resolve({ id, path: path.split("?")[0]!.split("/").filter(Boolean) }) as Promise<{ id: string }> })
    }
export const journal = caller("journal", journalRoute as unknown as Handler)
export const prep = caller("world", worldRoute as unknown as Handler)
export const npcs = caller("npcs", npcRoute as unknown as Handler)
export const characters = caller("characters", characterRoute as unknown as Handler)

export async function read(response: Promise<Response>, status = 200) {
    const res = await response
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBe(status)
    return status < 400 ? json.data : json
}

const block = { name: "Goblin", description: "Um pequeno goblin", source: "Manual", size: "S", alignment: "CE", type: "humanoid", armorClass: "13", attributes: { constitution: 14 }, hitPointsFormula: "2d6", challengeRating: "1/4" }
export const addNpc = (name: string, over: Record<string, unknown> = {}, status = 200) =>
    read(npcs("", "POST", { operation: op(), sourceKind: "custom", statBlock: { ...block, name }, method: "average", ...over }), status) as Promise<{ id: string; revision: number }>
export const addCharacter = (name: string) => read(characters("", "POST", { operation: op(), sheet: { name } })) as Promise<{ _id: string; revision: number }>

export const entryInput = (over: Record<string, unknown> = {}) => ({ kind: "npc", title: "Duque Varn", body: "Senhor da ponte.", ...over })
export const addEntry = (over: Record<string, unknown> = {}, options: Options = {}) => read(journal("entries", "POST", entryInput(over), options), 201) as Promise<{ id: string; revision: number }>
export const editEntry = (id: string, revision: number, over: Record<string, unknown> = {}, status = 200) => read(journal(`entries/${id}`, "PATCH", entryInput(over), { rev: revision }), status)
export const party = { mode: "party", memberIds: [] }
/** Marca "Já aconteceu na história". */
export const happen = (id: string, revision: number, happened = true) => read(journal(`entries/${id}/happened`, "POST", { happened }, { rev: revision })) as Promise<{ revision: number }>
export const record = (id: string) => read(prep(`records/${id}`)) as Promise<WorldRecordDto & { incoming: { entryId: string; title: string; label: string }[] }>
export const recordTitles = async (query = "") => ((await read(prep(`records${query}`))) as { items: WorldRecordDto[] }).items.map((item) => item.entry.title)
export const link = (kind: "npc" | "character", id: string, entry: { id: string; revision: number } | null = null, options: Options = {}) => prep("links", "POST", { subject: { kind, id }, entry }, options)
