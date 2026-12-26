"use client"

import { useCallback, useSyncExternalStore } from "react"
import { z } from "zod"
import { timeRequestSchema } from "./schema"

/**
 * Pedidos de tempo em andamento (DND-176). Ficam na aba até o rascunho existir: se o agente falhar, cair ou estiver desligado, o mestre
 * pede de novo sem escrever nada outra vez. O mesmo `requestId` segue em toda tentativa.
 */

const pendingSchema = z.object({
    request: timeRequestSchema,
    /** Onde o pedido foi feito; `null` = na sessão, sem cena. */
    sceneId: z.string().nullable(),
    focus: z.array(z.object({ kind: z.enum(["session", "scene", "entry", "token"]), id: z.string(), label: z.string() })),
    /** Conversa que recebeu o pedido; `null` = ainda não foi enviado. */
    chat: z.string().nullable(),
    /** As opções existem, mas a lista da cena não traz todas: a leitura em que apareceram, de onde a cena as completa. */
    found: z.string().optional(),
})
export type PendingTimeRequest = z.infer<typeof pendingSchema>

const CHANGED = "campaign-time-requests"
const keyOf = (campaignId: string) => `campaign-time-requests:${campaignId}`
const EMPTY: readonly PendingTimeRequest[] = []

// Guarda também em memória: com o armazenamento bloqueado, o pedido ainda vale enquanto a página estiver aberta.
const memory = new Map<string, { raw: string | null; rows: readonly PendingTimeRequest[] }>()

export function readTimeRequests(campaignId: string): readonly PendingTimeRequest[] {
    const cached = memory.get(campaignId)
    let raw: string | null
    try {
        raw = window.sessionStorage.getItem(keyOf(campaignId))
    } catch {
        return cached?.rows ?? EMPTY
    }
    // A mesma leitura devolve a mesma lista: é o que o React compara.
    if (cached && cached.raw === raw) return cached.rows
    let rows = EMPTY
    try {
        const parsed = z.array(pendingSchema).safeParse(raw ? JSON.parse(raw) : [])
        if (parsed.success && parsed.data.length) rows = parsed.data
    } catch {
        rows = EMPTY
    }
    memory.set(campaignId, { raw, rows })
    return rows
}

function write(campaignId: string, rows: readonly PendingTimeRequest[]) {
    const raw = rows.length ? JSON.stringify(rows) : null
    try {
        if (raw) window.sessionStorage.setItem(keyOf(campaignId), raw)
        else window.sessionStorage.removeItem(keyOf(campaignId))
        memory.set(campaignId, { raw, rows })
    } catch {
        memory.set(campaignId, { raw: null, rows })
    }
    window.dispatchEvent(new Event(CHANGED))
}

/** Um pedido por lugar: pedir outra coisa na mesma cena substitui o que não vingou, e só ele. */
export const saveTimeRequest = (campaignId: string, row: PendingTimeRequest) =>
    write(campaignId, [...readTimeRequests(campaignId).filter((other) => (other.found || other.sceneId !== row.sceneId) && other.request.requestId !== row.request.requestId), row])

function change(campaignId: string, requestId: string, over: Partial<PendingTimeRequest>) {
    const rows = readTimeRequests(campaignId)
    if (rows.some((row) => row.request.requestId === requestId)) write(campaignId, rows.map((row) => (row.request.requestId === requestId ? { ...row, ...over } : row)))
}
export const markTimeRequestSent = (campaignId: string, requestId: string, chat: string) => change(campaignId, requestId, { chat })
export const markTimeRequestFound = (campaignId: string, requestId: string, moment: string) => change(campaignId, requestId, { found: moment })

export function clearTimeRequest(campaignId: string, requestId: string) {
    const rows = readTimeRequests(campaignId)
    if (rows.some((row) => row.request.requestId === requestId)) write(campaignId, rows.filter((row) => row.request.requestId !== requestId))
}

function subscribe(listener: () => void) {
    window.addEventListener(CHANGED, listener)
    return () => window.removeEventListener(CHANGED, listener)
}
export function useTimeRequests(campaignId: string): readonly PendingTimeRequest[] {
    return useSyncExternalStore(subscribe, useCallback(() => readTimeRequests(campaignId), [campaignId]), () => EMPTY)
}
