import { Types } from "mongoose"
import { AcaoAuditoria, recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { decryptSecret, encryptSecret, isEncryptedSecret, isSecretBoxConfigured } from "@/lib/crypto/secretBox"
import { loggerFor } from "@/lib/logger"
import { TIME_TOOL } from "@/features/campaigns/improvisation/chat"
import { OPEX_AUDIT_ENTITY } from "../constants"
import type { OpexConfirmationDto, OpexConfirmationStatus, OpexPart } from "../types"
import { OpexMessage, OpexPendingAction, type IOpexPendingAction } from "@/lib/db/models/Opex"
import { loadSession, opexDb, publishSessionUpdated } from "./sessions"
import { campaignIdOf, reloadScopeActor, userOpexScope, withCampaignContext, type OpexServerScope } from "./scope"
import { compactToolOutput, stringifyForDisplay } from "./tool-runtime"
import { countTimeRequest } from "./time-outcome"
import { OpexToolError, toolErrorMessage, type OpexTimeTurn, type OpexTool, type OpexToolContext } from "./tools/define"
import { findOpexTool, toolNeedsCampaign, toolPermittedFor } from "./tools/registry"

/** Ação pendente expira depois disso (o card some como "Expirada"). */
export const OPEX_ACTION_TTL_MS = 24 * 60 * 60 * 1000

const log = loggerFor({ module: "opex-agent" })

const emptyRefs = (): NonNullable<OpexToolContext["journalRefs"]> => ({ campaigns: new Set(), entries: new Set(), notes: new Set(), recordings: new Set(), analyses: new Set(), blocks: new Set(), knowledge: new Set(), moments: new Set() })

type ActionDoc = IOpexPendingAction & { _id: Types.ObjectId }

/** A entrada carrega segredos? (a ferramenta mascara algum campo ao exibir/registrar). */
function carriesSecrets(tool: OpexTool, input: unknown): boolean {
    if (!tool.redact) return false
    return JSON.stringify(tool.redact(input as never)) !== JSON.stringify(input)
}

/**
 * Entrada da ação pendente: sempre cifrada quando há chave. Sem `INTEGRATIONS_ENCRYPTION_KEY`, só
 * entradas sem segredo ficam em texto puro; com segredo, a confirmação é recusada (fail-closed, como
 * o restante das integrações).
 */
function sealInput(tool: OpexTool, input: unknown): { sealed: ReturnType<typeof encryptSecret> } | { plain: string } {
    const json = JSON.stringify(input ?? null)
    if (isSecretBoxConfigured()) return { sealed: encryptSecret(json) }
    if (carriesSecrets(tool, input)) {
        throw new OpexToolError("Não é possível guardar segredos sem a chave de criptografia (INTEGRATIONS_ENCRYPTION_KEY). Configure a chave no servidor ou informe o segredo direto na tela da integração.")
    }
    return { plain: json }
}

function openInput(stored: unknown): unknown {
    const value = stored as { sealed?: unknown; plain?: string } | null
    if (value && isEncryptedSecret(value.sealed)) return JSON.parse(decryptSecret(value.sealed))
    if (value && typeof value.plain === "string") return JSON.parse(value.plain)
    return null
}

/** O pedido de tempo (DND-176) e a hora do envio seguem com a ação: confirmada, ela atende ao mesmo pedido, no mesmo lugar, e troca as mesmas opções. */
type AskedTime = Pick<OpexTimeTurn, "request" | "startedAt">
const sealTime = ({ request, startedAt }: AskedTime) => {
    const json = JSON.stringify({ request, startedAt })
    return { time: isSecretBoxConfigured() ? { sealed: encryptSecret(json) } : { plain: json } }
}
function openTime(stored: unknown): AskedTime | null {
    try {
        return openInput((stored as { time?: unknown } | null)?.time) as AskedTime | null
    } catch {
        // A entrada foi cifrada com a mesma chave: a execução falha por ela, com a mensagem certa.
        return null
    }
}

export function toConfirmationDto(doc: Pick<ActionDoc, "_id" | "summary" | "status" | "error" | "expiresAt">, now = Date.now()): OpexConfirmationDto {
    const status: OpexConfirmationStatus = doc.status === "pending" && doc.expiresAt.getTime() <= now ? "expired" : doc.status
    return { actionId: doc._id.toString(), summary: doc.summary, status, error: doc.error ?? null }
}

export async function requestConfirmation(sessionId: string, messageId: string, tool: OpexTool, input: unknown, toolCallId: string, context?: OpexToolContext): Promise<OpexConfirmationDto> {
    await opexDb()
    const parsed = tool.input.parse(input)
    const shown = context && (await tool.describeAction?.(parsed, context))
    const summary = shown?.summary ?? tool.summarize?.(parsed) ?? tool.label
    const campaign = context?.scope.kind === "user" ? context.scope.campaign : undefined
    // O card cita a campanha: perdido o acesso a ela, a resposta sai redigida.
    if (campaign && toolNeedsCampaign(tool)) context?.journalRefs?.campaigns.add(campaign.id)
    const doc = await OpexPendingAction.create({
        sessionId: new Types.ObjectId(sessionId),
        messageId: new Types.ObjectId(messageId),
        toolCallId,
        toolName: tool.name,
        campaignId: campaign?.id ?? null,
        memberId: campaign?.memberId ?? null,
        input: { ...sealInput(tool, shown ? shown.input : parsed), ...(tool.name === TIME_TOOL && context?.time ? sealTime(context.time) : {}) },
        summary,
        status: "pending",
        expiresAt: new Date(Date.now() + OPEX_ACTION_TTL_MS),
    })
    return toConfirmationDto(doc)
}

/** Estado atual das confirmações de uma lista de partes (gravação tardia ou decisão no meio do turno). */
export async function refreshConfirmations(parts: OpexPart[]): Promise<OpexPart[]> {
    const ids = parts.flatMap((part) => (part.type === "tool" && part.confirmation ? [part.confirmation.actionId] : []))
    if (!ids.length) return parts
    const docs = await OpexPendingAction.find({ _id: { $in: ids } }).lean<ActionDoc[]>()
    const byId = new Map(docs.map((doc) => [doc._id.toString(), toConfirmationDto(doc)]))
    return parts.map((part) => (part.type === "tool" && part.confirmation && byId.has(part.confirmation.actionId) ? { ...part, confirmation: byId.get(part.confirmation.actionId)! } : part))
}

async function syncMessagePart(action: ActionDoc, output: unknown): Promise<void> {
    if (!action.messageId) return
    const message = await OpexMessage.findById(action.messageId).select({ parts: 1 }).lean<{ parts: OpexPart[] }>()
    if (!message) return
    const confirmation = toConfirmationDto(action)
    const parts = message.parts.map((part) =>
        part.type === "tool" && part.confirmation?.actionId === confirmation.actionId
            ? { ...part, confirmation, state: confirmation.status === "failed" ? ("error" as const) : part.state, output: output === undefined ? part.output : stringifyForDisplay(output) }
            : part,
    )
    await OpexMessage.updateOne({ _id: action.messageId }, { $set: { parts } })
}

/** Escopo para executar: usuário relido do banco (com a marca de simulação) e, na ação de campanha, o vínculo conferido de novo. */
async function executionScopeOf(action: ActionDoc, tool: OpexTool, scope: OpexServerScope, screenCampaignId: string | null): Promise<OpexServerScope> {
    if (scope.kind !== "user") return scope
    const current = userOpexScope(await reloadScopeActor(scope.actor))
    if (!toolNeedsCampaign(tool)) return current
    if (!action.campaignId || action.campaignId !== screenCampaignId) {
        throw new DomainError(409, "Esta ação é de outra campanha: abra a campanha em que ela foi pedida para confirmar. Ela continua pendente.", "OPEX_ACTION_OTHER_CAMPAIGN")
    }
    const next = await withCampaignContext(current, action.campaignId)
    if (next.kind !== "user" || next.campaign?.memberId !== action.memberId || !toolPermittedFor(tool, next)) {
        throw new DomainError(403, "Você não tem mais acesso para executar esta ação nesta campanha.", "OPEX_ACTION_FORBIDDEN")
    }
    return next
}

/**
 * Confirma (executa a ferramenta de verdade) ou cancela a ação pendente. A decisão e o resultado
 * voltam ao agente como uma nova mensagem da sessão, e o turno seguinte começa sozinho. A ação de campanha só executa com a
 * mesma campanha aberta na tela (`screenCampaignId`) e o mesmo vínculo; recusada por isso, ela continua pendente (DND-144).
 */
export async function decideAction(actionId: string, decision: "confirm" | "cancel", actorId: string, scope: OpexServerScope, screenCampaignId: string | null = null): Promise<OpexConfirmationDto> {
    if (!Types.ObjectId.isValid(actionId)) throw new DomainError(404, "Ação não encontrada", "OPEX_ACTION_NOT_FOUND")
    await opexDb()
    const current = await OpexPendingAction.findById(actionId).lean<ActionDoc>()
    if (!current) throw new DomainError(404, "Ação não encontrada", "OPEX_ACTION_NOT_FOUND")
    // A ação só existe para quem enxerga a sessão dona (404 nos demais escopos).
    await loadSession(current.sessionId.toString(), scope)
    const dto = toConfirmationDto(current)
    if (dto.status === "expired") throw new DomainError(409, "A confirmação expirou: peça ao agente para repetir a ação", "OPEX_ACTION_EXPIRED")
    const tool = findOpexTool(current.toolName)
    const campaignTool = Boolean(tool && toolNeedsCampaign(tool))
    // Revalida o usuário (ativo, papel atual) na hora de executar: o papel pode ter mudado depois do card. A recusa da campanha
    // vem antes da trava, para a ação continuar pendente.
    const campaignScope = decision === "confirm" && tool && campaignTool ? await executionScopeOf(current, tool, scope, screenCampaignId) : null
    // Trava: só uma decisão vence.
    const claimed = await OpexPendingAction.findOneAndUpdate(
        { _id: current._id, status: "pending" },
        { $set: { status: decision === "confirm" ? "confirmed" : "cancelled", decidedAt: new Date() } },
        { new: true },
    ).lean<ActionDoc>()
    if (!claimed) throw new DomainError(409, "Esta ação já foi decidida", "OPEX_ACTION_DECIDED")

    const sessionId = claimed.sessionId.toString()
    /** Campanha cuja preparação privada o resumo, o resultado e o erro podem citar. */
    const privateTo = claimed.campaignId && (campaignTool || !tool) ? claimed.campaignId : null
    const journalRefs = privateTo ? { ...emptyRefs(), campaigns: new Set([privateTo]) } : undefined
    const time = claimed.toolName === TIME_TOOL && claimed.campaignId ? openTime(claimed.input) : null
    const countTime = async (outcome: Parameters<typeof countTimeRequest>[2]) => {
        if (time) await countTimeRequest(claimed.campaignId!, time.request?.requestId ?? actionId, outcome, time.startedAt)
    }
    let followUp: string
    let output: unknown
    let final: ActionDoc = claimed
    if (decision === "cancel") {
        followUp = `O usuário CANCELOU a ação "${claimed.summary}" (actionId ${actionId}). Ela não foi executada.`
        await countTime("cancelled")
    } else if (!tool) {
        final = (await OpexPendingAction.findByIdAndUpdate(claimed._id, { $set: { status: "failed", error: "Ferramenta não existe mais" } }, { new: true }).lean<ActionDoc>())!
        followUp = `O usuário confirmou a ação "${claimed.summary}", mas a ferramenta ${claimed.toolName} não existe mais.`
    } else {
        try {
            const executionScope = campaignScope ?? (await executionScopeOf(claimed, tool, scope, screenCampaignId))
            const parsedInput = tool.input.parse(openInput(claimed.input))
            if (!toolPermittedFor(tool, executionScope, parsedInput)) throw new OpexToolError("Esta ação não está disponível para o seu perfil.")
            output = compactToolOutput(await tool.execute(parsedInput, { sessionId, actorId, scope: executionScope, ...(journalRefs ? { journalRefs } : {}), ...(time ? { time: { ...time, outcome: "none" } } : {}) }))
            final = (await OpexPendingAction.findByIdAndUpdate(claimed._id, { $set: { result: JSON.stringify(output ?? null), input: null } }, { new: true }).lean<ActionDoc>())!
            followUp = `O usuário CONFIRMOU a ação "${claimed.summary}" (actionId ${actionId}) e ela foi executada. Resultado: ${JSON.stringify(output)}`
        } catch (error) {
            const message = toolErrorMessage(error)
            final = (await OpexPendingAction.findByIdAndUpdate(claimed._id, { $set: { status: "failed", error: message, input: null } }, { new: true }).lean<ActionDoc>())!
            followUp = `O usuário confirmou a ação "${claimed.summary}" (actionId ${actionId}), mas ela falhou: ${message}`
            await countTime({ thrown: error })
            log.info({ actionId, tool: claimed.toolName, ...(privateTo ? {} : { err: message }) }, "[opex] ação confirmada falhou")
        }
    }
    if (decision === "cancel") await OpexPendingAction.updateOne({ _id: claimed._id }, { $set: { input: null } })

    await syncMessagePart(final, output)
    await recordAudit({
        userId: actorId,
        entidade: OPEX_AUDIT_ENTITY,
        entidadeId: sessionId,
        acao: decision === "confirm" ? AcaoAuditoria.EXECUTAR : AcaoAuditoria.ABORTAR,
        // O resumo e o erro de uma ação de campanha podem citar a preparação privada: quem lê a auditoria não tem vínculo com ela.
        depois: privateTo
            ? { acao: tool?.label ?? claimed.toolName, campanha: privateTo, ferramenta: claimed.toolName, situacao: final.status }
            : { acao: claimed.summary, ferramenta: claimed.toolName, situacao: final.status, erro: final.error ?? undefined },
    })
    const { queueFollowUp } = await import("./runner")
    const display = decision === "cancel" ? `Cancelado: ${claimed.summary}` : final.status === "failed" ? `Confirmado (falhou): ${claimed.summary}` : `Confirmado: ${claimed.summary}`
    await queueFollowUp(sessionId, {
        kind: "confirmation",
        text: followUp,
        display,
        campaignId: claimed.campaignId,
        // Não deu para guardar: o agente tenta de novo pelo mesmo pedido, que a tela continua esperando.
        ...(final.status === "failed" && time?.request ? { time: time.request } : {}),
        ...(journalRefs ? { journalRefs: { campaigns: [...journalRefs.campaigns], entries: [...journalRefs.entries], notes: [...journalRefs.notes], recordings: [...journalRefs.recordings] } } : {}),
        ...(scope.kind === "user" && scope.actor.realUserId ? { realUserId: scope.actor.realUserId } : {}),
    })
    await publishSessionUpdated(sessionId)
    // Sem acesso à campanha (só dá para cancelar), a resposta não repete o que o card já não mostra.
    const visible = !privateTo || Boolean(campaignScope) || Boolean(campaignIdOf(await withCampaignContext(scope, privateTo)))
    return { ...toConfirmationDto(final), ...(visible ? {} : { summary: tool?.label ?? claimed.toolName }) }
}
