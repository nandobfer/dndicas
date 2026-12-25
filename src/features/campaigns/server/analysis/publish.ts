import { DomainError } from "@/lib/api/route"
import type { z } from "zod"
import { events } from "../../models/recordings"
import { analyses, items, versions, type AnalysisVersionDoc, type ItemDoc, type ItemVisibility } from "../../models/session-analysis"
import { missing } from "../access"
import { ownerTransaction } from "../journal/entries"
import { measureCampaign } from "../telemetry"
import { analysisConflict, auditAnalysis, operationKey, type analysisCommand } from "./commands"
import { effective } from "./dto"
import { notifyAnalysis } from "./realtime"

/**
 * Publicação da análise (DND-103): o aprovado vira um snapshot numerado, a única fonte dos jogadores e do agente. Publicar
 * de novo cria outra versão; despublicar tira do ar sem apagar o histórico. As propostas são publicadas pelo diário.
 */
type Input = z.infer<typeof analysisCommand>
/** O que vai para os jogadores numa versão: propostas, roteiro, situação e o que ficou fora da história têm destino próprio. */
const order: ItemDoc["group"][] = ["recap", "analysis", "feat", "highlight"]

export const publishAnalysis = (id: string, user: string, rid: string, input: Input) => command(id, user, rid, input, "analysis-publish")
export const unpublishAnalysis = (id: string, user: string, rid: string, input: Input) => command(id, user, rid, input, "analysis-unpublish")

async function command(id: string, user: string, rid: string, input: Input, kind: "analysis-publish" | "analysis-unpublish") {
    const commit = () => ownerTransaction(id, user, async ({ campaignId }, session) => {
        const key = operationKey(campaignId, input.operation)
        const previous = await events().findOne({ _id: key }, { session })
        if (previous) {
            if (previous.kind !== kind || previous.actor !== user || previous.session !== rid) throw analysisConflict()
            return { campaignId, version: previous.revision ?? 0, replay: true, affected: [] }
        }
        const analysis = await analyses().findOne({ _id: rid, campaignId }, { session })
        if (!analysis) throw missing()
        if (analysis.revision !== input.revision) throw analysisConflict()
        const now = Date.now()
        const live = analysis.published ? await versions().findOne({ session: rid, campaignId, version: analysis.published }, { session }) : null
        const affected: { visibility: ItemVisibility }[] = [...(live?.items ?? [])]
        let version = 0
        if (kind === "analysis-publish") {
            const approved = (await items().find({ session: rid, status: "approved", group: { $in: order } }, { session }).toArray()).sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || a.order - b.order || a._id.localeCompare(b._id))
            if (!approved.length) throw new DomainError(409, "Aprove ao menos um item antes de publicar.")
            if (approved.every((item) => item.visibility.mode === "master")) throw new DomainError(409, "Tudo o que foi aprovado está como “Só mestre”. Escolha quem vê antes de publicar.")
            const [last] = await versions().find({ session: rid }, { session }).sort({ version: -1 }).limit(1).toArray()
            version = (last?.version ?? 0) + 1
            const summary = approved.find((item) => item.group === "recap" && item.section === "summary")
            const doc: AnalysisVersionDoc = {
                _id: `${rid}:${version}`,
                session: rid,
                campaignId,
                version,
                publishedAt: now,
                publishedBy: user,
                title: summary ? String(effective(summary).title ?? "") : "",
                items: approved.map((item) => ({
                    _id: item._id,
                    group: item.group,
                    section: item.section,
                    order: item.order,
                    ...(item.nature ? { nature: item.nature } : {}),
                    evidence: item.evidence,
                    visibility: item.visibility,
                    content: effective(item),
                    ...(item.image?.assetId ? { image: { assetId: item.image.assetId } } : {}),
                })),
            }
            await versions().insertOne(doc, { session })
            affected.push(...doc.items)
        } else if (!analysis.published) throw new DomainError(409, "Esta análise não está publicada.")
        const saved = await analyses().updateOne({ _id: rid, revision: input.revision }, { $set: { published: version, updatedAt: now }, $inc: { revision: 1 } }, { session })
        if (!saved.modifiedCount) throw analysisConflict()
        await events().insertOne({ _id: key, actor: user, session: rid, campaignId, kind, revision: version, at: now }, { session })
        return { campaignId, version, replay: false, affected }
    })
    const result = await (kind === "analysis-publish" ? measureCampaign("analysis.publish", commit, { skip: (value) => value.replay }) : commit())
    if (!result.replay) {
        await auditAnalysis(user, result.campaignId, { recording: rid, kind, version: result.version })
        await notifyAnalysis({ _id: rid, campaignId: result.campaignId, createdBy: user }, result.affected)
    }
    return { version: result.version }
}
