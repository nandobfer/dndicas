import { recordAudit } from "@/lib/db"
import type { AcaoAuditoriaTipo } from "@/lib/audit/record"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import type { AtlasVisibility } from "../../atlas/schema"
import { MemberModel } from "../../models"
import { AtlasNodes } from "../../models/atlas"
import { JournalEntries } from "../../models/journal"
import { MapVersions } from "../../models/maps"
import { publicOf } from "../journal/visibility"
import { authorizedUsers } from "../table-realtime"

/** Um item que mudou: quem o vê e a entrada que ele mostra. */
export interface AtlasAudience {
    visibility: AtlasVisibility
    entryId: string | null
}

/**
 * O atlas mudou (DND-140). O evento leva só a campanha: vai ao mestre e a quem de fato vê algum dos itens. Uma mudança no que está
 * oculto não dá sinal a ninguém. `within`: os itens estão no mapa deste lugar, e só contam para quem o vê.
 */
export async function notifyAtlas(campaignId: string, ownerId: string, audience: readonly AtlasAudience[] = [], within?: string) {
    try {
        const shared = audience.filter(({ visibility }) => visibility.mode !== "master")
        const users = new Set([ownerId])
        if (shared.length) {
            const ids = shared.flatMap(({ entryId }) => entryId ?? [])
            const [members, rows, places] = await Promise.all([
                MemberModel.find({ campaignId, status: "joined", role: "player" }).select("userId").lean(),
                JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: ids } }).select({ visibility: 1, "publication.version": 1 }).lean(),
                within ? AtlasNodes.find({ campaignId, $or: [{ _id: within }, { entryId: { $in: ids } }] }).select("visibility entryId").lean() : [],
            ])
            const container = places.find((place) => String(place._id) === within)
            const own = new Map(places.map((place) => [place.entryId, place.visibility]))
            const entries = new Map(rows.map((row) => [String(row._id), row]))
            const sees = ({ mode, memberIds }: AtlasVisibility, memberId: string) => mode === "party" || (mode === "members" && memberIds.includes(memberId))
            for (const member of members) {
                const id = String(member._id)
                const affected = shared.some(({ visibility, entryId }) => {
                    if (!sees(visibility, id) || (container && !sees(container.visibility, id))) return false
                    if (entryId && own.has(entryId) && !sees(own.get(entryId)!, id)) return false
                    const entry = entryId ? entries.get(entryId) : null
                    return !entryId || (!!entry && !!publicOf(entry) && sees(entry.visibility, id))
                })
                if (affected) users.add(member.userId)
            }
        }
        const allowed = (await authorizedUsers(campaignId)).filter((id) => users.has(id))
        if (allowed.length) await publishToChannels(allowed.map(campaignsUserChannel), CAMPAIGN_EVENTS.atlas, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do atlas da campanha")
    }
}

/** A marca de uma imagem de mapa mudou: quem a recebia no atlas deixa de receber, ou passa a receber. */
export async function notifyAtlasImage(campaignId: string, ownerId: string, assetId: string) {
    try {
        const versions = await MapVersions.find({ campaignId, assetId }).select("_id").lean()
        const nodes = await AtlasNodes.find({ campaignId, playerVersionId: { $in: versions.map((row) => String(row._id)) } }).select("visibility entryId").lean()
        if (nodes.length) await notifyAtlas(campaignId, ownerId, nodes)
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do atlas da campanha")
    }
}

/** Só ids e ações: nomes, textos e coordenadas nunca entram. */
export async function auditAtlas(userId: string, entidade: "LugarAtlas" | "MarcaAtlas" | "ViagemAtlas", entidadeId: string, acao: AcaoAuditoriaTipo, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade, entidadeId, acao, depois })
    } catch {
        logger.warn({ entidadeId }, "Falha na auditoria do atlas da campanha")
    }
}
