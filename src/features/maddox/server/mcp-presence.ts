import { loggerFor } from "@/lib/logger"
import { MADDOX_MCP_PRESENCE_TTL_MS } from "../constants"

/**
 * Presença de quem joga pelo terminal (DND-28) — SOMENTE servidor, em `globalThis` (processo único). Cada chamada do MCP
 * das campanhas sobre uma campanha marca o usuário como presente por `MADDOX_MCP_PRESENCE_TTL_MS`. Soma-se ao canal de
 * presença do Pusher (`onlineUserIds`): sem ela, quem joga só pelo terminal seria tratado como ausente no combate e no
 * descanso. Perder o mapa num reinício só deixa o jogador ausente até a próxima chamada.
 */

const log = loggerFor({ module: "maddox", feature: "mcp-presence" })

interface PresenceState {
    /** campanha → usuário → expira em (ms). */
    entries: Map<string, Map<string, number>>
    timers: Map<string, ReturnType<typeof setTimeout>>
}

const globalRef = globalThis as typeof globalThis & { __maddoxMcpPresence?: PresenceState }
const state: PresenceState = (globalRef.__maddoxMcpPresence ??= { entries: new Map(), timers: new Map() })

const keyOf = (campaignId: string, userId: string) => `${campaignId}:${userId}`

/**
 * Marca o usuário presente na campanha pelo terminal. Quando a presença vence, a mesa é reavaliada e avisada. Devolve
 * `true` quando ele não estava presente (entrou agora).
 */
export function markMcpPresence(campaignId: string, userId: string, now = Date.now()): boolean {
    const entered = !isMcpPresent(campaignId, userId, now)
    let users = state.entries.get(campaignId)
    if (!users) {
        users = new Map()
        state.entries.set(campaignId, users)
    }
    users.set(userId, now + MADDOX_MCP_PRESENCE_TTL_MS)
    const key = keyOf(campaignId, userId)
    const previous = state.timers.get(key)
    if (previous) clearTimeout(previous)
    const timer = setTimeout(() => {
        state.timers.delete(key)
        if (!isMcpPresent(campaignId, userId)) void onPresenceExpired(campaignId)
    }, MADDOX_MCP_PRESENCE_TTL_MS + 1_000)
    timer.unref?.()
    state.timers.set(key, timer)
    return entered
}

export function isMcpPresent(campaignId: string, userId: string, now = Date.now()): boolean {
    const expiresAt = state.entries.get(campaignId)?.get(userId)
    return typeof expiresAt === "number" && expiresAt > now
}

/** Usuários presentes pelo terminal nesta campanha agora. */
export function mcpPresentUserIds(campaignId: string, now = Date.now()): Set<string> {
    const users = state.entries.get(campaignId)
    const present = new Set<string>()
    if (!users) return present
    for (const [userId, expiresAt] of users) {
        if (expiresAt > now) present.add(userId)
        else users.delete(userId)
    }
    if (!users.size) state.entries.delete(campaignId)
    return present
}

/** Limpa tudo (testes). */
export function resetMcpPresence(): void {
    for (const timer of state.timers.values()) clearTimeout(timer)
    state.timers.clear()
    state.entries.clear()
}

async function onPresenceExpired(campaignId: string): Promise<void> {
    try {
        const { Types } = await import("mongoose")
        if (!Types.ObjectId.isValid(campaignId)) return
        const id = new Types.ObjectId(campaignId)
        const [{ evaluateTurn, publishGameChanged }, { evaluateCombatAbsence }] = await Promise.all([import("./game"), import("./tactical-actions")])
        await evaluateCombatAbsence(id)
        await evaluateTurn(id)
        // A mesa web tira o ícone do terminal e recalcula o contador.
        await publishGameChanged(id)
    } catch (error) {
        log.warn({ campaignId, err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao reavaliar a mesa depois que a presença do terminal venceu")
    }
}
