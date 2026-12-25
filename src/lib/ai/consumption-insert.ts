import { AsyncLocalStorage } from "node:async_hooks"

/** Um por processo: a central de integrações e as rotas podem vir de bundles diferentes. */
const key = Symbol.for("dndicas/ai-consumption-insert")
const shared = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<{ inserted: boolean }> }
const calls = (shared[key] ??= new AsyncLocalStorage())

/** Roda um registro de consumo e diz se foi esta chamada que criou a linha. */
export async function insertedBy(record: () => Promise<void>): Promise<boolean> {
    const call = { inserted: false }
    await calls.run(call, record)
    return call.inserted
}

/** A biblioteca só avisa o painel quando o upsert criou a linha (`upsertedCount`): é o único resultado da inserção que ela expõe. */
export function noteInserted() {
    const call = calls.getStore()
    if (call) call.inserted = true
}
