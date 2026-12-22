import { deployment } from "@/lib/integrations/deployment"
import { analysisAvailability, loadSessionAnalysis } from "@/features/ai/server/session-analysis"
import { ANALYSIS_PLAYER_MESSAGE, STAGE_ORDER, stageKindOf } from "../../analysis/constants"
import type { AnalysisContent, AnalysisItem, AnalysisVersion, ItemCount, SessionAnalysis, SessionsOverview } from "../../analysis/types"
import { MemberModel } from "../../models"
import { sessions } from "../../models/recordings"
import { analyses, items, stages, versions, type AnalysisVersionDoc } from "../../models/session-analysis"
import { missing, requireCampaignMember, requireReadingOwner } from "../access"
import { withoutJournalLinks } from "../journal/markdown"
import { contentOf, evidenceOf, masterItem } from "./dto"
import { sensitiveNames } from "./proposals"
import { loadRecords } from "./records"
import { authorizedUsers } from "../table-realtime"

/** Leitura da análise (DND-103): o mestre vê o rascunho; os demais, só a versão publicada e o que é visível para eles. */
type Viewer = { campaignId: string; memberId: string; owner: boolean }
export const visible = (viewer: Viewer, item: AnalysisVersionDoc["items"][number]) =>
    viewer.owner || item.visibility.mode === "party" || (item.visibility.mode === "members" && item.visibility.memberIds.includes(viewer.memberId))

/** O que chegou a algum jogador: o aprovado como "Só mestre" entra na versão, mas nunca vai ao ar. */
const onAir = (version: AnalysisVersionDoc): AnalysisVersionDoc => ({ ...version, items: version.items.filter((item) => item.visibility.mode !== "master") })

/** O destino de um link do diário colado pelo mestre pode ser invisível ao leitor: fica só o texto. */
const withoutLinks = (content: AnalysisContent): AnalysisContent => ({
    ...content,
    ...Object.fromEntries((["title", "text", "about", "reason"] as const).flatMap((key) => (content[key] ? [[key, withoutJournalLinks(content[key])]] : []))),
})

export function publishedItems(viewer: Viewer, version: AnalysisVersionDoc, linked: boolean): AnalysisItem[] {
    return version.items
        .filter((item) => visible(viewer, item))
        .map((item) => ({
            id: item._id,
            group: item.group,
            section: item.section,
            ...(item.nature ? { nature: item.nature } : {}),
            content: withoutLinks(contentOf(item.content)),
            evidence: evidenceOf(viewer.campaignId, version.session, item.evidence, linked),
            ...(item.image ? { image: { assetId: item.image.assetId } } : {}),
        }))
}

async function viewerOf(id: string, user: string): Promise<Viewer> {
    const { campaign, member } = await requireCampaignMember(id, user)
    return { campaignId: String(campaign._id), memberId: String(member._id), owner: campaign.ownerId === user && member.role === "owner" }
}

export async function readAnalysis(id: string, user: string, rid: string, published = false): Promise<SessionAnalysis> {
    const viewer = await viewerOf(id, user)
    const scope = { instance: deployment("livekit").instance, campaignId: viewer.campaignId, _id: rid }
    const [r, analysis] = await Promise.all([sessions().findOne({ ...scope, open: false }), analyses().findOne(scope)])
    if (!r) throw missing()
    const base = { recordingId: rid, startedAt: r.startedAt, owner: viewer.owner, published: analysis?.published ?? 0 }
    if (!viewer.owner || published) {
        const version = analysis?.published ? await versions().findOne({ session: rid, campaignId: viewer.campaignId, version: analysis.published }) : null
        const list = version ? publishedItems(viewer, version, viewer.owner || r.visibility === "campaign") : []
        // Sem nada publicado para ele, o jogador só fica sabendo de uma sessão que já está compartilhada com ele.
        if (!list.length && !viewer.owner && r.visibility !== "campaign") throw missing()
        if (!version || (!list.length && !viewer.owner)) return { ...base, published: 0, status: "none", items: [], message: ANALYSIS_PLAYER_MESSAGE }
        return { ...base, status: "published", items: list }
    }
    const { settings } = await loadSessionAnalysis()
    const [rows, steps, agent, history, players] = await Promise.all([
        items().find({ session: rid }).sort({ group: 1, order: 1, _id: 1 }).toArray(),
        stages().find({ session: rid }).project<Omit<import("../../models/session-analysis").StageDoc, "output">>({ output: 0 }).toArray(),
        analysisAvailability(settings),
        versions().find({ session: rid, campaignId: viewer.campaignId }).sort({ version: -1 }).toArray(),
        base.published ? playersOf(viewer.campaignId, user) : [],
    ])
    const records = rows.length ? await loadRecords(viewer.campaignId, rid) : []
    const names = sensitiveNames(records)
    const order = (key: string) => STAGE_ORDER.indexOf(stageKindOf(key))
    return {
        ...base,
        status: analysis?.status ?? "none",
        revision: analysis?.revision ?? 0,
        stale: !!analysis?.stale,
        incomplete: !!analysis?.incomplete,
        agent,
        versions: history.map((version) => versionDto(version, base.published, players)),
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
        items: rows.map((item) => masterItem(item, records, names)),
    }
}

/** Jogadores que ainda podem abrir a campanha: vínculo, conta ativa e permissão de jogar. */
async function playersOf(campaignId: string, owner: string): Promise<Viewer[]> {
    const users = (await authorizedUsers(campaignId)).filter((id) => String(id) !== owner)
    const members = await MemberModel.distinct("_id", { campaignId, status: "joined", userId: { $in: users } })
    return members.map((id) => ({ campaignId, memberId: String(id), owner: false }))
}

function versionDto(version: AnalysisVersionDoc, live: number, players: Viewer[]): AnalysisVersion {
    const count = (list: AnalysisVersionDoc["items"]) => {
        const total: ItemCount = {}
        for (const { group } of list) total[group] = (total[group] ?? 0) + 1
        return total
    }
    const seen = version.items.filter((item) => players.some((player) => visible(player, item)))
    return { version: version.version, publishedAt: version.publishedAt, title: version.title, live: version.version === live, items: count(onAir(version).items), ...(version.version === live ? { seen: count(seen) } : {}) }
}

/** Histórico (só o mestre): o que uma versão publicada mostrava, mesmo depois de substituída, retirada do ar ou com a campanha arquivada. */
export async function readVersion(id: string, user: string, rid: string, number: number): Promise<SessionAnalysis> {
    const campaignId = String((await requireReadingOwner(id, user))._id)
    const [r, version] = await Promise.all([sessions().findOne({ _id: rid, instance: deployment("livekit").instance, campaignId, open: false }), versions().findOne({ session: rid, campaignId, version: number })])
    if (!r || !version) throw missing()
    return { recordingId: rid, startedAt: r.startedAt, owner: true, status: "published", published: version.version, items: publishedItems({ campaignId, memberId: "", owner: true }, onAir(version), true) }
}

export type PublishedSession = { recordingId: string; startedAt: number; version: number; publishedAt: number; items: AnalysisItem[] }
/**
 * Versões no ar, da sessão mais recente à mais antiga, só com o que o leitor vê; sessão sem nada para ele não aparece. O
 * que foi aprovado como "Só mestre" não conta como publicado, nem para o mestre.
 */
export async function publishedSessions(viewer: Viewer, ids?: string[]): Promise<PublishedSession[]> {
    const instance = deployment("livekit").instance
    const live = await analyses()
        .find({ instance, campaignId: viewer.campaignId, published: { $gt: 0 }, ...(ids ? { _id: { $in: ids } } : {}) })
        .project<{ _id: string; published: number }>({ published: 1 })
        .toArray()
    if (!live.length) return []
    const [rows, recorded] = await Promise.all([
        versions().find({ _id: { $in: live.map((a) => `${a._id}:${a.published}`) }, campaignId: viewer.campaignId }).toArray(),
        sessions()
            .find({ _id: { $in: live.map((a) => a._id) }, instance, campaignId: viewer.campaignId })
            .project<{ _id: string; startedAt: number; visibility: string }>({ startedAt: 1, visibility: 1 })
            .toArray(),
    ])
    const byId = new Map(recorded.map((r) => [r._id, r]))
    return rows
        .flatMap((version) => {
            const r = byId.get(version.session)
            const list = r ? publishedItems(viewer, onAir(version), viewer.owner || r.visibility === "campaign") : []
            return r && list.length ? [{ recordingId: r._id, startedAt: r.startedAt, version: version.version, publishedAt: version.publishedAt, items: list }] : []
        })
        .sort((a, b) => b.startedAt - a.startedAt)
}

const HOOKS = ["hook", "mystery", "quest"] as const
/** Aba Sessões do diário: sessões publicadas, feitos por jogador e o que ficou em aberto. */
export async function readSessions(id: string, user: string): Promise<SessionsOverview> {
    const viewer = await viewerOf(id, user)
    const list = await publishedSessions(viewer)
    const feats = new Map<string, SessionsOverview["feats"][number]>()
    for (const { recordingId, items } of list)
        for (const item of items)
            if (item.group === "feat")
                for (const member of item.content.members ?? []) {
                    const row = feats.get(member.id) ?? { member, feats: [] }
                    row.feats.push({ recordingId, title: item.content.title ?? "", objective: item.section === "objective" })
                    feats.set(member.id, row)
                }
    const summaryOf = (items: AnalysisItem[]) => items.find((item) => item.group === "recap" && item.section === "summary")?.content
    return {
        owner: viewer.owner,
        sessions: list.map(({ recordingId, startedAt, version, publishedAt, items }) => ({ recordingId, startedAt, version, publishedAt, title: summaryOf(items)?.title ?? "", summary: summaryOf(items)?.text ?? "" })),
        feats: [...feats.values()].sort((a, b) => b.feats.length - a.feats.length || a.member.name.localeCompare(b.member.name, "pt-BR")),
        hooks: list.flatMap(({ recordingId, items }) =>
            items.flatMap((item) => {
                const section = HOOKS.find((s) => item.group === "recap" && s === item.section)
                return section ? [{ recordingId, section, text: item.content.text ?? "" }] : []
            }),
        ),
        ...(viewer.owner ? { drafts: await drafts(viewer.campaignId) } : {}),
    }
}

/** Análises que ainda pedem algo do mestre. */
async function drafts(campaignId: string): Promise<NonNullable<SessionsOverview["drafts"]>> {
    const instance = deployment("livekit").instance
    const all = await analyses().find({ instance, campaignId, status: { $ne: "disabled" } }).toArray()
    const ids = all.map((a) => a._id)
    const [counts, recorded] = await Promise.all([
        items().aggregate<{ _id: string; pending: number }>([{ $match: { session: { $in: ids }, status: "pending" } }, { $group: { _id: "$session", pending: { $sum: 1 } } }]).toArray(),
        sessions().find({ _id: { $in: ids } }).project<{ _id: string; startedAt: number }>({ startedAt: 1 }).toArray(),
    ])
    const pending = new Map(counts.map((c) => [c._id, c.pending]))
    const started = new Map(recorded.map((r) => [r._id, r.startedAt]))
    return all
        .flatMap((a) => (started.has(a._id) && (pending.get(a._id) || a.status !== "review") ? [{ recordingId: a._id, startedAt: started.get(a._id)!, status: a.status, pending: pending.get(a._id) ?? 0 }] : []))
        .sort((a, b) => b.startedAt - a.startedAt)
}
