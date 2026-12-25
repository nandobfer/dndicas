import { randomUUID } from "node:crypto"
import { reconcileRuns, type ReconcileRunDoc } from "../../models/reconcile"
import { measuring, observeCycle } from "../preparation-telemetry"
import type { View } from "./board"
import { within } from "./queue"

/**
 * O ciclo da reconciliação, só para a coleta (decisão D3 do dono, DND-147). Nada daqui entra na transação do mestre: lá, qualquer erro ou
 * demora derrubaria a decisão dele. Quem diz se zerou é a leitura da resposta, que já existe; quem diz se foi esta decisão que zerou é o que a
 * transação já tinha lido. Cada acesso tem prazo curto, e o que falhar só perde a medida.
 */
type Cycle = NonNullable<ReconcileRunDoc["cycle"]>
const QUICK = { maxTimeMS: 1_000 }
/** Depois disto, uma decisão que não chegou à resposta caiu. */
const ACTING = 5 * 60_000
/** Quantas decisões recentes o ciclo lembra: só as simultâneas importam. */
const KEPT = 50

/** Espera ajuste. O fixado e o já jogado não seguram o ciclo. */
const open = (view: View) => view.pending.length > 0 && !view.target.hold
/** O que ainda há para ajustar nos lugares do ciclo. */
const waiting = ({ places }: Cycle, views: readonly View[]) => {
    const scope = new Set(places)
    return views.filter((view) => open(view) && within(scope, view))
}

/** O que a transação leu: os itens que ela resolveu, como estavam antes, e os que ficaram como estavam. */
export interface Solved {
    solved: readonly View[]
    rest: readonly View[]
}
/** Uma decisão ou aplicação que valeu, de quando começou a quando terminou. */
export interface Acted extends Solved {
    id: string
    from: number
    at: number
}
const leave = (campaignId: string, id: string) => reconcileRuns().updateOne({ _id: campaignId, cycle: { $exists: true } }, { $pull: { "cycle.acting": { id } } }, QUICK).catch(() => undefined)

/**
 * Faz `run`, que tira pendências, e devolve o que a leitura da resposta precisa para encerrar o ciclo. Até lá, o ciclo diz que há uma decisão em
 * andamento: outra janela que já não veja pendências não o fecha. `changeIn`: nulo se nada mudou.
 */
export async function inCycle<T>(campaignId: string, run: () => Promise<T>, changeIn: (value: T) => Solved | null): Promise<{ value: T; acted: Acted | null }> {
    if (!measuring()) return { value: await run(), acted: null }
    const id = randomUUID()
    const from = Date.now()
    await reconcileRuns().updateOne({ _id: campaignId, cycle: { $exists: true } }, { $push: { "cycle.acting": { id, from } } }, QUICK).catch(() => undefined)
    let change: Solved | null = null
    try {
        const value = await run()
        change = changeIn(value)
        if (!change) return { value, acted: null }
        const at = Date.now()
        const row = { at, ids: change.solved.filter(open).map((view) => view.target.id) }
        await reconcileRuns().updateOne({ _id: campaignId, cycle: { $exists: true } }, { $push: { "cycle.solved": { $each: [row], $slice: -KEPT } } }, QUICK).catch(() => undefined)
        return { value, acted: { id, from, at, ...change } }
    } finally {
        if (!change) await leave(campaignId, id)
    }
}

/** O ciclo aberto, lido antes dos ajustes. */
export const openCycle = async (campaignId: string) =>
    measuring() ? (await reconcileRuns().findOne({ _id: campaignId }, { ...QUICK, projection: { cycle: 1 } }).catch(() => null))?.cycle : undefined

/**
 * Quando a última pendência saiu, se foi por esta decisão: ela tirou alguma, e nada do que deixou esperava. Duas janelas podem resolver as duas
 * últimas ao mesmo tempo, sem uma ver a outra: o que outra decisão resolveu desde o começo desta também conta, com a hora dela, e a última a
 * registrar vê as duas. O que se decidiu fora dos lugares do ciclo não muda a hora. Nulo se não dá para comprovar.
 */
function endOf(cycle: Cycle, { from, at, solved, rest }: Acted): number | null {
    if (!waiting(cycle, solved).length) return null
    const meanwhile = new Map((cycle.solved ?? []).filter((row) => row.at >= from).flatMap((row) => row.ids.map((id) => [id, row.at] as const)))
    const others = waiting(cycle, rest).map((view) => meanwhile.get(view.target.id))
    return others.some((time) => time === undefined) ? null : Math.max(at, ...(others as number[]))
}

/**
 * Encerra o ciclo se nada mais espera em `views`, e com tempo só na resposta de quem comprovadamente tirou a última pendência. Se zerou de outro
 * modo, por exemplo pela edição do item, mesmo entre a decisão e a resposta dela, a leitura seguinte o fecha sem tempo.
 */
export async function endCycle(campaignId: string, cycle: Cycle | undefined, views: readonly View[], acted: Acted | null) {
    if (!cycle) return
    const done = !waiting(cycle, views).length
    const end = acted && done ? endOf(cycle, acted) : null
    if (acted && end === null) return void (await leave(campaignId, acted.id))
    if (!done || (!acted && cycle.acting?.some((row) => Date.now() - row.from < ACTING))) return
    // Se um novo pedido somou lugares, ou se uma decisão começou depois da leitura, quem ler depois resolve.
    const same = acted ? { "cycle.from": cycle.from, "cycle.places": cycle.places } : { cycle }
    const closed = await reconcileRuns().updateOne({ _id: campaignId, ...same }, { $unset: { cycle: 1 } }, QUICK).catch(() => null)
    if (end !== null && closed?.modifiedCount) observeCycle(cycle.from, end)
}
