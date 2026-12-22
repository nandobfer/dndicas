import { deployment } from "@/lib/integrations/deployment"
import { analysisAvailability, loadSessionAnalysis } from "@/features/ai/server/session-analysis"
import { ANALYSIS_PLAYER_MESSAGE, STAGE_ORDER, stageKindOf } from "../../analysis/constants"
import type { AnalysisItem, SessionAnalysis } from "../../analysis/types"
import { sessions } from "../../models/recordings"
import { analyses, items, stages, versions, type AnalysisVersionDoc } from "../../models/session-analysis"
import { missing, requireCampaignMember } from "../access"
import { contentOf, evidenceOf, masterItem } from "./dto"

/** Leitura da análise (DND-103): o mestre vê o rascunho; os demais, só a versão publicada e o que é visível para eles. */
type Viewer = { campaignId: string; memberId: string; owner: boolean }
export const visible = (viewer: Viewer, item: AnalysisVersionDoc["items"][number]) =>
    viewer.owner || item.visibility.mode === "party" || (item.visibility.mode === "members" && item.visibility.memberIds.includes(viewer.memberId))

export function publishedItems(viewer: Viewer, version: AnalysisVersionDoc, linked: boolean): AnalysisItem[] {
    return version.items
        .filter((item) => visible(viewer, item))
        .map((item) => ({
            id: item._id,
            group: item.group,
            section: item.section,
            ...(item.nature ? { nature: item.nature } : {}),
            content: contentOf(item.content),
            evidence: evidenceOf(viewer.campaignId, version.session, item.evidence, linked),
            ...(item.image ? { image: { assetId: item.image.assetId } } : {}),
        }))
}

export async function readAnalysis(id: string, user: string, rid: string, published = false): Promise<SessionAnalysis> {
    const { campaign, member } = await requireCampaignMember(id, user)
    const viewer: Viewer = { campaignId: String(campaign._id), memberId: String(member._id), owner: campaign.ownerId === user && member.role === "owner" }
    const scope = { instance: deployment("livekit").instance, campaignId: viewer.campaignId, _id: rid }
    const [r, analysis] = await Promise.all([sessions().findOne({ ...scope, open: false }), analyses().findOne(scope)])
    if (!r) throw missing()
    const base = { recordingId: rid, startedAt: r.startedAt, owner: viewer.owner, published: analysis?.published ?? 0 }
    if (!viewer.owner || published) {
        const version = analysis?.published ? await versions().findOne({ session: rid, campaignId: viewer.campaignId, version: analysis.published }) : null
        // Sem versão publicada, o jogador só fica sabendo de uma sessão que já está compartilhada com ele.
        if (!version && !viewer.owner && r.visibility !== "campaign") throw missing()
        if (!version) return { ...base, status: "none", items: [], message: ANALYSIS_PLAYER_MESSAGE }
        return { ...base, status: "published", items: publishedItems(viewer, version, viewer.owner || r.visibility === "campaign") }
    }
    const { settings } = await loadSessionAnalysis()
    const [rows, steps, agent] = await Promise.all([
        items().find({ session: rid }).sort({ group: 1, order: 1, _id: 1 }).toArray(),
        stages().find({ session: rid }).project<Omit<import("../../models/session-analysis").StageDoc, "output">>({ output: 0 }).toArray(),
        analysisAvailability(settings),
    ])
    const order = (key: string) => STAGE_ORDER.indexOf(stageKindOf(key))
    return {
        ...base,
        status: analysis?.status ?? "none",
        revision: analysis?.revision ?? 0,
        stale: !!analysis?.stale,
        incomplete: !!analysis?.incomplete,
        agent,
        stages: steps
            .sort((a, b) => order(a.key) - order(b.key) || a.key.localeCompare(b.key, "en", { numeric: true }))
            .map((s) => ({
                key: s.key,
                state: s.state,
                // A ilustração que falhou só volta com o clique do mestre.
                retrying: s.state === "failed" && stageKindOf(s.key) !== "image" && s.attempts < settings.attempts,
                attempts: s.attempts,
                ...(s.code ? { code: s.code } : {}),
                ...(s.model ? { model: s.model } : {}),
                ...(s.usage ? { usage: s.usage } : {}),
                ...(s.code === "quota" ? { next: s.next } : {}),
            })),
        items: rows.map(masterItem),
    }
}
