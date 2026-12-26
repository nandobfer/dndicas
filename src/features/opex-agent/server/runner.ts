import { isLoopFinished, streamText, type ModelMessage } from "ai"
import { createStepCostMeter, type StepCostMeter } from "@/lib/ai/step-cost"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAiConsumption } from "@/lib/ai/consumption"
import { describeAiError, prepareModel, samplingOptions, type PreparedModel } from "@/lib/ai/stream"
import { aiEndUser } from "@/lib/ai/end-user"
import { loggerFor } from "@/lib/logger"
import { OPEX_ANONYMOUS_CONSUMPTION_ORIGIN, OPEX_CAMPAIGN_CONSUMPTION_ORIGIN, OPEX_CAMPAIGN_TIME_CONSUMPTION_ORIGIN, OPEX_CONSUMPTION_ORIGIN, type OpexProviderId } from "../constants"
import { appDocsInstructions } from "../app-docs"
import { omitOtherCampaigns, redactToolCalls, selectHistory, stripPastReasoning, summaryFromOtherCampaign, withTurnContext } from "../history"
import type { OpexFocusInput } from "../focus"
import type { TimeRequest } from "@/features/campaigns/improvisation/time"
import { closeRunningTools, partsText } from "../live-message"
import type { OpexAgentSettings } from "../schemas"
import type { OpexTimeTurn, OpexTool, OpexToolContext } from "./tools/define"
import type { OpexMessageDto, OpexMessageStatus, OpexPart, OpexSessionStatus, OpexUsageDto } from "../types"
import { refreshConfirmations, requestConfirmation } from "./confirmations"
import { beginTurn, endTurn, enqueueFollowUp, isTurnActive, liveMessageOf, publishLine, takeFollowUp, abortTurn, type OpexFollowUp } from "./hub"
import { hasJournalRefs, type OpexJournalRefs } from "./journal-refs"
import { createOpexDynamicTurn, proxyErrorText, realToolCall, redactCallInput } from "./dynamic-tools"
import { OPEX_META_TOOL_INFO, OPEX_TOOL_EXECUTE } from "../dynamic-tools"
import { cachedInstructions, markLastMessageForCache, usesExplicitPromptCache } from "@nandobfer/integracoes/modules/integrations/ia/ai/prompt-cache"
import { OpexMessage, OpexSession, type IOpexFileRef, type IOpexMessage, type IOpexSession } from "@/lib/db/models/Opex"
import { claimOpexFiles, fileMarkers, resolveFileMarkers } from "./files"
import { loadSession, loadSessionRaw, opexDb, publishSessionUpdated, toMessageDto } from "./sessions"
import { loadOpexSettings, opexAvailability } from "./settings"
import { refreshSessionTitle } from "./titler"
import { memoriesSection } from "@/features/ai/memories-prompt"
import { memoryBlock } from "@/features/ai/server/memory-block"
import { buildToolRuntime, stringifyForDisplay } from "./tool-runtime"
import { assertAnonymousTurnAllowed } from "./rate-limit"
import { actorIdOf, actorNameOf, reloadScopeActor, roleOf, sessionScopeOf, userOpexScope, withCampaignContext, type OpexCampaignScope, type OpexServerScope } from "./scope"
import { anonymousExpiry } from "./sessions"
import { nowContext } from "./tools/context"
import { enabledOpexTools, findOpexTool, toolNeedsCampaign, toolPermittedFor } from "./tools/registry"
import { OpexToolError } from "./tools/define"

const log = loggerFor({ module: "opex-agent" })

/** Campanha em que a pessoa está neste turno (DND-102) ou `null`. */
const campaignOf = (scope: OpexServerScope): OpexCampaignScope | null => (scope.kind === "user" ? (scope.campaign ?? null) : null)
const INTERRUPTED = "Interrompido pelo usuário"

const ROLE_DESCRIPTIONS = {
    admin: "administrador do DnDicas (todas as ferramentas)",
    user: "usuário logado (catálogo, documentação, as próprias fichas e NPCs, arquivos e jobs)",
    anonymous: "visitante sem login (só catálogo e documentação pública; para fichas, NPCs, arquivos e jobs, sugira entrar na conta)",
} as const

/**
 * Estável entre os turnos: o raciocínio assinado e o cache do provedor dependem do prompt de sistema.
 * O papel (visitante, usuário ou administrador) entra no prompt e decide as memórias e as ferramentas.
 */
export function instructionsFor(settings: OpexAgentSettings, scope: OpexServerScope, memories = "", options: { docs?: boolean; tools?: string; campaign?: string } = {}): string {
    const role = roleOf(scope)
    return [
        settings.instructions,
        "",
        `Quem conversa: ${actorNameOf(scope)}, ${ROLE_DESCRIPTIONS[role]}. A data e a hora de cada turno vêm ao fim da mensagem do usuário.`,
        ...(options.docs ? ["", appDocsInstructions(role)] : []),
        memoriesSection(memories),
        ...(options.tools ? ["", options.tools] : []),
        ...(options.campaign ? ["", options.campaign] : []),
    ].join("\n")
}

/** Um pedido digitado direto no chat fica na origem da campanha: ela é definida antes de o modelo responder. */
const consumptionOrigin = (scope: OpexServerScope, time: OpexTimeTurn | null) =>
    scope.kind === "anonymous" ? OPEX_ANONYMOUS_CONSUMPTION_ORIGIN : !scope.campaign ? OPEX_CONSUMPTION_ORIGIN : time?.request ? OPEX_CAMPAIGN_TIME_CONSUMPTION_ORIGIN : OPEX_CAMPAIGN_CONSUMPTION_ORIGIN

/** Ferramentas e política do turno, conforme o papel. */
function toolsForTurn(scope: OpexServerScope, settings: OpexAgentSettings): { tools: OpexTool[]; overrides: Record<string, boolean> } {
    return { tools: enabledOpexTools(settings.disabledTools, roleOf(scope), scope), overrides: settings.confirmationOverrides }
}

function findTool(name: string): OpexTool | undefined {
    return findOpexTool(name)
}

function turnContext(): string {
    const now = nowContext()
    return `Contexto do turno: agora é ${now.local} (${now.timeZone}; ${now.iso}).`
}

const redactInput = (toolName: string, input: unknown) => redactCallInput(toolName, input, findTool)

/** Como a chamada aparece no chat: pela proxy, o card é o da ferramenta real, com a entrada dela. */
function shownCall(toolName: string, input: unknown): { name: string; group: OpexTool["group"] | null; label: string; input: unknown } {
    const call = realToolCall(toolName, input)
    const tool = findTool(call.name)
    const meta = OPEX_META_TOOL_INFO.find((item) => item.name === call.name)
    return { name: call.name, group: tool?.group ?? null, label: tool?.label ?? meta?.label ?? call.name, input: realToolCall(toolName, redactInput(toolName, input)).input }
}

const numberOrNull = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)

/**
 * Reserva a sessão para um turno (atômico: um turno por sessão), grava a mensagem do usuário e
 * dispara o turno em segundo plano — fechar o chat não interrompe.
 */
async function startTurn(sessionId: string, followUp: OpexFollowUp, actorId: string, scope: OpexServerScope, request: { ip?: string | null } = {}): Promise<OpexMessageDto> {
    const settings = (await loadOpexSettings()).settings
    const availability = await opexAvailability(settings)
    if (!availability.available) throw new DomainError(409, availability.reason ?? "O Agente Opex não está disponível", "OPEX_UNAVAILABLE")
    if (scope.kind === "anonymous") {
        if (!settings.anonymous.enabled) throw new DomainError(403, "Faça login para conversar com o Agente Opex.", "OPEX_LOGIN_REQUIRED")
        if ((followUp.fileIds ?? []).length) throw new DomainError(403, "Faça login para enviar arquivos ao Agente Opex.", "OPEX_LOGIN_REQUIRED")
        if (followUp.kind === "message") assertAnonymousTurnAllowed(scope.anonymousId, request.ip ?? null, settings.anonymous)
    }
    await loadSession(sessionId, scope)
    const now = new Date()
    const claimed = await OpexSession.findOneAndUpdate(
        { _id: sessionId, status: { $ne: "running" } },
        { $set: { status: "running", lastError: null, lastMessageAt: now, ...(scope.kind === "anonymous" ? { expiresAt: await anonymousExpiry(now) } : {}), ...(followUp.kind === "message" ? { campaignId: campaignOf(scope)?.id ?? null } : {}) }, $inc: { nextSeq: 2, messageCount: 2 } },
        { new: false },
    ).lean()
    if (!claimed || isTurnActive(sessionId)) {
        if (claimed) await OpexSession.updateOne({ _id: sessionId }, { $inc: { nextSeq: -2, messageCount: -2 } })
        throw new DomainError(409, "O agente ainda está respondendo nesta sessão: aguarde ou pare a resposta", "OPEX_SESSION_BUSY")
    }
    const userId = new Types.ObjectId()
    let files: IOpexFileRef[]
    try {
        files = await claimOpexFiles(sessionId, userId, followUp.fileIds ?? [], settings.files, campaignOf(scope)?.id ?? null)
    } catch (error) {
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: claimed.status, lastError: claimed.lastError }, $inc: { nextSeq: -2, messageCount: -2 } })
        throw error
    }
    const assistantId = new Types.ObjectId()
    const controller = new AbortController()
    const journalRefs: TurnArgs["journalRefs"] = { campaigns: new Set(), entries: new Set(), notes: new Set(), recordings: new Set(), analyses: new Set(), blocks: new Set(), knowledge: new Set(), moments: new Set() }
    beginTurn(sessionId, assistantId.toString(), controller, scope.kind === "user" ? journalRefs : null)

    const text = followUp.display ?? followUp.text
    // A decisão de uma ação cita dados da campanha dela, mesmo que o vínculo tenha caído: a origem é a da ação.
    const origin = followUp.campaignId ?? campaignOf(scope)?.id ?? null
    const content = files.length ? [...(followUp.text ? [{ type: "text", text: followUp.text }] : []), ...fileMarkers(files)] : followUp.text
    const userDoc = await OpexMessage.create({
        _id: userId,
        sessionId: new Types.ObjectId(sessionId),
        seq: claimed.nextSeq,
        role: "user",
        kind: followUp.kind,
        ...(followUp.job ? { job: followUp.job } : {}),
        text,
        files,
        parts: [],
        modelMessages: JSON.stringify([{ role: "user", content }]),
        campaignId: origin,
        ...(followUp.journalRefs ? { journalRefs: followUp.journalRefs } : {}),
        ...(followUp.focus?.length || followUp.time ? { request: { focus: followUp.focus ?? [], time: followUp.time ?? null } } : {}),
        status: "complete",
    })
    await publishSessionUpdated(sessionId)
    const userText = files.length ? `${text}${text ? "\n" : ""}(arquivos: ${files.map((file) => file.name).join(", ")})` : text
    void executeTurn({ sessionId, assistantId, seq: claimed.nextSeq + 1, controller, settings, actorId, scope, userText, jobId: followUp.job?.id ?? null, journalRefs, focus: followUp.focus ?? [], time: timeTurnOf(scope, followUp.time) })
    return toMessageDto(userDoc.toObject() as IOpexMessage & { _id: Types.ObjectId })
}

export async function sendMessage(sessionId: string, input: { text: string; fileIds?: string[]; campaignId?: string | null; focus?: OpexFocusInput; time?: TimeRequest }, actorId: string, scope: OpexServerScope, request: { ip?: string | null } = {}): Promise<OpexMessageDto> {
    await opexDb()
    const current = await withCampaignContext(scope, input.campaignId)
    return startTurn(sessionId, { kind: "message", text: input.text, fileIds: input.fileIds ?? [], focus: input.focus ?? [], time: input.time }, actorId, current, request).catch(async (error: unknown) => {
        // O agente desligado ou ocupado também é uma tentativa que não deu em rascunho.
        if (input.time && campaignOf(current)?.owner) await countTimeAttempt("refused")
        throw error
    })
}

/** O pedido de tempo deste turno (DND-176). Só o mestre da campanha aberta o tem. */
const timeTurnOf = (scope: OpexServerScope, request: TimeRequest | undefined): OpexTimeTurn | null => (campaignOf(scope)?.owner ? { request: request ?? null, startedAt: performance.now(), outcome: "none" } : null)

async function countTimeAttempt(outcome: "refused" | "error" | "cancelled", startedAt?: number): Promise<void> {
    try {
        const { countCampaign } = await import("@/features/campaigns/server/telemetry")
        countCampaign("pacing.improvise", outcome, startedAt === undefined ? undefined : (performance.now() - startedAt) / 1000)
    } catch (error) {
        log.warn({ err: error }, "[opex] falha ao contar o pedido de tempo")
    }
}

/** Mensagem do sistema (decisão de confirmação): roda já ou depois do turno atual. */
export async function queueFollowUp(sessionId: string, followUp: OpexFollowUp): Promise<void> {
    if (isTurnActive(sessionId)) {
        enqueueFollowUp(sessionId, followUp)
        return
    }
    const failJob = (reason: string) => (followUp.job ? settleJobTurn(followUp.job.id, { status: "error", error: reason, pendingConfirmation: false }) : Promise.resolve())
    // O escopo é reconstruído da sessão gravada (nunca do pedido): o usuário tem o cadastro e o papel
    // revalidados no banco antes do turno; o visitante continua visitante.
    const session = await loadSessionRaw(sessionId).catch(() => null)
    if (!session) {
        await failJob("A sessão escolhida para o job foi excluída")
        return
    }
    const scope = await sessionScopeOf(followUp.campaignId === undefined ? session : { ...session, campaignId: followUp.campaignId }, followUp.realUserId).catch((error: unknown) => {
        log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[opex] escopo da sessão não resolve")
        void failJob(error instanceof Error ? error.message : String(error))
        return null
    })
    if (!scope) return
    await startTurn(sessionId, followUp, actorIdOf(scope), scope).catch((error: unknown) => {
        log.warn({ sessionId, err: error instanceof Error ? error.message : error }, "[opex] não foi possível continuar após a confirmação")
        void failJob(error instanceof Error ? error.message : String(error))
    })
}

/**
 * Prompt de um job agendado: roda já ou, com a sessão respondendo, entra na fila e roda quando o
 * turno atual terminar. Erros (agente indisponível, sessão inexistente) sobem para o job.
 */
export async function sendJobMessage(sessionId: string, followUp: OpexFollowUp & { job: { id: string; title: string } }, scope: OpexServerScope): Promise<"started" | "queued"> {
    await opexDb()
    // O job roda sem ninguém na tela: nunca herda a campanha aberta na conversa.
    const queued = { ...followUp, campaignId: null }
    if (isTurnActive(sessionId)) {
        enqueueFollowUp(sessionId, queued)
        return "queued"
    }
    try {
        await startTurn(sessionId, followUp, actorIdOf(scope), scope)
        return "started"
    } catch (error) {
        if (!(error instanceof DomainError) || error.code !== "OPEX_SESSION_BUSY") throw error
        enqueueFollowUp(sessionId, queued)
        return "queued"
    }
}

/** Fim do turno de um job: conclui o job (import tardio: o serviço de jobs depende deste runner). */
async function settleJobTurn(jobId: string, outcome: { status: "complete" | "interrupted" | "error"; error: string | null; pendingConfirmation: boolean }): Promise<void> {
    try {
        const { finishJobTurn } = await import("./jobs")
        await finishJobTurn(jobId, outcome)
    } catch (error) {
        log.error({ err: error, jobId }, "[opex] falha ao concluir o job")
    }
}

export async function interruptSession(sessionId: string, scope: OpexServerScope): Promise<void> {
    await loadSession(sessionId, scope)
    if (!abortTurn(sessionId, INTERRUPTED)) {
        await OpexSession.updateOne({ _id: sessionId, status: "running" }, { $set: { status: "idle" } })
        await publishSessionUpdated(sessionId)
    }
}

interface TurnArgs {
    sessionId: string
    assistantId: Types.ObjectId
    seq: number
    controller: AbortController
    settings: OpexAgentSettings
    actorId: string
    scope: OpexServerScope
    userText: string
    /** Job agendado que disparou o turno. */
    jobId: string | null
    /** Diário da campanha (DND-102): fontes de que a resposta depende (ferramentas do turno + histórico e resumo enviados). */
    journalRefs: OpexJournalRefs
    /** O que estava aberto na tela da campanha. */
    focus: OpexFocusInput
    /** Pedido de tempo do mestre (DND-176); nulo para quem não é o mestre da campanha aberta. */
    time: OpexTimeTurn | null
}

async function loadHistory(sessionId: string, session: Pick<IOpexSession, "summary" | "summaryCampaigns" | "journalRefs" | "anonymousId">, provider: OpexProviderId, scope: OpexServerScope, journalRefs: OpexJournalRefs, focus: OpexFocusInput, time: TimeRequest | null): Promise<ModelMessage[]> {
    const campaignId = campaignOf(scope)?.id ?? null
    const rows = await OpexMessage.find({ sessionId: new Types.ObjectId(sessionId) }).sort({ seq: 1 }).select({ role: 1, modelMessages: 1, journalRefs: 1, campaignId: 1 }).lean<Pick<IOpexMessage, "role" | "modelMessages" | "journalRefs" | "campaignId">[]>()
    // Campanhas não se misturam no que o modelo recebe (DND-144): o que nasceu em outra vira só um aviso.
    let stored: Pick<IOpexMessage, "role" | "modelMessages" | "journalRefs">[] = omitOtherCampaigns(rows, campaignId)
    const foreignSummary = summaryFromOtherCampaign(session, campaignId)
    if ((session.journalRefs && !foreignSummary) || stored.some((item) => item.journalRefs)) {
        // Diário da campanha (DND-102): resposta que depende de fonte que o leitor não vê mais vai ao modelo só com o aviso. As
        // fontes do que o modelo recebe (histórico e resumo) passam a ser também as desta resposta.
        const { inheritJournalRefs, redactJournalHistory } = await import("@/features/campaigns/server/journal/agent-refs")
        stored = await redactJournalHistory(scope, stored, journalRefs)
        if (!foreignSummary) inheritJournalRefs(journalRefs, session.journalRefs)
    }
    const turns = stored.map((item) => ({ role: item.role, modelMessages: parseModelMessages(item.modelMessages) }))
    // Os arquivos entram só nos turnos que couberam no orçamento, no formato que o provedor atual lê.
    const messages = await resolveFileMarkers(stripPastReasoning(selectHistory(turns, foreignSummary ? "" : session.summary).messages), provider)
    // A data e a hora do turno vão só no envio, ao fim da mensagem do usuário, para o prompt de sistema não mudar.
    // O foco da tela (DND-144) vai junto: vale só para este turno.
    const note = campaignId && focus.length ? await (await import("@/features/campaigns/server/improvisation/focus")).focusNote(scope, focus, journalRefs) : null
    const asked = time ? (await import("@/features/campaigns/server/improvisation/time-tool")).requestNote(time) : null
    return withTurnContext(messages, [turnContext(), note, asked].filter(Boolean).join(" ")) as ModelMessage[]
}

function parseModelMessages(json: string): unknown[] {
    try {
        const parsed: unknown = JSON.parse(json)
        return Array.isArray(parsed) ? parsed : []
    } catch {
        return []
    }
}

/** Usuário final do turno (DND-80): o usuário logado ou o visitante anônimo do cookie (`anon:<id>`). */
function turnEndUser(scope: OpexServerScope): string | null {
    return scope.kind === "user" ? aiEndUser({ kind: "user", userId: scope.actor.id }) : aiEndUser({ kind: "anonymous", anonymousId: scope.anonymousId })
}

async function executeTurn(args: TurnArgs): Promise<void> {
    const { sessionId, assistantId, controller, settings, scope } = args
    const endUser = turnEndUser(scope)
    const startedAt = Date.now()
    const main = settings.main
    let prepared: PreparedModel | null = null
    let errorMessage: string | null = null
    let aborted = false
    let usage: OpexUsageDto | null = null
    let meter: StepCostMeter | null = null
    let responseMessages: unknown[] | null = null
    const toolNames: string[] = []

    try {
        const session = await loadSession(sessionId, scope)
        const campaign = campaignOf(scope)
        const history = await loadHistory(sessionId, session, main.provider!, scope, args.journalRefs, args.focus, args.time?.request ?? null)
        const { tools, overrides } = toolsForTurn(scope, settings)
        // O escopo é mutável: a revalidação antes de cada ferramenta troca o usuário pelo atual (papel
        // pode ter mudado no meio do turno). As ferramentas leem sempre `context.scope`.
        const toolContext: OpexToolContext = { sessionId, actorId: args.actorId, signal: controller.signal, scope, journalRefs: args.journalRefs, ...(args.time ? { time: args.time } : {}) }
        const dynamic = settings.toolLoading === "dynamic" ? createOpexDynamicTurn(tools) : null
        const runtime = buildToolRuntime(tools, toolContext, overrides, {
            requestConfirmation: (tool, input, toolCallId) => requestConfirmation(sessionId, assistantId.toString(), tool, input, toolCallId, toolContext),
            authorize: async (tool: OpexTool, input: unknown) => {
                const current = toolContext.scope
                if (current.kind === "user") {
                    const next = await withCampaignContext(userOpexScope(await reloadScopeActor(current.actor)), current.campaign?.id)
                    if (hasJournalRefs(args.journalRefs)) {
                        // Diário da campanha (DND-102): perdida uma fonte do que o modelo já leu, o turno é abortado.
                        const { JOURNAL_SOURCE_LOST, journalRefsLost } = await import("@/features/campaigns/server/journal/agent-refs")
                        if (await journalRefsLost(next, args.journalRefs)) {
                            controller.abort(new Error(JOURNAL_SOURCE_LOST))
                            throw new OpexToolError(JOURNAL_SOURCE_LOST)
                        }
                    }
                    toolContext.scope = next
                    if (toolNeedsCampaign(tool) && !campaignOf(next)) throw new OpexToolError("Você não tem mais acesso a esta campanha.")
                }
                if (!toolPermittedFor(tool, toolContext.scope, input)) throw new OpexToolError("Esta ação não está disponível para o seu perfil.")
            },
        }, dynamic)
        let campaignInstructions: string | undefined
        if (campaign && tools.some((tool) => tool.group === "campaign-journal")) {
            const [{ campaignJournalInstructions }, { CampaignModel }] = await Promise.all([import("@/features/campaigns/server/journal/agent-tools"), import("@/features/campaigns/models")])
            const row = await CampaignModel.findById(campaign.id).select({ name: 1 }).lean()
            campaignInstructions = campaignJournalInstructions(row?.name ?? "Campanha", campaign.owner)
            if (tools.some((tool) => tool.group === "campaign-prep")) {
                const { campaignPrepInstructions } = await import("@/features/campaigns/server/improvisation/agent-tools")
                campaignInstructions += `\n\n${campaignPrepInstructions()}`
            }
        }
        prepared = await prepareModel({
            provider: main.provider!,
            model: main.model!,
            variant: main.variant,
            sessionKey: `opex:${sessionId}`,
            endUser,
            consumption: { origin: consumptionOrigin(scope, args.time), subject: sessionId },
        })
        meter = createStepCostMeter(prepared)
        const result = streamText({
            model: prepared.model,
            instructions: cachedInstructions(
                main.provider,
                instructionsFor(settings, scope, await memoryBlock("opex", roleOf(scope)), { docs: tools.some((tool) => tool.group === "docs"), tools: dynamic?.promptBlock, campaign: campaignInstructions }),
            ) as string,
            messages: history,
            tools: runtime.tools,
            stopWhen: isLoopFinished(),
            ...(usesExplicitPromptCache(main.provider) ? { prepareStep: ({ messages }: { messages: ModelMessage[] }) => ({ messages: markLastMessageForCache(main.provider, messages) }) } : {}),
            abortSignal: controller.signal,
            providerOptions: prepared.providerOptions,
            ...(prepared.reasoning ? { reasoning: prepared.reasoning } : {}),
            ...samplingOptions({ provider: main.provider!, variant: main.variant, temperature: main.temperature, maxOutputTokens: main.maxOutputTokens }),
        })
        for await (const part of result.fullStream) {
            switch (part.type) {
                case "text-delta":
                    if (part.text) publishLine(sessionId, { type: "text-delta", text: part.text })
                    break
                case "reasoning-delta":
                    publishLine(sessionId, { type: "reasoning-delta", text: part.text ?? "" })
                    break
                case "tool-input-start": {
                    // A proxy só revela a ferramenta real quando a entrada chega: o card nasce no `tool-call`.
                    if (part.toolName === OPEX_TOOL_EXECUTE) break
                    const { name, group, label } = shownCall(part.toolName, undefined)
                    publishLine(sessionId, { type: "tool-start", id: part.id, name, group, label })
                    break
                }
                case "tool-call": {
                    const { name, group, label, input } = shownCall(part.toolName, part.input)
                    toolNames.push(label)
                    publishLine(sessionId, { type: "tool-start", id: part.toolCallId, name, group, label })
                    publishLine(sessionId, { type: "tool-input", id: part.toolCallId, input: stringifyForDisplay(input) })
                    break
                }
                case "tool-result": {
                    const confirmation = runtime.confirmations.get(part.toolCallId) ?? null
                    publishLine(sessionId, {
                        type: "tool-end",
                        id: part.toolCallId,
                        state: "done",
                        output: confirmation ? null : stringifyForDisplay(part.output),
                        error: null,
                        confirmation,
                        durationMs: runtime.durations.get(part.toolCallId) ?? null,
                    })
                    break
                }
                case "tool-error":
                    publishLine(sessionId, {
                        type: "tool-end",
                        id: part.toolCallId,
                        state: "error",
                        output: null,
                        error: proxyErrorText(part.toolName, part.toolCallId, runtime.executed) ?? (part.error instanceof Error ? part.error.message : String(part.error)),
                        confirmation: null,
                        durationMs: runtime.durations.get(part.toolCallId) ?? null,
                    })
                    break
                case "error":
                    errorMessage = describeAiError(part.error, { provider: main.provider!, model: main.model! })
                    break
                case "abort":
                    aborted = true
                    break
                case "finish-step": {
                    meter?.add(part.providerMetadata)
                    break
                }
                case "finish":
                    usage = { inputTokens: numberOrNull(part.totalUsage.inputTokens), outputTokens: numberOrNull(part.totalUsage.outputTokens), totalTokens: numberOrNull(part.totalUsage.totalTokens) }
                    if (part.finishReason === "error" && !errorMessage) errorMessage = "O modelo terminou com erro"
                    break
            }
        }
        if (!aborted && !errorMessage) responseMessages = redactToolCalls(await result.responseMessages, redactInput, (name, id) => proxyErrorText(name, id, runtime.executed))
    } catch (error) {
        if (controller.signal.aborted) aborted = true
        else {
            errorMessage = describeAiError(error, { provider: main.provider!, model: main.model! })
            log.warn({ sessionId, provider: main.provider, model: main.model, err: errorMessage }, "[opex] falha no turno")
        }
    } finally {
        await prepared?.dispose().catch(() => undefined)
    }

    await finishTurn(args, { startedAt, errorMessage, aborted, usage, cost: meter?.consumption() ?? null, responseMessages, toolNames })
}

interface TurnOutcome {
    startedAt: number
    errorMessage: string | null
    aborted: boolean
    usage: OpexUsageDto | null
    /** Custo em USD e cobrança informados pelo provedor (OpenCode Go), somados entre os passos, e a chave que respondeu. */
    cost: ReturnType<StepCostMeter["consumption"]> | null
    responseMessages: unknown[] | null
    toolNames: string[]
}

/**
 * Diário da campanha (DND-102): o subagente de título só recebe a resposta se o leitor ainda vê todas as fontes dela; ler a
 * sessão antes limpa o título e o resumo que dependiam de fonte perdida (os dois entram no prompt).
 */
async function journalTitleAllowed(args: TurnArgs): Promise<boolean> {
    try {
        const { journalRefsLost } = await import("@/features/campaigns/server/journal/agent-refs")
        await loadSession(args.sessionId, args.scope)
        return !(await journalRefsLost(args.scope, args.journalRefs))
    } catch {
        return false
    }
}

async function finishTurn(args: TurnArgs, outcome: TurnOutcome): Promise<void> {
    const { sessionId, assistantId, controller, settings, scope } = args
    const status: OpexMessageStatus = outcome.aborted ? "interrupted" : outcome.errorMessage ? "error" : "complete"
    const campaign = campaignOf(scope)
    const reason: unknown = controller.signal.reason
    const error = outcome.aborted ? (reason instanceof Error && hasJournalRefs(args.journalRefs) ? reason.message : INTERRUPTED) : outcome.errorMessage
    let parts: OpexPart[] = liveMessageOf(sessionId)?.parts ?? []
    if (status !== "complete") parts = closeRunningTools(parts, error ?? "Turno encerrado")
    let responseJson = outcome.responseMessages ? JSON.stringify(outcome.responseMessages) : null
    // O link do diário não diz a campanha: vale a do turno ou, fora dela, a única de que a conversa depende.
    const linkCampaign = campaign?.id ?? (args.journalRefs.campaigns.size === 1 ? [...args.journalRefs.campaigns][0]! : null)
    if (campaign || hasJournalRefs(args.journalRefs)) {
        // Diário da campanha (DND-102): link interno para algo invisível ao leitor (id inventado) vira texto puro antes de gravar.
        try {
            const { sanitizeJournalLinks } = await import("@/features/campaigns/server/journal/agent-refs")
            const texts = parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
            const messages: unknown = responseJson ? JSON.parse(responseJson) : null
            const clean = await sanitizeJournalLinks(scope, linkCampaign, [texts, messages], args.journalRefs)
            parts = parts.map((part) => (part.type === "text" ? { ...part, text: clean(part.text) } : part))
            if (messages) responseJson = JSON.stringify(clean(messages))
        } catch (sanitizeError) {
            log.warn({ err: sanitizeError, sessionId }, "[opex] falha ao conferir os links do diário")
            const { withoutJournalLinks } = await import("@/features/campaigns/server/journal/markdown")
            parts = parts.map((part) => (part.type === "text" ? { ...part, text: withoutJournalLinks(part.text) } : part))
            responseJson = null
        }
    }
    const text = partsText(parts)
    const consulted = hasJournalRefs(args.journalRefs)
    const storedRefs = { campaigns: [...args.journalRefs.campaigns], entries: [...args.journalRefs.entries], notes: [...args.journalRefs.notes], recordings: [...args.journalRefs.recordings], analyses: [...args.journalRefs.analyses], blocks: [...args.journalRefs.blocks], knowledge: [...args.journalRefs.knowledge], moments: [...args.journalRefs.moments] }
    let pendingConfirmation = false
    try {
        parts = await refreshConfirmations(parts)
        const fallback = [
            text || "(sem resposta)",
            outcome.toolNames.length ? `\n\n[Ferramentas chamadas neste turno: ${outcome.toolNames.join(", ")}]` : "",
            status === "interrupted" ? "\n\n[Resposta interrompida pelo usuário.]" : status === "error" ? `\n\n[A resposta falhou: ${error}]` : "",
        ].join("")
        await OpexMessage.create({
            _id: assistantId,
            sessionId: new Types.ObjectId(sessionId),
            seq: args.seq,
            role: "assistant",
            kind: "message",
            text,
            parts,
            modelMessages: responseJson ?? JSON.stringify([{ role: "assistant", content: fallback }]),
            status,
            error,
            usage: outcome.usage,
            durationMs: Date.now() - outcome.startedAt,
            model: settings.main.model ? `${settings.main.provider}/${settings.main.model}` : null,
            campaignId: linkCampaign,
            ...(consulted ? { journalRefs: storedRefs } : {}),
        })
        const pending = parts.some((part) => part.type === "tool" && part.confirmation?.status === "pending")
        pendingConfirmation = pending
        const sessionStatus: OpexSessionStatus = status === "error" ? "error" : pending ? "awaiting_confirmation" : "idle"
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: sessionStatus, lastError: status === "error" ? error : null, lastMessageAt: new Date() } })
    } catch (persistError) {
        log.error({ err: persistError, sessionId }, "[opex] falha ao gravar o turno")
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: "error", lastError: "Não foi possível gravar a resposta" } }).catch(() => undefined)
    }
    endTurn(sessionId, controller, { type: "turn-end", messageId: assistantId.toString(), status, error })
    await publishSessionUpdated(sessionId)
    // O rascunho pronto já foi contado ao ser guardado; um que espera a confirmação do mestre será contado então.
    if (args.time && args.time.outcome !== "done" && (args.time.request || args.time.outcome === "tried") && !pendingConfirmation) await countTimeAttempt(status === "interrupted" ? "cancelled" : status === "error" ? "error" : "refused", args.time.startedAt)
    if (args.jobId) await settleJobTurn(args.jobId, { status, error, pendingConfirmation })

    if (outcome.usage && settings.main.provider && settings.main.model) {
        await recordAiConsumption({
            dedupKey: `opex:${assistantId.toString()}`,
            provider: settings.main.provider,
            origin: consumptionOrigin(scope, args.time),
            subject: sessionId,
            model: settings.main.model,
            ...outcome.usage,
            costUsd: outcome.cost?.costUsd ?? null,
            billing: outcome.cost?.billing ?? null,
            apiKeyId: outcome.cost?.apiKeyId ?? null,
        })
    }
    if ((status !== "interrupted" || text) && (!consulted || (await journalTitleAllowed(args)))) {
        await refreshSessionTitle(sessionId, settings, { userText: args.userText, assistantText: text, tools: outcome.toolNames, campaignId: campaign?.id ?? null, ...(consulted ? { journalRefs: storedRefs } : {}) }, turnEndUser(args.scope)).catch((titleError: unknown) =>
            log.warn({ err: titleError, sessionId }, "[opex] falha no subagente de título"),
        )
    }
    const next = takeFollowUp(sessionId)
    if (next) await queueFollowUp(sessionId, next)
}
