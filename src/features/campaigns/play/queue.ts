import { applyPlay, isFresh } from "./rules"
import type { PlayCommand, PlayState } from "./types"

/**
 * O que o mestre já fez e o servidor ainda não confirmou (DND-131). Só marcas e registros entram aqui: uma ação que muda a mesa nunca
 * é repetida depois. Cada comando leva a revisão que o item terá quando os anteriores valerem. Módulo puro.
 */
export interface Pending {
    operation: string
    playId: string
    at: number
    command: PlayCommand
}
export interface Refused extends Pending {
    reason: string
}
export interface PlayQueue {
    pending: Pending[]
    /** Recusados porque o item mudou em outra janela: esperam a escolha do mestre. */
    refused: Refused[]
}
export const EMPTY_QUEUE: PlayQueue = { pending: [], refused: [] }

/** Tudo o que o comando muda: pôr em jogo pode tirar uma marca, e marcar pode encerrar a cena em jogo. */
function targetsOf({ playId, command }: Pending): string[] {
    if (command.type === "current") return [`${playId}:current`, ...(command.sceneRevision === null ? [] : [`${playId}:scene:${command.sceneId}`])]
    if (command.type === "scene") return [`${playId}:scene:${command.sceneId}`, ...(command.currentRevision === null ? [] : [`${playId}:current`])]
    if (command.type === "clue") return [`${playId}:clue:${command.blockId}`]
    if (command.type === "pace-clock" || command.type === "pace-set") return [`${playId}:${command.type}`]
    if (command.type === "pace-dismiss") return [`${playId}:${command.type}:${command.key}`]
    return [`${playId}:note:${command.id}`]
}

export const enqueue = (queue: PlayQueue, item: Pending): PlayQueue => ({ ...queue, pending: [...queue.pending, item] })
/** Confirmado, ou descartado pelo mestre. */
export const settle = (queue: PlayQueue, operation: string): PlayQueue => ({ pending: queue.pending.filter((row) => row.operation !== operation), refused: queue.refused.filter((row) => row.operation !== operation) })
/** Os comandos seguintes sobre os mesmos itens partiam deste: esperam junto, para nenhum valer por coincidência de revisão. */
export function refuse(queue: PlayQueue, operation: string, reason: string): PlayQueue {
    const at = queue.pending.findIndex((row) => row.operation === operation)
    if (at < 0) return queue
    const touched = new Set(targetsOf(queue.pending[at]!))
    const out = new Set<Pending>()
    for (const row of queue.pending.slice(at)) {
        const targets = targetsOf(row)
        if (!targets.some((target) => touched.has(target))) continue
        out.add(row)
        for (const target of targets) touched.add(target)
    }
    return { pending: queue.pending.filter((row) => !out.has(row)), refused: [...queue.refused, ...[...out].map((row) => ({ ...row, reason }))] }
}
/** Só o que é desta partida: a correção de uma anterior pode estar na mesma fila. */
export const queueOf = ({ pending, refused }: PlayQueue, playId: string): PlayQueue => ({ pending: pending.filter((row) => row.playId === playId), refused: refused.filter((row) => row.playId === playId) })
/** O estado salvo com o que ainda está na fila por cima. O que o servidor já aplicou, mas ainda não confirmou aqui, não conta duas vezes. `offset`: quanto o relógio do servidor está à frente do daqui. */
export const preview = (state: PlayState, queue: PlayQueue, offset = 0): PlayState => queue.pending.reduce((now, { command, at }) => (isFresh(now, command) ? applyPlay(now, command, at + offset) : now), state)

/** A fila guardada no navegador. O que não se entende é ignorado. */
export function readQueue(raw: string | null): PlayQueue {
    if (!raw) return EMPTY_QUEUE
    try {
        const { pending, refused } = JSON.parse(raw) as PlayQueue
        const valid = (row: Pending) => typeof row?.operation === "string" && typeof row.playId === "string" && typeof row.at === "number" && typeof row.command?.type === "string"
        return Array.isArray(pending) && Array.isArray(refused) && [...pending, ...refused].every(valid) ? { pending, refused } : EMPTY_QUEUE
    } catch {
        return EMPTY_QUEUE
    }
}
