import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { hasRuntime, invalidateStoredIntegrations, loadStoredIntegrations } from "@nandobfer/integracoes/server"
import { deployment } from "@/lib/integrations/deployment"

type Lease = { id: string; until: number; rotation: boolean }
type Gate = { _id: string; leases: Lease[] }

// Uma operação de escrita exige ausência de leitores; ingressos podem coexistir.
// O documento é compartilhado pelos processos da mesma implantação durante deploys.
export async function withGate<T>(
    rotation: boolean,
    action: (assertHeld: () => Promise<void>) => Promise<T>,
    sharedStorage = false,
): Promise<T> {
    const _id = sharedStorage ? "shared:storage_s3" : deployment("livekit").instance
    const gate = mongoose.connection.collection<Gate>("livekit_rotation")
    const id = randomUUID()
    const now = Date.now()
    const until = now + 120_000
    const busy = () => Error("Configuração do LiveKit em alteração. Tente novamente.")
    await gate.updateOne({ _id }, { $setOnInsert: { leases: [] } }, { upsert: true })
    await gate.updateOne({ _id }, { $pull: { leases: { until: { $lte: now } } } })
    const result = await gate.updateOne(
        { _id, ...(rotation ? { leases: { $size: 0 } } : { "leases.rotation": { $ne: true } }) },
        { $push: { leases: { id, until, rotation } } },
    )
    if (!result.matchedCount) throw busy()
    async function renew() {
        const time = Date.now()
        const held = await gate.updateOne(
            { _id, leases: { $elemMatch: { id, until: { $gt: time } } } },
            { $set: { "leases.$.until": time + 120_000 } },
        )
        if (!held.matchedCount) throw busy()
    }
    const timer = setInterval(() => void renew().catch(() => {}), 30_000)
    timer.unref?.()
    try {
        // Outra réplica pode ter rotacionado a chave durante os 30 s do cache.
        // Aguarde inclusive uma leitura iniciada antes de obter o lease.
        if (hasRuntime()) {
            await loadStoredIntegrations()
            invalidateStoredIntegrations()
        }
        const value = await action(renew)
        await renew()
        return value
    } finally {
        clearInterval(timer)
        await gate.updateOne({ _id }, { $pull: { leases: { id } } })
    }
}
