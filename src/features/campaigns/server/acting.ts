import type { ClientSession } from "mongoose"
import { Characters, Npcs } from "../models/preparation"
import { Tokens } from "../models/tokens"
import { visible } from "../tokens/permissions"
import type { Token } from "../tokens/schema"
import { userLabels } from "./dto"

/** Nome exibido quando o mestre age sem um token público selecionado. */
export const MASTER_ACTOR_NAME = "mestre"

type Scope = { campaignId: string; sceneId: string }
type Actor = { memberId: string; userId: string; owner: boolean }

/** Nome do token em nome do qual o participante pode agir, ou `undefined` quando ele não vale. */
async function tokenName(scope: Scope, actor: Actor, tokenId: string, session: ClientSession | null) {
    const token = (
        await Tokens.findOne({ ...scope, id: tokenId })
            .session(session)
            .lean()
    )?.live as Token | null | undefined
    // A visão dinâmica não filtra o nome: só o token público dá nome à ação.
    if (!token || !visible(token) || !token.name?.trim()) return
    if (actor.owner) return token.name.trim()
    if (token.kind === "character") {
        const char = await Characters.findOne({ campaignId: scope.campaignId, _id: token.characterId, active: true })
            .select("memberId")
            .session(session)
            .lean()
        // Mesma regra de `characterAccess` (server/characters.ts) para quem não é o mestre.
        return char && char.memberId === actor.memberId ? token.name.trim() : undefined
    }
    if (token.kind === "npc") {
        const npc = await Npcs.findOne({ campaignId: scope.campaignId, _id: token.npcId, active: true })
            .select("controllerMemberId permissions")
            .session(session)
            .lean()
        // Mesma regra de `npcAccess(...).move` (server/npcs.ts) para quem não é o mestre. Travar o token
        // não tira o controle delegado: só a permissão de mover conta.
        return npc && npc.controllerMemberId === actor.memberId && npc.permissions?.move ? token.name.trim() : undefined
    }
}

/** Nome do personagem do jogador: o token próprio na cena, o personagem ativo mais antigo ou a conta. */
async function ownName(scope: Scope, actor: Actor, session: ClientSession | null) {
    const chars = await Characters.find({ campaignId: scope.campaignId, memberId: actor.memberId, active: true })
        .select("sheet.name createdAt")
        .sort({ createdAt: 1, _id: 1 })
        .session(session)
        .lean()
    if (chars.length) {
        const ids = chars.map((c) => String(c._id))
        const placed = await Tokens.find({ ...scope, "live.kind": "character", "live.characterId": { $in: ids } })
            .session(session)
            .lean()
        const tokens = placed.map((r) => r.live as Token | null).filter((t): t is Token => !!t && visible(t) && !!t.name?.trim())
        for (const id of ids) {
            const token = tokens.find((t) => t.kind === "character" && t.characterId === id)
            if (token) return token.name.trim()
        }
        const named = chars.find((c) => c.sheet?.name?.trim())
        if (named) return named.sheet.name.trim()
    }
    // Identidades sem conta (id que não é ObjectId) caem no rótulo genérico em vez de derrubar a ação.
    const labels = await userLabels([actor.userId]).catch(() => new Map<string, { name: string }>())
    return labels.get(actor.userId)?.name ?? "Usuário"
}

/**
 * Resolve o nome exibido de uma ação da mesa. O cliente só indica o token (`as`); o nome
 * sai sempre daqui, conferido com as permissões de quem age no momento da ação.
 */
export async function resolveActing(scope: Scope, actor: Actor, tokenId?: string | null, session: ClientSession | null = null) {
    const named = tokenId ? await tokenName(scope, actor, tokenId, session) : undefined
    if (named) return named
    return actor.owner ? MASTER_ACTOR_NAME : ownName(scope, actor, session)
}
