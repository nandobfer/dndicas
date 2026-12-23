import { applyPlay } from "./rules"
import type { PlayCommand, PlayState } from "./types"

/**
 * O que o mestre já fez e o servidor ainda não confirmou (DND-131). Só marcas e registros entram aqui: uma ação que muda a mesa nunca
 * é repetida depois. Cada comando leva a revisão que o item terá quando os anteriores valerem. Módulo puro.
 */
export interface Pending {
    operation: string
    at: number
    command: PlayCommand
}
export interface PlayQueue {
    pending: Pending[]
    /** Recusados porque o item mudou em outra janela: esperam a escolha do mestre. */
    refused: (Pending & { reason: string })[]
}
export const EMPTY_QUEUE: PlayQueue = { pending: [], refused: [] }

export const enqueue = (queue: PlayQueue, item: Pending): PlayQueue => ({ ...queue, pending: [...queue.pending, item] })
/** Confirmado, ou descartado pelo mestre. */
export const settle = (queue: PlayQueue, operation: string): PlayQueue => ({ pending: queue.pending.filter((row) => row.operation !== operation), refused: queue.refused.filter((row) => row.operation !== operation) })
export function refuse(queue: PlayQueue, operation: string, reason: string): PlayQueue {
    const item = queue.pending.find((row) => row.operation === operation)
    return item ? { pending: queue.pending.filter((row) => row !== item), refused: [...queue.refused, { ...item, reason }] } : queue
}
/** O estado salvo com o que ainda está na fila por cima. */
export const preview = (state: PlayState, queue: PlayQueue): PlayState => queue.pending.reduce((now, { command, at }) => applyPlay(now, command, at), state)

export function readQueue(raw: string | null): PlayQueue {
    if (!raw) return EMPTY_QUEUE
    try {
        const { pending, refused } = JSON.parse(raw) as PlayQueue
        const valid = (row: Pending) => typeof row?.operation === "string" && typeof row.at === "number" && typeof row.command?.type === "string"
        return Array.isArray(pending) && Array.isArray(refused) && [...pending, ...refused].every(valid) ? { pending, refused } : EMPTY_QUEUE
    } catch {
        return EMPTY_QUEUE
    }
}
