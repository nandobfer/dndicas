import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { logger } from "@/lib/logger"
import { CAMPAIGN_EVENTS } from "../constants"
import { gestureScope, GESTURE_TTL } from "../table/gestures"
import type { Point } from "../maps/geometry"
import type { GestureVisual, Signal, Visual } from "../tools/schema"
import { floorUsers } from "./table-realtime"

type Context = {
    campaignId: string
    version: number
    sceneId: string
    accessVersion: number
    memberId: string
}
// Apenas para revalidação no servidor. Nunca integrar ao Signal ou ao DTO.
type Sender = { realUserId: string; viewAsHeader: string }
type Entry = { signal: Signal; visual: Visual; at: number; expires: number; sender?: Sender }
type Order = { tab: string; generation: number }
type Reservation = { session: string; rejected?: never } | { rejected: "limited" | "superseded"; session?: never }
type Session = {
    order?: Order
    cancelled?: boolean
    id: string
    requestId?: string
    ctx: Context
    sequence: number
    lastAt: number
    expires: number
    entry?: Entry
    timer?: ReturnType<typeof setTimeout>
}
type Focus = {
    sender?: Sender
    commandId: string
    ctx: Context
    signal: Signal
    point: Point
    at: number
    expires: number
    timer?: ReturnType<typeof setTimeout>
}
const sessions = new Map<string, Session>()
const focuses = new Map<string, Focus>()
const limits = new Map<
    string,
    {
        scope: ReturnType<typeof gestureScope>
        timer: ReturnType<typeof setTimeout>
    }
>()
const MAX_SESSIONS = 4096
let sequence = 0

export async function notify(campaignId: string, signal?: Signal, sceneId?: string) {
    // Gestos (inclusive foco e cancelamento) são dirigidos por conexão na sala.
    if (signal) return true
    try {
        const users = await floorUsers(campaignId, sceneId)
        await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS.drawings, { campaignId, ...(sceneId ? { sceneId } : {}) })
        return true
    } catch {
        logger.warn({ campaignId }, "Falha ao sincronizar ferramentas da mesa")
        return false
    }
}

const slot = (c: Context) => `${c.campaignId}:${c.version}:${c.sceneId}:${c.accessVersion}:${c.memberId}`
function nextSequence(now = Date.now()) {
    sequence = Math.max(sequence + 1, now * 1000)
    return sequence
}
function removeSession(key: string, s: Session) {
    clearTimeout(s.timer)
    if (sessions.get(key) === s) sessions.delete(key)
}
function removeFocus(f: Focus) {
    clearTimeout(f.timer)
    if (focuses.get(f.commandId) === f) focuses.delete(f.commandId)
}
function expireSession(key: string, s: Session) {
    if (sessions.get(key) !== s) return
    clearTimeout(s.timer)
    // Retém só a identidade da última reserva por mais 30 s para comparar tentativas atrasadas.
    s.timer = setTimeout(() => removeSession(key, s), 30_000).unref()
    if (s.entry)
        void notify(s.ctx.campaignId, {
            ...s.ctx,
            sequence: nextSequence(),
            cancel: true,
        })
    s.entry = undefined
}
function expired(f: Focus, now = Date.now()) {
    return f.expires <= now
}

/** Reserva uma sessão temporária por participante. Uma nova sessão substitui a anterior. */
export function reserve(c: Context, previous?: string, requestId?: string, retry = false, order?: Order): Reservation {
    const key = slot(c),
        old = sessions.get(key)
    // Se só a resposta se perdeu, devolva a mesma reserva sem apagar o quadro ou zerar a sequência.
    const superseded = { rejected: "superseded" as const }
    if (requestId && old?.requestId === requestId) return old.cancelled ? superseded : { session: old.id }
    if (previous) {
        if (!old || old.cancelled || (old.id !== previous && old.requestId !== previous)) return superseded
    } else if (old) {
        // Uma repetição inicial só pode ultrapassar um gesto anterior da própria aba.
        if (order && old.order?.tab === order.tab) {
            if (order.generation <= old.order.generation) return superseded
        } else if (retry) return superseded
    }
    if (old) {
        if (old.entry) expireSession(key, old)
        removeSession(key, old)
    }
    if (sessions.size >= MAX_SESSIONS) return { rejected: "limited" as const }
    const now = Date.now(),
        id = crypto.randomUUID()
    const s: Session = {
        id,
        requestId,
        order,
        ctx: c,
        sequence: 0,
        lastAt: 0,
        expires: now + GESTURE_TTL,
    }
    s.timer = setTimeout(() => expireSession(key, s), GESTURE_TTL).unref()
    sessions.set(key, s)
    return { session: id }
}

export function update(c: Context, session: string, seq: number, visual: GestureVisual | undefined, now = Date.now(), sender?: Sender) {
    const key = slot(c),
        s = sessions.get(key)
    if (s && (s.cancelled || s.id !== session || !Number.isSafeInteger(seq) || seq <= s.sequence)) return { rejected: "superseded" as const }
    if (!s || s.expires <= now) return { rejected: "expired" as const }
    if (!visual) {
        s.sequence = seq
        s.lastAt = now
        const signal: Signal = { ...c, sequence: nextSequence(now), cancel: true }
        // O próprio chamador publica o cancelamento. Retenha a ordem sem quadro recuperável.
        s.cancelled = true
        s.entry = undefined
        expireSession(key, s)
        return { signal }
    }
    const limit = limits.get(key)
    if (!limit && limits.size >= MAX_SESSIONS) return { rejected: "limited" as const }
    const scope = limit?.scope ?? gestureScope(c.sceneId, c.version)
    const order = nextSequence(now)
    if (!scope.accept({ ...c, kind: "tools", sequence: order, at: now }, now)) return { rejected: "limited" as const }
    clearTimeout(limit?.timer)
    limits.set(key, {
        scope,
        timer: setTimeout(() => limits.delete(key), GESTURE_TTL).unref(),
    })
    s.sequence = seq
    s.lastAt = now
    s.expires = now + GESTURE_TTL
    clearTimeout(s.timer)
    s.timer = setTimeout(() => expireSession(key, s), GESTURE_TTL).unref()
    const signal: Signal = { ...c, sequence: order, cancel: false }
    s.entry = { signal, visual, at: now, expires: s.expires, sender }
    return { signal }
}

/** Recupera o gesto vigente; a autorização e a publicação atuais são conferidas pelo chamador. */
export function current(c: Context, now = Date.now()) {
    const key = slot(c),
        s = sessions.get(key)
    if (!s) return
    if (s.expires <= now || (s.entry && s.entry.expires <= now)) {
        if (s.entry) expireSession(key, s)
        return
    }
    const e = s.entry
    return e && { ...e.signal, visual: e.visual, at: e.at, deliveredAt: Date.now() }
}

export function frameSender(frame: Signal) {
    const entry = frame.focus ? focuses.get(frame.focus) : sessions.get(slot(frame))?.entry
    return entry?.signal.sequence === frame.sequence ? entry.sender : undefined
}

export function publishFocus(c: Context, point: Point, now = Date.now(), sender?: Sender) {
    // Só existe uma chamada de atenção vigente por andar: a mais recente substitui a anterior.
    for (const f of focuses.values()) if (f.ctx.campaignId === c.campaignId && f.ctx.sceneId === c.sceneId) removeFocus(f)
    const commandId = crypto.randomUUID()
    const at = now
    const signal: Signal = {
        ...c,
        sequence: nextSequence(now),
        cancel: false,
        focus: commandId,
    }
    const f: Focus = {
        sender,
        commandId,
        ctx: c,
        signal,
        point,
        at,
        expires: now + GESTURE_TTL,
    }
    f.timer = setTimeout(() => removeFocus(f), GESTURE_TTL).unref()
    focuses.set(commandId, f)
    return { commandId, signal }
}

export function focusCommand(commandId: string, c: Omit<Context, "memberId">, now = Date.now()) {
    const f = focuses.get(commandId)
    if (!f || expired(f, now)) {
        if (f) removeFocus(f)
        return
    }
    if (
        f.ctx.campaignId !== c.campaignId ||
        f.ctx.version !== c.version ||
        f.ctx.sceneId !== c.sceneId ||
        f.ctx.accessVersion !== c.accessVersion
    )
        return
    return {
        ...f.signal,
        point: f.point,
        at: f.at,
        deliveredAt: Date.now(),
    }
}

/** Encerra sessões e chamadas antigas; sem versão, encerra tudo da campanha. */
export function clearTools(campaignId: string, beforeVersion = Infinity) {
    for (const [key, s] of [...sessions]) if (s.ctx.campaignId === campaignId && s.ctx.version < beforeVersion) removeSession(key, s)
    for (const f of [...focuses.values()]) if (f.ctx.campaignId === campaignId && f.ctx.version < beforeVersion) removeFocus(f)
}
/** Encerra o gesto de quem saiu do andar. */
export function clearMemberTools(campaignId: string, memberId: string) {
    for (const [key, s] of [...sessions]) if (s.ctx.campaignId === campaignId && s.ctx.memberId === memberId) removeSession(key, s)
}
