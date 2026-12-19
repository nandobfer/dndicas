import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { logger } from "@/lib/logger"
import { CAMPAIGN_EVENTS as events } from "../constants"
import { gestureScope, GESTURE_TTL } from "../table/gestures"
import { authorizedUsers } from "./table-realtime"
import { Tokens } from "../models/tokens"
import { CampaignModel } from "../models"
import type { Shape } from "../tokens/schema"
const scopes = new Map<string, { scope: ReturnType<typeof gestureScope>; at: number }>()
export async function notifyTokens(campaignId: string, ownerOnly?: string) {
    try {
        const users = ownerOnly ? [ownerOnly] : await authorizedUsers(campaignId)
        await publishToChannels(users.map(campaignsUserChannel), events.tokens, { campaignId })
        return true
    } catch {
        logger.warn({ campaignId }, "Falha ao sincronizar tokens")
        return false
    }
}
export async function notifyLink(campaignId: string, kind: string, id: string) {
    const key = kind === "characters" ? "characterId" : "npcId"
    if (await Tokens.exists({ campaignId, ["live." + key]: id })) await notifyTokens(campaignId)
}
export type Preview = {
    campaignId: string
    sceneId: string
    version: number
    memberId: string
    sequence: number
    at: number
    kind: string
    items: Pick<Shape, "id" | "revision" | "position">[]
}
type Pending = { data: Preview; revision: number; accessVersion: number; timer: ReturnType<typeof setTimeout> }
const pending = new Map<string, Pending>()
// A ordem sobrevive ao TTL e ao cancelamento, até a troca de publicação.
const openings = new Map<string, { version: number; sequences: Map<string, number> }>()
// Só a abertura cria uma sessão. Um quadro atrasado nunca reabre um arrasto encerrado.
const drags = new Map<string, { id: string; sequence: number; expires: number; timer: ReturnType<typeof setTimeout> }>()
function dragSlot(data: Preview) {
    return `${data.campaignId}:${data.version}:${data.memberId}`
}
function renew(slot: string, id: string, sequence: number) {
    clearTimeout(drags.get(slot)?.timer)
    const timer = setTimeout(() => drags.delete(slot), GESTURE_TTL).unref()
    drags.set(slot, { id, sequence, expires: Date.now() + GESTURE_TTL, timer })
}
export function advanceTokenPublication(campaignId: string, version: number) {
    const prior = openings.get(campaignId)
    if (!prior || prior.version >= version) return
    const key = `${campaignId}:${prior.version}`
    for (const memberId of prior.sequences.keys()) {
        const slot = `${key}:${memberId}`
        clearTimeout(pending.get(slot)?.timer)
        pending.delete(slot)
        clearTimeout(drags.get(slot)?.timer)
        drags.delete(slot)
    }
    scopes.get(key)?.scope.destroy()
    scopes.delete(key)
    prior.sequences.clear()
    prior.version = version
}
export function startDrag(data: Preview) {
    const { campaignId, version, memberId, sequence } = data
    advanceTokenPublication(campaignId, version)
    const publication = openings.get(campaignId) ?? { version, sequences: new Map<string, number>() }
    if (publication.version !== version || (publication.sequences.get(memberId) ?? 0) >= sequence) return null
    const slot = dragSlot(data)
    const active = drags.get(slot)
    if (active && active.expires > Date.now() && active.sequence >= data.sequence) return null
    const id = crypto.randomUUID()
    publication.sequences.set(memberId, sequence)
    openings.set(campaignId, publication)
    clearTimeout(pending.get(slot)?.timer)
    pending.delete(slot)
    renew(slot, id, data.sequence)
    return id
}
export function invalidatePreviews(campaignId: string, revision: number) {
    for (const [slot, frame] of pending) {
        if (frame.data.campaignId !== campaignId || frame.revision >= revision) continue
        clearTimeout(frame.timer)
        pending.delete(slot)
    }
}
export function pendingPreview(campaignId: string, version: number, memberId: string) {
    const frame = pending.get(`${campaignId}:${version}:${memberId}`)
    if (frame && Date.now() - frame.data.at < GESTURE_TTL) return frame
}
export async function preview(
    data: Preview,
    owner: string,
    privateIds: Set<string>,
    revision: number,
    accessVersion: number,
    dragId: string,
) {
    const { campaignId, sceneId, version } = data,
        now = Date.now(),
        key = campaignId + ":" + version
    const slot = dragSlot(data),
        drag = drags.get(slot)
    if (!drag || drag.expires <= now) return "expired"
    if (drag.id !== dragId || data.sequence < drag.sequence) return "superseded"
    for (const [k, v] of scopes)
        if (now - v.at >= GESTURE_TTL) {
            v.scope.destroy()
            scopes.delete(k)
        }
    const scope = scopes.get(key)?.scope ?? gestureScope(sceneId, version)
    scopes.set(key, { scope, at: now })
    const cancel = !data.items.length
    if (cancel) {
        if (!scope.cancel(data.memberId, data.kind, data.sequence, now)) return
        clearTimeout(drag.timer)
        drags.delete(slot)
    } else if (!scope.accept(data, now)) return
    else renew(slot, dragId, data.sequence)
    clearTimeout(pending.get(slot)?.timer)
    if (cancel) pending.delete(slot)
    else {
        const timer = setTimeout(() => {
            if (pending.get(slot)?.data === data) pending.delete(slot)
        }, GESTURE_TTL).unref()
        pending.set(slot, { data, revision, accessVersion, timer })
    }
    const users = await authorizedUsers(campaignId)
    if (!(await CampaignModel.exists({ _id: campaignId, revision, accessVersion, status: "active", "table.version": version }))) return
    const signal = { campaignId, sceneId, version, memberId: data.memberId, kind: data.kind, sequence: data.sequence, at: data.at }
    for (const admin of [false, true]) {
        const channels = users.filter((u) => (u === owner) === admin).map(campaignsUserChannel)
        const items = data.items.filter((i) => admin || !privateIds.has(i.id))
        if (channels.length && (items.length || (cancel && (admin || !privateIds.size))))
            await publishToChannels(channels, cancel ? events.cancelled : events.preview, signal)
    }
}
