import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { logger } from "@/lib/logger"
import { CAMPAIGN_EVENTS as events } from "../constants"
import { gestureScope, GESTURE_TTL } from "../table/gestures"
import { floorUsers } from "./table-realtime"
import { Tokens } from "../models/tokens"
import { unchanged } from "./floors/access"
import type { Shape } from "../tokens/schema"
const scopes = new Map<string, { scope: ReturnType<typeof gestureScope>; timer: ReturnType<typeof setTimeout> }>()
import { invalidateRooms } from "@/features/hocuspocus/server/lifecycle"
/** `sceneId` limita o aviso ao andar alterado; sem ele, a mudança vale para a mesa toda. */
export async function notifyTokens(campaignId: string, ownerOnly?: string, draft = false, sceneId?: string) {
    if (!draft) invalidateRooms(campaignId, sceneId)
    return publishTokens(campaignId, ownerOnly, sceneId)
}
export async function publishTokens(campaignId: string, ownerOnly?: string, sceneId?: string) {
    try {
        const users = ownerOnly ? [ownerOnly] : await floorUsers(campaignId, sceneId)
        await publishToChannels(users.map(campaignsUserChannel), events.tokens, { campaignId, ...(sceneId ? { sceneId } : {}) })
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
    items: (Pick<Shape, "id" | "revision" | "position"> & Partial<Pick<Shape, "size" | "rotation">>)[]
}
type Pending = { data: Preview; revision: number; accessVersion: number; timer: ReturnType<typeof setTimeout> }
const pending = new Map<string, Pending>()
// A ordem de inserção das reservas é a ordem do servidor. Uma reserva consumida ou
// expirada nunca volta a ser válida, mesmo depois de liberar o estado da campanha.
const reservations = new Map<string, { slot: string; expires: number; timer: ReturnType<typeof setTimeout> }>()
const MAX_GESTURES = 4096
let eventSequence = 0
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
export function clearTokenGestures(campaignId: string, beforeVersion = Infinity) {
    const outdated = (key: string) => key.startsWith(`${campaignId}:`) && Number(key.split(":")[1]) < beforeVersion
    for (const [id, entry] of reservations)
        if (outdated(entry.slot)) {
            clearTimeout(entry.timer)
            reservations.delete(id)
        }
    for (const store of [pending, drags])
        for (const [slot, entry] of store)
            if (outdated(slot)) {
                clearTimeout(entry.timer)
                store.delete(slot)
            }
    for (const [key, entry] of scopes)
        if (outdated(key)) {
            clearTimeout(entry.timer)
            entry.scope.destroy()
            scopes.delete(key)
        }
}
/** Quem saiu do andar perde o arrasto, a reserva e a prévia na hora. */
export function clearMemberDrags(campaignId: string, memberId: string) {
    const own = (slot: string) => slot.startsWith(`${campaignId}:`) && slot.endsWith(`:${memberId}`)
    for (const [id, entry] of reservations)
        if (own(entry.slot)) {
            clearTimeout(entry.timer)
            reservations.delete(id)
        }
    for (const store of [pending, drags])
        for (const [slot, entry] of store)
            if (own(slot)) {
                clearTimeout(entry.timer)
                store.delete(slot)
            }
}
export function reserveDrag(data: Preview) {
    if (reservations.size + drags.size >= MAX_GESTURES) return null
    const ticket = crypto.randomUUID()
    const timer = setTimeout(() => reservations.delete(ticket), GESTURE_TTL).unref()
    reservations.set(ticket, { slot: dragSlot(data), expires: Date.now() + GESTURE_TTL, timer })
    return ticket
}
export function startDrag(data: Preview, ticket: string) {
    const slot = dragSlot(data)
    const reservation = reservations.get(ticket)
    if (!reservation || reservation.slot !== slot || reservation.expires <= Date.now()) return null
    for (const [key, entry] of reservations) {
        if (entry.slot !== slot) continue
        clearTimeout(entry.timer)
        reservations.delete(key)
        if (key === ticket) break
    }
    const id = crypto.randomUUID()
    clearTimeout(pending.get(slot)?.timer)
    pending.delete(slot)
    renew(slot, id, data.sequence - 1)
    return id
}
export function invalidatePreviews(campaignId: string, revision: number, sceneId?: string) {
    for (const [slot, frame] of pending) {
        if (frame.data.campaignId !== campaignId || frame.revision >= revision || (sceneId && frame.data.sceneId !== sceneId)) continue
        clearTimeout(frame.timer)
        pending.delete(slot)
    }
}
export function pendingPreview(campaignId: string, version: number, memberId: string) {
    const frame = pending.get(`${campaignId}:${version}:${memberId}`)
    if (frame && Date.now() - frame.data.at < GESTURE_TTL) return frame
}
export function preview(data: Preview, owner: string, recipients: Set<string>, revision: number, accessVersion: number, dragId: string) {
    const { campaignId, sceneId, version } = data,
        now = Date.now(),
        key = `${campaignId}:${version}:${sceneId}`
    const slot = dragSlot(data),
        drag = drags.get(slot)
    if (!drag || drag.expires <= now) return "expired"
    if (drag.id !== dragId || data.sequence <= drag.sequence) return "superseded"
    const localSequence = data.sequence
    eventSequence = Math.max(eventSequence + 1, now * 1000)
    data = { ...data, sequence: eventSequence }
    const previous = scopes.get(key)
    const scope = previous?.scope ?? gestureScope(sceneId, version)
    clearTimeout(previous?.timer)
    const expiry = setTimeout(() => {
        scope.destroy()
        scopes.delete(key)
    }, GESTURE_TTL).unref()
    scopes.set(key, { scope, timer: expiry })
    const cancel = !data.items.length
    if (cancel) {
        if (!scope.cancel(data.memberId, data.kind, data.sequence, now)) return "limited"
        clearTimeout(drag.timer)
        drags.delete(slot)
    } else if (!scope.accept(data, now)) return "limited"
    else renew(slot, dragId, localSequence)
    clearTimeout(pending.get(slot)?.timer)
    if (cancel) pending.delete(slot)
    else {
        const timer = setTimeout(() => {
            if (pending.get(slot)?.data === data) pending.delete(slot)
        }, GESTURE_TTL).unref()
        pending.set(slot, { data, revision, accessVersion, timer })
    }
    return { delivery: publishPreview(data, owner, recipients, revision, accessVersion) }
}

async function publishPreview(data: Preview, owner: string, recipients: Set<string>, revision: number, accessVersion: number) {
    const { campaignId, sceneId, version } = data
    const cancel = !data.items.length
    const users = await floorUsers(campaignId, sceneId)
    if (!(await unchanged({ _id: campaignId, accessVersion, status: "active", "table.version": version }, sceneId, revision))) return
    const signal = { campaignId, sceneId, version, memberId: data.memberId, kind: data.kind, sequence: data.sequence, at: data.at }
    for (const admin of [false, true]) {
        const channels = users.filter((u) => (admin ? u === owner : u !== owner && recipients.has(u))).map(campaignsUserChannel)
        if (channels.length) await publishToChannels(channels, cancel ? events.cancelled : events.preview, signal)
    }
}
