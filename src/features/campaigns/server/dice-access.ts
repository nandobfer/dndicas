import type { ClientSession, QueryFilter } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { Destination, Visibility } from "../dice/schema"
import { MemberModel } from "../models"
import type { RecordRoll } from "../models/dice-rolls"

/** `owner` é o dono validado da campanha; o curinga administrativo não o concede. */
export type RollReader = { memberId: string; owner: boolean }

/** Rolagens que a mesa inteira vê. Registros sem o campo são anteriores à DND-104. */
export const publicRolls: QueryFilter<RecordRoll> = { visibility: { $in: ["public", null] } }

/** Regra única de leitura, aplicada na consulta antes de paginar. Um valor desconhecido é negado. */
export function readableRolls({ memberId, owner }: RollReader): QueryFilter<RecordRoll> {
    return owner ? {} : { $or: [publicRolls, { visibility: "private", readers: memberId }] }
}
/** A mesma regra para a entrega ao vivo. */
export function canReadRoll(row: Pick<RecordRoll, "visibility" | "readers">, { memberId, owner }: RollReader) {
    if (owner || row.visibility == null || row.visibility === "public") return true
    return row.visibility === "private" && !!row.readers?.includes(memberId)
}

const refused = (message: string) => new DomainError(400, message, "INVALID_DESTINATION")
/** Confere o destino pedido com o papel atual de quem rola e devolve quem pode ler o registro. */
export async function resolveDestination(
    campaignId: string,
    { memberId, owner }: RollReader,
    to: Destination | undefined,
    session: ClientSession,
): Promise<{ visibility: Visibility; readers?: string[] }> {
    if (!to) return { visibility: "public" }
    if (to.visibility === "secret") {
        if (!owner) throw refused("Somente o mestre pode rolar em segredo.")
        return { visibility: "secret" }
    }
    if (!owner) {
        if (to.member) throw refused("A rolagem privada do jogador vai somente para o mestre.")
        return { visibility: "private", readers: [memberId] }
    }
    const target = to.member && (await MemberModel.exists({ _id: to.member, campaignId, status: "joined", role: "player" }).session(session))
    if (!target) throw refused("Escolha um jogador da campanha para a rolagem privada.")
    return { visibility: "private", readers: [String(target._id)] }
}
