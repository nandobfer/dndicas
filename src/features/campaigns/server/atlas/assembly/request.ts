import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { ASSEMBLY_LIMITS as L, type AssemblyTrigger } from "../../../atlas/assembly-schema"
import { assemblies, type AssemblyDoc } from "../../../models/atlas-assembly"
import { instance } from "../../materials/uploads"
import { wakeAssemblies } from "./wake"

/** Aprovações seguidas (fichas, capítulo, sessão) entram na mesma montagem. */
const DEBOUNCE = 3000

/** Começa uma montagem, ou pede que a que está em andamento confira de novo no fim. Uma campanha nunca tem duas. */
export async function startAssembly(campaignId: string, ownerId: string, trigger: AssemblyTrigger, { delay = 0, expected, confirmed }: { delay?: number; expected?: number; /** O mestre viu o custo: até quantos mapas ler, e o que ficou sem resposta pode ser enviado de novo. */ confirmed?: { maps: number } } = {}): Promise<boolean> {
    const now = Date.now()
    const again = () => assemblies().updateOne({ _id: campaignId, state: "running" }, { $set: { again: true, requestedAt: now } })
    if ((await again()).matchedCount) return true
    const fresh: Partial<AssemblyDoc> = { instance: instance(), ownerId, state: "running", trigger, requestedAt: now, budget: confirmed?.maps ?? L.maps, progress: { stage: "places", done: 0, total: 0 }, attempts: 0, next: now + delay, startedAt: now, updatedAt: now }
    const saved = await assemblies()
        .updateOne(
            { _id: campaignId, state: { $ne: "running" }, ...(expected ? { revision: expected } : {}) },
            { $set: fresh, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { failure: 1, finishedAt: 1, claim: 1, until: 1, again: 1, ...(confirmed ? { asked: 1 } : {}) }, $setOnInsert: { left: { places: 0, maps: 0 }, scenes: [], totals: { runs: 0, failures: 0, ms: 0 } } },
            { upsert: !expected },
        )
        .catch(async (error: { code?: number }) => {
            // Outro pedido começou no mesmo instante.
            if (error.code === 11000) return again()
            throw error
        })
    if (!saved.matchedCount && !("upsertedCount" in saved && saved.upsertedCount)) return false
    wakeAssemblies(delay)
    return true
}

/** Chamada depois do commit de uma aprovação: nunca a impede nem a desfaz. O que falhar aqui é achado pela rotina de 1 minuto. */
export async function requestAssembly(campaignId: string, ownerId: string, trigger: Exclude<AssemblyTrigger, "master">) {
    try {
        // Sem a IA, o atlas continua sendo montado à mão.
        if (!(await structurerAvailability((await loadCampaignStructurer()).settings)).available) return
        await startAssembly(campaignId, ownerId, trigger, { delay: DEBOUNCE })
    } catch (error) {
        logger.warn({ module: "campaign-atlas", campaignId, trigger, reason: (error as Error)?.name }, "Não foi possível pedir a montagem do atlas.")
    }
}
