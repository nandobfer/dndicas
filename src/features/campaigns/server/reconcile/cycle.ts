import { randomUUID } from "node:crypto"
import { reconcileRuns, type ReconcileRunDoc } from "../../models/reconcile"
import { measuring, observeCycle } from "../preparation-telemetry"
import type { View } from "./board"
import { within } from "./queue"

/**
 * O ciclo da reconciliação, só para a coleta (decisão D3 do dono, DND-147). Nada daqui entra na transação do mestre: lá, qualquer erro ou
 * demora derrubaria a decisão dele. Quem diz se zerou é a leitura da resposta, que já existe. Cada acesso tem prazo curto, e o que falhar só
 * perde a medida.
 */
type Cycle = NonNullable<ReconcileRunDoc["cycle"]>
const QUICK = { maxTimeMS: 1_000 }
/** Depois disto, uma decisão que não chegou à resposta caiu. */
const ACTING = 5 * 60_000

/** Ainda há o que ajustar nos lugares do ciclo. O fixado e o já jogado não o seguram. */
const waiting = ({ places }: Cycle, views: readonly View[]) => {
    const scope = new Set(places)
    return views.some((view) => view.pending.length > 0 && !view.target.hold && within(scope, view))
}

/** Uma decisão ou aplicação que valeu. `solved`: os itens dela, como estavam antes. */
export interface Acted {
    id: string
    at: number
    solved: readonly View[]
}
const leave = (campaignId: string, id: string) => reconcileRuns().updateOne({ _id: campaignId, cycle: { $exists: true } }, { $pull: { "cycle.acting": { id } } }, QUICK).catch(() => undefined)

/**
 * Faz `run`, que tira pendências, e devolve o que a leitura da resposta precisa para encerrar o ciclo. Até lá, o ciclo diz que há uma decisão em
 * andamento: outra janela que já não veja pendências não o fecha. `solvedIn`: nulo se nada mudou.
 */
export async function inCycle<T>(campaignId: string, run: () => Promise<T>, solvedIn: (value: T) => readonly View[] | null): Promise<{ value: T; acted: Acted | null }> {
    if (!measuring()) return { value: await run(), acted: null }
    const id = randomUUID()
    await reconcileRuns().updateOne({ _id: campaignId, cycle: { $exists: true } }, { $push: { "cycle.acting": { id, from: Date.now() } } }, QUICK).catch(() => undefined)
    let solved: readonly View[] | null = null
    try {
        const value = await run()
        solved = solvedIn(value)
        return { value, acted: solved && { id, at: Date.now(), solved } }
    } finally {
        if (!solved) await leave(campaignId, id)
    }
}

/** O ciclo aberto, lido antes dos ajustes. */
export const openCycle = async (campaignId: string) =>
    measuring() ? (await reconcileRuns().findOne({ _id: campaignId }, { ...QUICK, projection: { cycle: 1 } }).catch(() => null))?.cycle : undefined

/**
 * Encerra o ciclo se nada mais espera em `views`. Só a resposta da decisão ou aplicação que tirou algo dele o encerra com tempo. Se zerou de outro
 * modo, por exemplo pela edição do item, não se sabe quando foi, e a leitura seguinte o fecha sem tempo.
 */
export async function endCycle(campaignId: string, cycle: Cycle | undefined, views: readonly View[], acted: Acted | null) {
    if (!cycle) return
    const done = !waiting(cycle, views)
    if (acted && !(done && waiting(cycle, acted.solved))) return void (await leave(campaignId, acted.id))
    if (!done || (!acted && cycle.acting?.some((row) => Date.now() - row.from < ACTING))) return
    // Se um novo pedido somou lugares, ou se uma decisão começou depois da leitura, quem ler depois resolve.
    const same = acted ? { "cycle.from": cycle.from, "cycle.places": cycle.places } : { cycle }
    const closed = await reconcileRuns().updateOne({ _id: campaignId, ...same }, { $unset: { cycle: 1 } }, QUICK).catch(() => null)
    if (acted && closed?.modifiedCount) observeCycle(cycle.from, acted.at)
}
