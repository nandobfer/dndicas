import type { AnalysisContent, AnalysisEvidence, AnalysisItem } from "../../analysis/types"
import type { Evidence, ItemDoc } from "../../models/session-analysis"
import { recordingLink } from "../journal/dto"

/** DTOs da análise (DND-103), sempre campo a campo: conteúdo novo só chega à tela se entrar aqui. */
const string = (value: unknown) => (typeof value === "string" && value ? value : undefined)
export function contentOf(value: Record<string, unknown>): AnalysisContent {
    const members = Array.isArray(value.members) ? value.members.flatMap((m: { id?: unknown; name?: unknown }) => (string(m?.id) && string(m?.name) ? [{ id: String(m.id), name: String(m.name) }] : [])) : []
    const content: AnalysisContent = {
        title: string(value.title),
        text: string(value.text),
        about: string(value.about),
        reason: string(value.reason),
        key: string(value.key),
        criterion: string(value.criterion),
        value: typeof value.value === "number" ? value.value : undefined,
        members: members.length ? members : undefined,
    }
    return Object.fromEntries(Object.entries(content).filter(([, v]) => v !== undefined)) as AnalysisContent
}

export const evidenceOf = (campaignId: string, recordingId: string, evidence: Evidence[], linked: boolean): AnalysisEvidence[] =>
    linked ? evidence.map(({ at, lineId }) => ({ at, lineId, link: recordingLink(campaignId, recordingId, at) })) : []

/** Conteúdo em vigor: a correção do mestre sobre o texto da máquina. */
export const effective = (item: Pick<ItemDoc, "machine" | "edit">) => ({ ...item.machine, ...item.edit })

export function masterItem(item: ItemDoc): AnalysisItem {
    return {
        id: item._id,
        group: item.group,
        section: item.section,
        ...(item.nature ? { nature: item.nature } : {}),
        content: contentOf(effective(item)),
        evidence: evidenceOf(item.campaignId, item.session, item.evidence, true),
        ...(item.image?.assetId ? { image: { assetId: item.image.assetId } } : {}),
        ...(item.image ? { scene: { description: item.image.description, references: item.image.references, ratio: item.image.ratio, ...(item.image.model ? { model: item.image.model } : {}) } } : {}),
        review: {
            status: item.status,
            revision: item.revision,
            alerts: item.alerts,
            visibility: { mode: item.visibility.mode, memberIds: item.visibility.memberIds },
            machine: item.edit ? contentOf(item.machine) : null,
        },
    }
}
