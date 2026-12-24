import { Types } from "mongoose"
import { getActor, type Actor } from "@/features/auth/server/actor"
import { User } from "@/features/users/models/user"
import { DomainError } from "@/lib/api/route"
import { opexOwnerKey, type OpexOwnerKey } from "@/lib/pusher/channel-names"
import type { IOpexSession } from "@/lib/db/models/Opex"
import type { OpexRole } from "../scope"
import { ensureAnonymousId } from "./anonymous"

/**
 * Escopo do Agente Opex no servidor (SOMENTE servidor): usuário logado (admin ou comum) ou
 * visitante anônimo (cookie assinado).
 *
 * O escopo **não** é confiado a partir do cliente: o usuário é revalidado no banco (ativo, papel
 * atual) a cada turno, a cada ferramenta e na confirmação. A sessão guarda só `userId` ou
 * `anonymousId`, nunca o ator pronto.
 */
export type OpexServerScope = { kind: "user"; actor: Actor; campaign?: OpexCampaignScope } | { kind: "anonymous"; anonymousId: string }

/**
 * Campanha em que a pessoa está no momento do turno (lobby, mesa ou diário; DND-102). Libera as ferramentas do grupo
 * `campaign-journal`, que só leem o que ela vê, e, para o mestre, as de `campaign-prep` (DND-144). O vínculo e as permissões são revalidados a cada turno e ferramenta.
 */
export interface OpexCampaignScope {
    id: string
    memberId: string
    owner: boolean
}

/** Id da campanha aberta no escopo ou `null`. */
export const campaignIdOf = (scope: OpexServerScope): string | null => (scope.kind === "user" ? (scope.campaign?.id ?? null) : null)

export const userOpexScope = (actor: Actor, campaign?: OpexCampaignScope): OpexServerScope => (campaign ? { kind: "user", actor, campaign } : { kind: "user", actor })

export const anonymousOpexScope = (anonymousId: string): OpexServerScope => ({ kind: "anonymous", anonymousId })

/** Escopo da requisição atual: o usuário logado ou o visitante (cria o cookie anônimo se faltar). */
export async function requestOpexScope(): Promise<OpexServerScope> {
    const actor = await getActor()
    if (actor) return userOpexScope(actor)
    return anonymousOpexScope(await ensureAnonymousId())
}

export function roleOf(scope: OpexServerScope): OpexRole {
    return scope.kind === "anonymous" ? "anonymous" : scope.actor.role
}

/** Id usado na auditoria: o do usuário ou `anon:{id}` para visitantes. */
export function actorIdOf(scope: OpexServerScope): string {
    return scope.kind === "user" ? scope.actor.id : `anon:${scope.anonymousId}`
}

export function actorNameOf(scope: OpexServerScope): string {
    return scope.kind === "user" ? scope.actor.name : "Visitante"
}

export function ownerKeyOf(scope: OpexServerScope): OpexOwnerKey {
    return scope.kind === "user" ? opexOwnerKey({ userId: scope.actor.id }) : opexOwnerKey({ anonymousId: scope.anonymousId })
}

/** Filtro das sessões visíveis no escopo. */
export function sessionFilterOf(scope: OpexServerScope): Record<string, unknown> {
    return scope.kind === "user" ? { userId: scope.actor.id, anonymousId: null } : { anonymousId: scope.anonymousId, userId: null }
}

/**
 * Acrescenta ao escopo a campanha informada pela tela (ou gravada na sessão). O id do cliente nunca basta: sem vínculo,
 * sem a permissão ou numa simulação de outro usuário, o turno segue como conversa comum, sem as ferramentas do diário.
 */
export async function withCampaignContext(scope: OpexServerScope, campaignId: string | null | undefined): Promise<OpexServerScope> {
    if (scope.kind !== "user" || !campaignId) return scope
    const { campaignJournalScope } = await import("@/features/campaigns/server/journal/agent-scope")
    return campaignJournalScope(campaignId, scope.actor).catch((error: unknown) => {
        if (error instanceof DomainError) return userOpexScope(scope.actor)
        throw error
    })
}

/** Usuário do escopo relido do banco, sem perder a marca de simulação do Perfix. */
export async function reloadScopeActor(actor: Actor): Promise<Actor> {
    return { ...(await loadActor(actor.id)), ...(actor.realUserId ? { realUserId: actor.realUserId } : {}) }
}

/** Usuário revalidado no banco (ativo e não excluído), com o papel atual. */
export async function loadActor(userId: string): Promise<Actor> {
    if (!Types.ObjectId.isValid(userId)) throw new DomainError(403, "O usuário foi desativado ou removido", "OPEX_ACTOR_INVALID")
    const user = await User.findOne({ _id: userId, deleted: { $ne: true }, status: "active" }).select("name username").lean<{ _id: unknown; name?: string; username: string }>()
    if (!user) throw new DomainError(403, "O usuário foi desativado ou removido", "OPEX_ACTOR_INVALID")
    const { resolveAccess } = await import("@/features/perfix/server/access")
    const access = await resolveAccess(userId)
    return { id: String(user._id), name: user.name?.trim() || user.username, role: access.effective.has("*") || access.effective.has("admin.access") ? "admin" : "user", permissions: [...access.effective] }
}

/** Reconstrói o escopo de uma sessão gravada (follow-ups, confirmações e jobs), revalidando o usuário. */
export async function sessionScopeOf(session: Pick<IOpexSession, "userId" | "anonymousId" | "campaignId">, realUserId?: string): Promise<OpexServerScope> {
    if (session.userId) return withCampaignContext(userOpexScope({ ...(await loadActor(session.userId)), ...(realUserId ? { realUserId } : {}) }), session.campaignId)
    if (session.anonymousId) return anonymousOpexScope(session.anonymousId)
    throw new DomainError(404, "Sessão sem dono", "OPEX_SESSION_NOT_FOUND")
}
