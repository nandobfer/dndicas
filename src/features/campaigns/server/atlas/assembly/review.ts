import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import type { ReviewDecision } from "../../../atlas/assembly-schema"
import { markInputSchema, placeInputSchema } from "../../../atlas/schema"
import { ATLAS_COLORS } from "../../../atlas/constants"
import { AtlasNodes } from "../../../models/atlas"
import { assemblies, atlasPages, placementId, placements } from "../../../models/atlas-assembly"
import { STRUCTURE_FAILURES } from "../../../structure/constants"
import { requireWritable, type Master } from "../../materials/access"
import { runsCancelled } from "../../preparation-telemetry"
import { createMark } from "../marks"
import { createPlace, updatePlace } from "../nodes"
import { announceAtlas, auditAtlas } from "../realtime"
import { atlasConflict } from "../store"
import { confirmPage, requireEstimate } from "./queries"
import { startAssembly } from "./request"

/** O que o mestre pede e decide sobre a montagem do atlas (DND-155). Cada decisão passa pelos mesmos comandos das edições à mão. */

const settled = () => new DomainError(409, "Este item já foi resolvido.", "REVIEW_SETTLED")

/** `estimate`: a estimativa que ele confirmou. A montagem não paga nada além dela. */
export async function startByMaster(master: Master, estimate: string | null, expected?: number) {
    requireWritable(master)
    const { campaignId, userId } = master
    if (!(await structurerAvailability((await loadCampaignStructurer()).settings)).available) throw new DomainError(409, STRUCTURE_FAILURES.unavailable, "AI_UNAVAILABLE")
    const confirmed = await requireEstimate(master, estimate)
    if (!(await startAssembly(campaignId, userId, "master", { expected, confirmed }))) throw atlasConflict()
    await auditAtlas(userId, "LugarAtlas", campaignId, "ATUALIZAR", { campaignId, action: "iniciar-montagem" })
    await announceAtlas(campaignId, userId, [])
    return null
}

/** O que já entrou no atlas fica. Uma leitura já enviada ainda pode ser cobrada. */
export async function cancelAssembly(master: Master) {
    requireWritable(master)
    const { campaignId, userId } = master
    const now = Date.now()
    const saved = await assemblies().updateOne({ _id: campaignId, state: "running" }, { $set: { state: "canceled", updatedAt: now, finishedAt: now }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1, again: 1 } })
    if (saved.matchedCount) {
        runsCancelled("atlas.build")
        await auditAtlas(userId, "LugarAtlas", campaignId, "ATUALIZAR", { campaignId, action: "parar-montagem" })
    }
    await announceAtlas(campaignId, userId, [])
    return null
}

const placeOf = async (campaignId: string, entryId: string) => {
    const node = await AtlasNodes.findOne({ campaignId, entryId }).select("revision mapId").lean()
    if (!node) throw new DomainError(409, "Este lugar não está no atlas. Coloque-o antes de continuar.", "PLACE_NOT_FOUND")
    return { id: String(node._id), revision: node.revision, mapId: node.mapId }
}

export async function decideReview(master: Master, operation: string, decision: ReviewDecision) {
    requireWritable(master)
    const { campaignId, userId } = master
    const [scope, ...rest] = decision.id.split("|")
    const key = rest.join("|")
    if (scope === "page") await decidePage(master, key, decision)
    else await decidePlacement(master, operation, scope!, key, decision)
    await auditAtlas(userId, "LugarAtlas", campaignId, "ATUALIZAR", { campaignId, action: "revisar-montagem", decision: decision.action })
    await announceAtlas(campaignId, userId, [])
    return null
}

async function decidePlacement(master: Master, operation: string, entryId: string, key: string, { action, target, point }: ReviewDecision) {
    const { campaignId } = master
    const _id = placementId(campaignId, entryId)
    const doubt = (await placements().findOne({ _id, campaignId }))?.doubts.find((row) => row.key === key)
    if (!doubt) throw settled()
    if (action === "retry") throw new DomainError(400, "Este item não pode ser lido de novo.")
    if (action === "accept") {
        if (doubt.kind === "parent") {
            if (target === undefined) throw new DomainError(400, "Escolha onde o lugar fica.")
            const [place, parent] = [await placeOf(campaignId, entryId), target ? await placeOf(campaignId, target) : null]
            await updatePlace(master, place.id, place.revision, operation, { parentId: parent?.id ?? null }, { reviewed: true })
            return
        }
        if (doubt.kind === "point") {
            const at = point ?? doubt.point
            if (!at) throw new DomainError(400, "Marque no mapa onde o lugar fica.")
            await createMark(master, doubt.nodeId, operation, markInputSchema.parse({ shape: "point", entryId, points: [at], color: ATLAS_COLORS[0] }))
            return
        }
        if (doubt.kind === "hidden") {
            await createPlace(master, operation, placeInputSchema.parse({ entryId }))
            return
        }
    }
    // Dispensado, o mesmo aviso não volta; um lugar novo só deixa de esperar a conferência.
    await placements().updateOne({ _id }, { $pull: { doubts: { key } } as never, $addToSet: { dismissed: key }, $set: { updatedAt: Date.now() } })
}

async function decidePage(master: Master, _id: string, { action, target }: ReviewDecision) {
    const { campaignId, userId } = master
    const page = await atlasPages().findOne({ _id, campaignId })
    const running = !!(await assemblies().findOne({ _id: campaignId, state: "running" }, { projection: { _id: 1 } }))
    // Uma leitura enviada só conta como perdida com a montagem parada.
    if (!page || !(page.state === "doubt" || page.state === "failed" || (page.state === "sent" && !running))) throw settled()
    const own = { _id, state: page.state, updatedAt: page.updatedAt }
    const now = Date.now()
    if (action === "dismiss") {
        if (!(await atlasPages().updateOne(own, { $set: { state: "dismissed", updatedAt: now } })).matchedCount) throw settled()
        return
    }
    if (action === "accept") {
        if (!target) throw new DomainError(400, "Escolha de que lugar é este mapa.")
        const place = await placeOf(campaignId, target)
        if (place.mapId && place.mapId !== page.map?.mapId) throw new DomainError(409, "Este lugar já tem um mapa. Troque-o no cartão do lugar.", "PLACE_HAS_MAP")
    }
    const saved = await atlasPages().updateOne(own, { $set: { state: page.reading ? "read" : "queued", attempts: 0, updatedAt: now, ...(action === "accept" ? { entryId: target!, confirmed: true, name: "", options: [] } : {}) }, $unset: { failure: 1 } })
    if (!saved.matchedCount) throw settled()
    // A decisão é sobre este mapa: o resto que houver para ler continua esperando a estimativa.
    await startAssembly(campaignId, userId, "master", { confirmed: await confirmPage(page) })
}
