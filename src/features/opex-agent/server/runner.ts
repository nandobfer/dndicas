import { isLoopFinished, streamText, type ModelMessage } from "ai"
import { createStepCostMeter, type StepCostMeter } from "@/lib/ai/step-cost"
import { Types } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAiConsumption } from "@/lib/ai/consumption"
import { describeAiError, prepareModel, samplingOptions, type PreparedModel } from "@/lib/ai/stream"
import { aiEndUser } from "@/lib/ai/end-user"
import { loggerFor } from "@/lib/logger"
import { OPEX_ANONYMOUS_CONSUMPTION_ORIGIN, OPEX_CAMPAIGN_CONSUMPTION_ORIGIN, OPEX_CONSUMPTION_ORIGIN, type OpexProviderId } from "../constants"
import { appDocsInstructions } from "../app-docs"
import { redactToolCalls, selectHistory, stripPastReasoning, withTurnContext } from "../history"
import { closeRunningTools, partsText } from "../live-message"
import type { OpexAgentSettings } from "../schemas"
import type { OpexTool, OpexToolContext } from "./tools/define"
import type { OpexMessageDto, OpexMessageStatus, OpexPart, OpexSessionStatus, OpexUsageDto } from "../types"
import { refreshConfirmations, requestConfirmation } from "./confirmations"
import { beginTurn, endTurn, enqueueFollowUp, isTurnActive, liveMessageOf, publishLine, takeFollowUp, abortTurn, type OpexFollowUp, type OpexJournalRefs } from "./hub"
import { OpexMessage, OpexSession, type IOpexFileRef, type IOpexMessage, type IOpexSession } from "@/lib/db/models/Opex"
import { claimOpexFiles, fileMarkers, resolveFileMarkers } from "./files"
import { loadSession, loadSessionRaw, opexDb, publishSessionUpdated, toMessageDto } from "./sessions"
import { loadOpexSettings, opexAvailability } from "./settings"
import { refreshSessionTitle } from "./titler"
import { memoriesSection } from "@/features/ai/memories-prompt"
import { memoryBlock } from "@/features/ai/server/memory-block"
import { buildToolRuntime, stringifyForDisplay } from "./tool-runtime"
import { assertAnonymousTurnAllowed } from "./rate-limit"
import { actorIdOf, actorNameOf, loadActor, roleOf, sessionScopeOf, userOpexScope, type OpexCampaignScope, type OpexServerScope } from "./scope"
import { anonymousExpiry } from "./sessions"
import { nowContext } from "./tools/context"
import { enabledOpexTools, findOpexTool, toolPermittedFor } from "./tools/registry"
import { OpexToolError } from "./tools/define"

const log = loggerFor({ module: "opex-agent" })

/** Campanha do escopo (agente do diário, DND-102) ou `null` no Agente Opex global. */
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
export function instructionsFor(settings: OpexAgentSettings, scope: OpexServerScope, memories = "", options: { docs?: boolean; campaign?: string } = {}): string {
    const role = roleOf(scope)
    if (options.campaign !== undefined) {
        // Agente do diário (DND-102): sem memórias nem documentação técnica; só a consulta à campanha.
        return [settings.instructions, "", `Quem conversa: ${actorNameOf(scope)}. A data e a hora de cada turno vêm ao fim da mensagem do usuário.`, "", options.campaign].join("\n")
    }
    return [
        settings.instructions,
        "",
        `Quem conversa: ${actorNameOf(scope)}, ${ROLE_DESCRIPTIONS[role]}. A data e a hora de cada turno vêm ao fim da mensagem do usuário.`,
        ...(options.docs ? ["", appDocsInstructions(role)] : []),
        memoriesSection(memories),
    ].join("\n")
}

const consumptionOrigin = (scope: OpexServerScope) => (scope.kind === "anonymous" ? OPEX_ANONYMOUS_CONSUMPTION_ORIGIN : scope.campaign ? OPEX_CAMPAIGN_CONSUMPTION_ORIGIN : OPEX_CONSUMPTION_ORIGIN)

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

const redactInput = (toolName: string, input: unknown) => {
    const tool = findTool(toolName)
    if (!tool?.redact) return input
    const parsed = tool.input.safeParse(input)
    return parsed.success ? tool.redact(parsed.data) : input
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
        { $set: { status: "running", lastError: null, lastMessageAt: now, ...(scope.kind === "anonymous" ? { expiresAt: await anonymousExpiry(now) } : {}) }, $inc: { nextSeq: 2, messageCount: 2 } },
        { new: false },
    ).lean()
    if (!claimed || isTurnActive(sessionId)) {
        if (claimed) await OpexSession.updateOne({ _id: sessionId }, { $inc: { nextSeq: -2, messageCount: -2 } })
        throw new DomainError(409, "O agente ainda está respondendo nesta sessão: aguarde ou pare a resposta", "OPEX_SESSION_BUSY")
    }
    const userId = new Types.ObjectId()
    let files: IOpexFileRef[]
    try {
        files = await claimOpexFiles(sessionId, userId, followUp.fileIds ?? [], settings.files)
    } catch (error) {
        await OpexSession.updateOne({ _id: sessionId }, { $set: { status: claimed.status, lastError: claimed.lastError }, $inc: { nextSeq: -2, messageCount: -2 } })
        throw error
    }
    const assistantId = new Types.ObjectId()
    const controller = new AbortController()
    const journalRefs: TurnArgs["journalRefs"] = { entries: new Set(), notes: new Set(), recordings: new Set(), analyses: new Set() }
    beginTurn(sessionId, assistantId.toString(), controller, campaignOf(scope) ? journalRefs : null)

    const text = followUp.display ?? followUp.text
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
        status: "complete",
    })
    await publishSessionUpdated(sessionId)
    const userText = files.length ? `${text}${text ? "\n" : ""}(arquivos: ${files.map((file) => file.name).join(", ")})` : text
    void executeTurn({ sessionId, assistantId, seq: claimed.nextSeq + 1, controller, settings, actorId, scope, userText, jobId: followUp.job?.id ?? null, journalRefs })
    return toMessageDto(userDoc.toObject() as IOpexMessage & { _id: Types.ObjectId })
}

export async function sendMessage(sessionId: string, input: { text: string; fileIds?: string[] }, actorId: string, scope: OpexServerScope, request: { ip?: string | null } = {}): Promise<OpexMessageDto> {
    await opexDb()
    return startTurn(sessionId, { kind: "message", text: input.text, fileIds: input.fileIds ?? [] }, actorId, scope, request)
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
    const scope = await sessionScopeOf(session).catch((error: unknown) => {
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
    if (isTurnActive(sessionId)) {
        enqueueFollowUp(sessionId, followUp)
        return "queued"
    }
    try {
        await startTurn(sessionId, followUp, actorIdOf(scope), scope)
        return "started"
    } catch (error) {
        if (!(error instanceof DomainError) || error.code !== "OPEX_SESSION_BUSY") throw error
        enqueueFollowUp(sessionId, followUp)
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
    /** Agente do diário (DND-102): fontes de que a resposta depende (ferramentas do turno + histórico e resumo enviados). */
    journalRefs: OpexJournalRefs
}

async function loadHistory(sessionId: string, session: Pick<IOpexSession, "summary" | "journalRefs">, provider: OpexProviderId, scope: OpexServerScope, journalRefs: OpexJournalRefs): Promise<ModelMessage[]> {
    let stored: Pick<IOpexMessage, "role" | "modelMessages">[] = await OpexMessage.find({ sessionId: new Types.ObjectId(sessionId) }).sort({ seq: 1 }).select({ role: 1, modelMessages: 1, journalRefs: 1 }).lean<Pick<IOpexMessage, "role" | "modelMessages" | "journalRefs">[]>()
    if (campaignOf(scope)) {
        // Agente do diário (DND-102): resposta que depende de fonte que o leitor não vê mais vai ao modelo só com o aviso. As
        // fontes do que o modelo recebe (histórico e resumo) passam a ser também as desta resposta.
        const { inheritJournalRefs, redactJournalHistory } = await import("@/features/campaigns/server/journal/agent-refs")
        stored = await redactJournalHistory(scope, stored, journalRefs)
        inheritJournalRefs(journalRefs, session.journalRefs)
    }
    const turns = stored.map((item) => ({ role: item.role, modelMessages: parseModelMessages(item.modelMessages) }))
    // Os arquivos entram só nos turnos que couberam no orçamento, no formato que o provedor atual lê.
    const messages = await resolveFileMarkers(stripPastReasoning(selectHistory(turns, session.summary).messages), provider)
    // A data e a hora do turno vão só no envio, ao fim da mensagem do usuário, para o prompt de sistema não mudar.
    return withTurnContext(messages, turnContext()) as ModelMessage[]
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
        const history = await loadHistory(sessionId, session, main.provider!, scope, args.journalRefs)
        const { tools, overrides } = toolsForTurn(scope, settings)
        // O escopo é mutável: a revalidação antes de cada ferramenta troca o usuário pelo atual (papel
        // pode ter mudado no meio do turno). As ferramentas leem sempre `context.scope`.
        const toolContext: OpexToolContext = { sessionId, actorId: args.actorId, signal: controller.signal, scope, ...(campaign ? { journalRefs: args.journalRefs } : {}) }
        const runtime = buildToolRuntime(tools, toolContext, overrides, {
            requestConfirmation: (tool, input, toolCallId) => requestConfirmation(sessionId, assistantId.toString(), tool, input, toolCallId),
            authorize: async (tool: OpexTool, input: unknown) => {
                const current = toolContext.scope
                if (current.kind === "user" && current.campaign) {
                    // Agente do diário (DND-102): permissões e vínculo revalidados; perdeu o acesso = turno abortado.
                    const { campaignJournalScope, sameCampaignScope } = await import("@/features/campaigns/server/journal/agent-scope")
                    const next = await campaignJournalScope(current.campaign.id, await loadActor(current.actor.id)).catch(() => null)
                    if (!next || !sameCampaignScope(current, next)) {
                        controller.abort(INTERRUPTED)
                        throw new OpexToolError("Você não tem mais acesso a esta campanha.")
                    }
                    const { JOURNAL_SOURCE_LOST, journalRefsLost } = await import("@/features/campaigns/server/journal/agent-refs")
                    if (await journalRefsLost(next, args.journalRefs)) {
                        controller.abort(new Error(JOURNAL_SOURCE_LOST))
                        throw new OpexToolError(JOURNAL_SOURCE_LOST)
                    }
                    toolContext.scope = next
                } else if (current.kind === "user") toolContext.scope = userOpexScope(await loadActor(current.actor.id))
                if (!toolPermittedFor(tool, toolContext.scope, input)) throw new OpexToolError("Esta ação não está disponível para o seu perfil.")
            },
        })
        let campaignInstructions: string | undefined
        if (campaign) {
            const [{ campaignJournalInstructions }, { CampaignModel }] = await Promise.all([import("@/features/campaigns/server/journal/agent-tools"), import("@/features/campaigns/models")])
            const row = await CampaignModel.findById(campaign.id).select({ name: 1 }).lean()
            campaignInstructions = campaignJournalInstructions(row?.name ?? "Campanha", campaign.owner)
        }
        prepared = await prepareModel({
            provider: main.provider!,
            model: main.model!,
            variant: main.variant,
            sessionKey: `opex:${sessionId}`,
            endUser,
            consumption: { origin: consumptionOrigin(scope), subject: sessionId },
        })
        meter = createStepCostMeter(prepared)
        const result = streamText({
            model: prepared.model,
            instructions: campaign ? instructionsFor(settings, scope, "", { campaign: campaignInstructions }) : instructionsFor(settings, scope, await memoryBlock("opex", roleOf(scope)), { docs: tools.some((tool) => tool.group === "docs") }),
            messages: history,
            tools: runtime.tools,
            stopWhen: isLoopFinished(),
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
                    const tool = findTool(part.toolName)
                    publishLine(sessionId, { type: "tool-start", id: part.id, name: part.toolName, group: tool?.group ?? null, label: tool?.label ?? part.toolName })
                    break
                }
                case "tool-call": {
                    const tool = findTool(part.toolName)
                    toolNames.push(tool?.label ?? part.toolName)
                    publishLine(sessionId, { type: "tool-start", id: part.toolCallId, name: part.toolName, group: tool?.group ?? null, label: tool?.label ?? part.toolName })
                    publishLine(sessionId, { type: "tool-input", id: part.toolCallId, input: stringifyForDisplay(redactInput(part.toolName, part.input)) })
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
                        error: part.error instanceof Error ? part.error.message : String(part.error),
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
        if (!aborted && !errorMessage) responseMessages = redactToolCalls(await result.responseMessages, (name, input) => redactInput(name, input))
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
 * Agente do diário (DND-102): o subagente de título só recebe a resposta se o leitor ainda vê todas as fontes dela; ler a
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
    const error = outcome.aborted ? (campaign && reason instanceof Error ? reason.message : INTERRUPTED) : outcome.errorMessage
    let parts: OpexPart[] = liveMessageOf(sessionId)?.parts ?? []
    if (status !== "complete") parts = closeRunningTools(parts, error ?? "Turno encerrado")
    let responseJson = outcome.responseMessages ? JSON.stringify(outcome.responseMessages) : null
    if (campaign) {
        // Agente do diário (DND-102): link interno para algo invisível ao leitor (id inventado) vira texto puro antes de gravar.
        try {
            const { sanitizeJournalLinks } = await import("@/features/campaigns/server/journal/agent-refs")
            const texts = parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
            const messages: unknown = responseJson ? JSON.parse(responseJson) : null
            const clean = await sanitizeJournalLinks(scope, [texts, messages], args.journalRefs)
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
    const storedRefs = { entries: [...args.journalRefs.entries], notes: [...args.journalRefs.notes], recordings: [...args.journalRefs.recordings], analyses: [...args.journalRefs.analyses] }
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
            ...(campaign ? { journalRefs: storedRefs } : {}),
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
    if (args.jobId) await settleJobTurn(args.jobId, { status, error, pendingConfirmation })

    if (outcome.usage && settings.main.provider && settings.main.model) {
        await recordAiConsumption({
            dedupKey: `opex:${assistantId.toString()}`,
            provider: settings.main.provider,
            origin: consumptionOrigin(scope),
            subject: sessionId,
            model: settings.main.model,
            ...outcome.usage,
            costUsd: outcome.cost?.costUsd ?? null,
            billing: outcome.cost?.billing ?? null,
            apiKeyId: outcome.cost?.apiKeyId ?? null,
        })
    }
    if ((status !== "interrupted" || text) && (!campaign || (await journalTitleAllowed(args)))) {
        await refreshSessionTitle(sessionId, settings, { userText: args.userText, assistantText: text, tools: outcome.toolNames, ...(campaign ? { journalRefs: storedRefs } : {}) }, turnEndUser(args.scope)).catch((titleError: unknown) =>
            log.warn({ err: titleError, sessionId }, "[opex] falha no subagente de título"),
        )
    }
    const next = takeFollowUp(sessionId)
    if (next) await queueFollowUp(sessionId, next)
}
