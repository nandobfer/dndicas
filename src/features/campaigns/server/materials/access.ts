import { DomainError } from "@/lib/api/route"
import { requireActiveCampaign } from "../access"
import { ownerOnly } from "../journal/entries"
import { loadViewer, type JournalViewer } from "../journal/visibility"
import { authorizedUsers } from "../table-realtime"
import { CampaignModel } from "../../models"

/** O mestre da campanha: vínculo ativo e propriedade. O `*` do Perfix não dá acesso aos materiais. */
export type Master = Pick<JournalViewer, "campaignId" | "userId" | "status" | "kind">

export async function loadMaster(campaignId: string, userId: string): Promise<Master> {
    const viewer = await loadViewer(campaignId, userId)
    if (!viewer.owner) throw ownerOnly()
    return viewer
}
export function requireWritable(master: Master) {
    requireActiveCampaign(master.status)
}
export const materialMissing = () => new DomainError(404, "Material não encontrado.", "MATERIAL_NOT_FOUND")
export const stale = () => new DomainError(409, "O material mudou em outra janela. Recarregue e tente de novo.", "REVISION_CONFLICT")

/** Conferência fora de uma requisição: a pessoa ainda é dona da campanha, com vínculo ativo e permissão para jogar. */
export async function isMaster(campaignId: string, userId: string, filter: { status?: "active" } = {}): Promise<boolean> {
    const campaign = await CampaignModel.findOne({ _id: campaignId, ownerId: userId, ...filter }).select("_id").lean()
    return !!campaign && (await authorizedUsers(campaignId)).includes(userId)
}
/** Antes de cada chamada paga: além do acesso, a campanha segue ativa. */
export const mayRead = (campaignId: string, userId: string) => isMaster(campaignId, userId, { status: "active" })
