import type { ClientSession, QueryFilter } from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import type { CampaignKind } from "../../adventures/constants"
import type { JournalEntryDoc, JournalNoteDoc } from "../../models/journal"
import { sessions } from "../../models/recordings"
import { requireCampaignMember } from "../access"

/**
 * Regra única de leitura do diário das campanhas (DND-102). Toda leitura (listas, detalhe, busca, contagens, cronologia,
 * galeria, anexos, relações, links internos e as ferramentas do agente) monta a consulta com estes filtros: o que o leitor
 * não pode ver nunca sai do banco.
 */

export interface JournalViewer {
    campaignId: string
    userId: string
    memberId: string
    owner: boolean
    ownerId: string
    name: string
    status: "active" | "archived"
    /** Uma aventura (DND-146) é só preparação: `requirePlayable` recusa jogar nela. */
    kind?: CampaignKind | null
    /** O mestre olha pela visão deste jogador (`view-as.ts`). */
    inspected?: true
}

export async function loadViewer(campaignId: string, userId: string, session: ClientSession | null = null): Promise<JournalViewer> {
    const { campaign, member } = await requireCampaignMember(campaignId, userId, session)
    return {
        campaignId: String(campaign._id),
        userId,
        memberId: String(member._id),
        owner: campaign.ownerId === userId && member.role === "owner",
        ownerId: campaign.ownerId,
        name: campaign.name,
        status: campaign.status as "active" | "archived",
        kind: campaign.kind as CampaignKind | null | undefined,
    }
}

/** Mestre: tudo que não foi excluído. Jogador: só o que "Quem vê" libera para o grupo ou para ele. */
export function journalVisibilityFilter(viewer: Pick<JournalViewer, "campaignId" | "memberId" | "owner">): QueryFilter<JournalEntryDoc> {
    if (viewer.owner) return { campaignId: viewer.campaignId, deletedAt: null }
    return {
        campaignId: viewer.campaignId,
        deletedAt: null,
        publication: { $ne: null },
        $or: [{ "visibility.mode": "party" }, { "visibility.mode": "members", "visibility.memberIds": viewer.memberId }],
    }
}

/** Notas: as do próprio leitor; o mestre também lê (sem editar) as compartilhadas com ele, e só essas quando olha pela visão do jogador. */
export function noteVisibilityFilter(viewer: Pick<JournalViewer, "campaignId" | "memberId" | "owner" | "inspected">): QueryFilter<JournalNoteDoc> {
    if (viewer.owner) return { campaignId: viewer.campaignId, $or: [{ memberId: viewer.memberId }, { sharedWithMaster: true }] }
    return { campaignId: viewer.campaignId, memberId: viewer.memberId, ...(viewer.inspected ? { sharedWithMaster: true } : {}) }
}

/** A cópia que algum jogador lê hoje. A que sobrou numa entrada "Só mestre" (de antes da DND-153) não conta. */
export const publicOf = (doc: Pick<JournalEntryDoc, "publication" | "visibility">) => (doc.visibility.mode === "master" ? null : doc.publication)
/** Os jogadores ainda leem o texto anterior: salvar a entrada resolve. */
export const isPending = (doc: Pick<JournalEntryDoc, "publication" | "visibility" | "dirty">) => Boolean(doc.dirty && publicOf(doc))

/** Conteúdo que o leitor recebe: o texto do mestre para ele, a cópia pública para o jogador. */
export const contentOf = (doc: Pick<JournalEntryDoc, "draft" | "publication">, viewer: Pick<JournalViewer, "owner">) => (viewer.owner ? doc.draft : doc.publication)

/** Tipo da entrada para o leitor: o do texto do mestre para ele, o da cópia pública para o jogador. */
export const kindOf = (doc: Pick<JournalEntryDoc, "kind" | "publication">, viewer: Pick<JournalViewer, "owner">) => (viewer.owner ? doc.kind : (doc.publication?.kind ?? doc.kind))
export const kindField = (viewer: Pick<JournalViewer, "owner">) => (viewer.owner ? "kind" : "publication.kind")

/** Mais recentes primeiro. O jogador ordena pela última mudança no que ele lê: editar um segredo não reordena a lista dele. */
export const recentSort = (viewer: Pick<JournalViewer, "owner">): Record<string, -1> => (viewer.owner ? { updatedAt: -1, _id: -1 } : { "publication.publishedAt": -1, _id: -1 })

/** Sessões gravadas que o leitor pode abrir (o mesmo critério de `recordings/queries.ts → read()`). */
export function recordingFilter(viewer: Pick<JournalViewer, "campaignId" | "owner">) {
    return { instance: deployment("livekit").instance, campaignId: viewer.campaignId, open: false, ...(viewer.owner ? {} : { visibility: "campaign" as const }) }
}

export async function visibleRecordings(viewer: Pick<JournalViewer, "campaignId" | "owner">, ids: string[]): Promise<Map<string, { startedAt: number }>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const rows = await sessions()
        .find({ ...recordingFilter(viewer), _id: { $in: unique } }, { projection: { _id: 1, startedAt: 1 } })
        .toArray()
    return new Map(rows.map((row) => [row._id, { startedAt: row.startedAt }]))
}
