import type { AnalysisContent, AnalysisEvidence, AnalysisItem } from "../../analysis/types"
import type { WikiRecord } from "../../analysis/matching"
import type { Evidence, ItemDoc } from "../../models/session-analysis"
import { recordingLink } from "../journal/dto"
import type { Excerpts } from "./excerpts"
import { evidenceKey, recordingOf } from "./source"
import { nameAlerts, proposalDto, type SensitiveNames } from "./proposals"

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

/** Para o jogador: `shared` são as gravações que ele pode ouvir, e o que o mestre escreveu não aparece, nem como fonte. */
export function publicEvidence(campaignId: string, analysisId: string, evidence: Evidence[], shared: ReadonlySet<string>): AnalysisEvidence[] {
    const list = evidence.flatMap((e): AnalysisEvidence[] => {
        const recording = recordingOf(analysisId, e)
        if (e.from) return []
        return [recording && shared.has(recording) ? { at: e.at, lineId: e.lineId, link: recordingLink(campaignId, recording, e.at) } : { at: e.at }]
    })
    const linked = new Set(list.flatMap((e) => (e.link ? [e.at] : [])))
    return list.filter((e, i) => e.link || (!linked.has(e.at) && list.findIndex((other) => other.at === e.at) === i))
}
export const masterEvidence = (campaignId: string, analysisId: string, evidence: Evidence[], excerpts?: Excerpts): AnalysisEvidence[] =>
    evidence.map((e) => {
        const recording = recordingOf(analysisId, e)
        return { at: e.at, lineId: e.lineId, ...(recording ? { link: recordingLink(campaignId, recording, e.at) } : {}), ...(e.from ? { from: e.from } : {}), ...excerpts?.get(evidenceKey(e)) }
    })

/** Conteúdo em vigor: a correção do mestre sobre o texto da máquina. */
export const effective = (item: Pick<ItemDoc, "machine" | "edit">) => ({ ...item.machine, ...item.edit })

export function masterItem(item: ItemDoc, records: WikiRecord[], names: SensitiveNames, excerpts?: Excerpts): AnalysisItem {
    const content = contentOf(effective(item))
    const wiki = item.group === "wiki" ? proposalDto(item, records) : null
    const cited = wiki ? [] : nameAlerts([content.title, content.text, content.about, content.reason], names)
    return {
        id: item._id,
        group: item.group,
        section: item.section,
        ...(item.nature ? { nature: item.nature } : {}),
        content,
        evidence: masterEvidence(item.campaignId, item.session, item.evidence, excerpts),
        ...(item.image?.assetId ? { image: { assetId: item.image.assetId } } : {}),
        ...(item.image ? { scene: { description: item.image.description, references: item.image.references, ratio: item.image.ratio, ...(item.image.model ? { model: item.image.model } : {}) } } : {}),
        ...(wiki ? { proposal: wiki.proposal } : {}),
        review: {
            status: item.status,
            revision: item.revision,
            alerts: wiki ? wiki.alerts : [...item.alerts, ...cited],
            visibility: { mode: item.visibility.mode, memberIds: item.visibility.memberIds },
            machine: item.edit ? contentOf(item.machine) : null,
        },
    }
}
