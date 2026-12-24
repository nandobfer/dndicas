import { randomUUID } from "node:crypto"
import { plays } from "@/features/campaigns/models/plays"
import { sessions, type Recording } from "@/features/campaigns/models/recordings"
import type { NetworkDto, NetworkSavedDto } from "@/features/campaigns/network/types"
import { networkRoute } from "@/features/campaigns/server/network/route"
import { deployment } from "@/lib/integrations/deployment"
import { addEntry, caller, party, read, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

export const network = caller("network", networkRoute as unknown as Handler)
export const DAY = 86_400_000
export const T0 = 1_700_000_000_000
export const master = { mode: "master", memberIds: [] as string[] }

export const graph = (as = U.gm, query = "") => read(network(query ? `?${query}` : "", "GET", undefined, { as })) as Promise<NetworkDto>
export const revisionOf = async (id: string) => (await graph()).nodes.find((node) => node.id === id)!.master!.revision
export const between = (dto: NetworkDto, a: string, b: string) => dto.links.filter((link) => (link.from === a && link.to === b) || (link.from === b && link.to === a))

/** Uma sessão jogada no dia `day`. `shared`: a gravação que o grupo ouve; `false`: só do mestre; ausente: sem gravação. */
export async function addNight(day: number, { shared, title = `Noite ${day}` }: { shared?: boolean; title?: string } = {}) {
    const playId = randomUUID()
    const startedAt = T0 + day * DAY
    const recordingId = shared === undefined ? null : randomUUID()
    if (recordingId)
        await sessions().insertOne({ _id: recordingId, instance: deployment("livekit").instance, campaignId: world.id, createdBy: U.gm, open: false, intervals: [], storage: "s", days: 30, warning: false, waiting: false, next: 0, startedAt, endedAt: startedAt + 1000, status: "completed", revision: 1, visibility: shared ? "campaign" : "owner", audioStatus: "available", expiresAt: startedAt, count: 1, duration: 1000 } as Recording)
    await plays().insertOne({ _id: playId, campaignId: world.id, sessionId: null, title, chapter: "", status: "closed", versions: [], current: null, scenes: {}, clues: {}, recordings: recordingId ? [recordingId] : [], operations: [], revision: 1, startedAt, endedAt: startedAt + 1000, createdBy: U.gm } as never)
    return { playId, recordingId, startedAt }
}

export const addLink = async (from: string, to: string, body: Record<string, unknown> = {}, status = 201) => read(network("links", "POST", { id: randomUUID(), from, to, ...body }, { rev: await revisionOf(from) }), status) as Promise<NetworkSavedDto>
export const patchLink = async (id: string, body: Record<string, unknown>, status = 200) => {
    const [from, key] = id.split(":")
    return read(network(`links/${from}/${key}`, "PATCH", body, { rev: await revisionOf(from!) }), status)
}

/** O antagonista, a facção que ele serve, o informante e o rival. */
export async function buildIntrigue(over: Record<string, unknown> = {}) {
    const add = async (kind: string, title: string, extra: Record<string, unknown> = {}) => (await addEntry({ kind, title, body: "", visibility: party, ...extra, ...over })).id
    const [strahd, cult, spy, duke] = [await add("npc", "Strahd"), await add("faction", "Culto da Lua"), await add("npc", "Mira"), await add("npc", "Duque Varn")]
    return { strahd, cult, spy, duke }
}
