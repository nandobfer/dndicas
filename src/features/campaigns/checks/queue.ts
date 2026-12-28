import type { CheckTargetView, CheckView } from "./schema"

export type CheckRow = { check: CheckView; target: CheckTargetView }
/** Pedido já rolado cuja apresentação na mesa ainda segura o próximo. Sem `roll`, o jogador não pode ver o resultado. */
export type Presenting = { operation: string; roll?: string }
export type CheckQueue = {
    /** Operação do pedido em exibição. Fica fixa: um pedido novo não toma o lugar dela. */
    current?: string
    presenting?: Presenting
    /** Respondidos desde que a fila deixou de estar vazia. */
    answered: number
    /** O último pedido encerrado sem rolagem enquanto estava em exibição. */
    dropped?: CheckRow
    /** O pedido em exibição como foi visto pela última vez: ele pode sumir da lista ao ser encerrado. */
    last?: CheckRow
}
export const emptyQueue: CheckQueue = { answered: 0 }

/** Sem cartão de dados previsto (rolagem secreta ou recuperada após uma queda), a pausa até o próximo pedido. */
export const QUIET_MS = 2500
/** Teto da espera pelo evento dos dados, quando o resultado já conhecido vai para a mesa, e depois da permanência do cartão. */
export const PRESENTATION_LIMIT_MS = 15_000

/** Alvos do jogador, do pedido mais antigo ao mais novo. */
export const checkRows = (items: readonly CheckView[]): CheckRow[] =>
    [...items]
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .flatMap((check) => check.targets.map((target) => ({ check, target })))
export const pendingRows = (rows: readonly CheckRow[]) => rows.filter((r) => r.target.status === "pending")

/** A fila depois do que o servidor informou. Devolve a mesma referência quando nada muda. */
export function advance(queue: CheckQueue, rows: readonly CheckRow[]): CheckQueue {
    if (queue.presenting) return queue
    const row = queue.current ? rows.find((r) => r.target.operation === queue.current) : undefined
    if (row?.target.status === "pending") return row === queue.last ? queue : { ...queue, last: row }
    if (row?.target.status === "done")
        return {
            answered: queue.answered + 1,
            dropped: queue.dropped,
            presenting: { operation: row.target.operation, roll: row.target.result?.result.rollId },
        }
    const dropped = queue.current ? (row ?? queue.last) : queue.dropped
    const next = pendingRows(rows)[0]
    if (next) return { answered: queue.answered, dropped, current: next.target.operation, last: next }
    return queue.current || queue.answered ? { ...emptyQueue, dropped } : queue
}
/** Fim da apresentação da rolagem: libera o próximo pedido. */
export const release = (queue: CheckQueue, operation: string): CheckQueue =>
    queue.presenting?.operation === operation ? { answered: queue.answered, dropped: queue.dropped } : queue

/** "1 de 3": os já respondidos nesta sequência e os que faltam. Os cancelados saem da conta. */
export const position = (queue: CheckQueue, rows: readonly CheckRow[]) => ({
    index: queue.answered + 1,
    total: queue.answered + pendingRows(rows).length,
})
