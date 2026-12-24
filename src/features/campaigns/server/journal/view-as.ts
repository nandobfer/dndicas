import mongoose from "mongoose"
import { DomainError } from "@/lib/api/route"
import { MemberModel } from "../../models"
import { authorizedUsers } from "../table-realtime"

/**
 * "Ver como jogador" (DND-140, DND-142): a mesma leitura que essa pessoa faria, pelo Diário, pelas Sessões e pelo Atlas. Só o dono pode
 * pedir, e só para ler. Quem perdeu a conta ou a permissão de jogar não lê mais nada, e a visão dele também fecha. Das notas, entram apenas as que ela compartilhou com o mestre (`inspected`).
 */
export async function viewAs<V extends { campaignId: string; memberId: string; owner: boolean }>(viewer: V, memberId: string | null): Promise<V> {
    if (memberId === null) return viewer
    if (!viewer.owner) throw new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY")
    const member = mongoose.isObjectIdOrHexString(memberId) ? await MemberModel.findOne({ _id: memberId, campaignId: viewer.campaignId, status: "joined", role: "player" }).select("userId").lean() : null
    if (!member) throw new DomainError(404, "Este participante não está mais na campanha.", "NOT_FOUND")
    if (!(await authorizedUsers(viewer.campaignId)).includes(member.userId)) throw new DomainError(404, "Este jogador não tem mais acesso à campanha.", "NOT_FOUND")
    return { ...viewer, owner: false, memberId: String(member._id), userId: member.userId, inspected: true }
}

/** Nada se escreve pela visão de outra pessoa. */
export function requireOwnView(method: string, memberId: string | null): void {
    if (method !== "GET" && memberId !== null) throw new DomainError(400, "Saia da visão do jogador para fazer alterações.", "READ_ONLY_VIEW")
}
