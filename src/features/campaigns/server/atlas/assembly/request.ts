import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { logger } from "@/lib/logger"
import { ASSEMBLY_LIMITS as L, type AssemblyTrigger } from "../../../atlas/assembly-schema"
import { assemblies, type AssemblyDoc } from "../../../models/atlas-assembly"
import { instance } from "../../materials/uploads"
import { countRequest } from "../../preparation-telemetry"
import { wakeAssemblies } from "./wake"

/** Aprovações seguidas (fichas, capítulo, sessão) entram na mesma montagem. */
const DEBOUNCE = 3000

/** O que o mestre aceitou pagar: até quantos mapas e exatamente o quê. `resend`: ele viu o custo de tudo, e o que ficou sem resposta pode sair de novo. */
export interface Confirmation {
    maps: number
    approved: string[]
    resend: boolean
}

/** Começa uma montagem, ou pede que a que está em andamento confira de novo no fim. Uma campanha nunca tem duas. */
export async function startAssembly(campaignId: string, ownerId: string, trigger: AssemblyTrigger, { delay = 0, expected, confirmed }: { delay?: number; expected?: number; confirmed?: Confirmation } = {}): Promise<boolean> {
    const now = Date.now()
    // Uma aprovação libera a leitura do que é novo; o pedido do mestre só acrescenta o que ele confirmou.
    let joined = false
    const again = async () => {
        joined = true
        // Um mapa que ele decidiu agora ganha a própria leitura, antes de a montagem saber que há outra volta.
        if (confirmed?.approved.length) await assemblies().updateOne({ _id: campaignId, state: "running", approved: { $exists: true } }, { $addToSet: { approved: { $each: confirmed.approved } }, $inc: { budget: confirmed.maps } })
        return assemblies().updateOne({ _id: campaignId, state: "running" }, { $set: { again: true, requestedAt: now }, ...(confirmed ? {} : { $unset: { approved: 1 } }) })
    }
    const fresh: Partial<AssemblyDoc> = { instance: instance(), ownerId, state: "running", trigger, requestedAt: now, budget: confirmed?.maps ?? L.maps, ...(confirmed ? { approved: confirmed.approved } : {}), progress: { stage: "places", done: 0, total: 0 }, attempts: 0, next: now + delay, startedAt: now, updatedAt: now }
    const saved = await assemblies()
        .updateOne(
            { _id: campaignId, state: { $ne: "running" }, ...(expected ? { revision: expected } : {}) },
            { $set: fresh, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { failure: 1, finishedAt: 1, claim: 1, until: 1, again: 1, ...(confirmed ? {} : { approved: 1 }), ...(confirmed?.resend ? { asked: 1 } : {}) }, $setOnInsert: { left: { places: 0, maps: 0, texts: 0 }, scenes: [], totals: { runs: 0, failures: 0, ms: 0 } } },
            { upsert: !expected },
        )
        .catch(async (error: { code?: number }) => {
            // Outro pedido começou no mesmo instante.
            if (error.code === 11000) return again()
            throw error
        })
    if (!saved.matchedCount && !("upsertedCount" in saved && saved.upsertedCount)) return false
    // Somar-se à que está em andamento não é outra montagem.
    if (!joined) countRequest("atlas.build", 1, trigger === "master" ? "one" : "auto")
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
