import { CampaignModel } from "../../models"
import type { CopyDoc } from "../../models/adventures"
import { isMaster } from "../materials/access"

/** Dono da origem e do destino, com acesso às campanhas, em cada etapa. Uma origem arquivada ainda serve; um destino arquivado, não. */
export async function mayCopy(copy: Pick<CopyDoc, "sourceId" | "targetId" | "ownerId" | "request">): Promise<boolean> {
    if (!(await isMaster(copy.sourceId, copy.ownerId))) return false
    if (copy.request.target.kind === "existing") return isMaster(copy.targetId, copy.ownerId, { status: "active" })
    return !(await CampaignModel.exists({ _id: copy.targetId }))
}
