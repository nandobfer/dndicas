import { randomUUID } from "node:crypto"
import { createStepCostMeter } from "@/lib/ai/step-cost"
import { Types } from "mongoose"
import type { ModelMessage } from "ai"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { User } from "@/features/users/models/user"
import {
    MADDOX_CAMPAIGN_AUDIT_ENTITY,
    MADDOX_INTERVIEW_CONSUMPTION_ORIGIN,
    MADDOX_INTERVIEW_LOCK_MS,
    MADDOX_INTERVIEW_MAX_STEPS,
    MADDOX_INTERVIEW_MESSAGES_MAX,
    MADDOX_INVITE_CLOSED_STATUSES,
    MADDOX_JEV_MODEL,
    MADDOX_MCP_SERVER_NAME,
    MADDOX_SHEET_RIGORS,
    MADDOX_WORLD_CATALOG_RIGORS,
    isMaddoxScriptKind,
    type MaddoxRigorLevel,
    type MaddoxScriptKind,
    type MaddoxSessionPurpose,
} from "../constants"
import { MaddoxCampaignMemberModel, MaddoxCampaignModel, MaddoxCharacterModel, MaddoxInterviewModel, type IMaddoxCampaign, type IMaddoxCampaignMember, type IMaddoxCharacter, type IMaddoxInterview, type IMaddoxInterviewMessage } from "../models"
import type { MaddoxSettings } from "../schemas"
import { resolveInterviewerModel, type MaddoxResolvedModel } from "../model-resolution"
import type { MaddoxAbilityRollsDto, MaddoxAbilityScoresDto, MaddoxHitPointsDto, MaddoxInterviewDto, MaddoxInterviewMessageDto, MaddoxInterviewStateDto, MaddoxInterviewStreamLine } from "../interview-types"
import type { MaddoxInterviewMessageInput } from "../interview-schemas"
import { changed, ensureCharacterDraft, loadMembership } from "./campaigns"
import { notifyInterviewChanged } from "./campaign-realtime"
import { createMarkupFilter } from "../catalog-markup"
import { linkCatalogMentions, mentionsToMarkup } from "./catalog-mentions"
import { finalScores } from "../interview-scores"
import { abilityStatusText, takeInterviewDraft, worldStatusText } from "./interview-tools"
import { worldCatalogOf } from "../world-catalog"
import type { IMaddoxAbilityScoresCard, IMaddoxHitPointsCard } from "../models"
import { getLevelOneHpMax } from "@/features/character-sheets/utils/sheet-rules"
import { hitPointRows, hitPointsTotal } from "../character-build-rules"
import { buildContextOfCampaign, buildStatusText, constitutionModifier } from "./character-build"
import { JEV_PROPOSAL_HINT, buildInterviewInstructions, createMarkerFilter, extractProposal, openingPrompt, transcriptText, type InterviewPromptContext } from "./interview-prompt"

/**
 * Entrevistas do Maddox (Maddox 2) — SOMENTE servidor. A entrevista de cenário é do dono da campanha; a
 * de personagem, de cada membro, depois do cenário pronto. Cada mensagem é gravada em
 * `maddox_interviews`; uma geração por vez (trava `generating`). A camada de IA entra sob demanda.
 */

const log = loggerFor({ module: "maddox", feature: "interviews" })

type CampaignDoc = Omit<IMaddoxCampaign, "invite">
type InterviewDoc = IMaddoxInterview

export interface InterviewSubject {
    campaign: CampaignDoc
    member: IMaddoxCampaignMember
    character: IMaddoxCharacter | null
}

/** `scenario` | `character` da rota; outro valor = 404. */
export function interviewKind(value: string): MaddoxScriptKind {
    if (!isMaddoxScriptKind(value)) throw new DomainError(404, "Entrevista não encontrada", "NOT_FOUND")
    return value
}

const iso = (value: Date | null | undefined) => (value ? new Date(value).toISOString() : null)

export function abilityScoresDto(card: IMaddoxAbilityScoresCard): MaddoxAbilityScoresDto {
    return {
        status: card.status,
        method: card.method ?? null,
        base: card.base ?? null,
        prefill: card.prefill ?? null,
        bonus: card.bonus ?? null,
        final: card.base ? finalScores(card.base, card.bonus?.parts) : null,
        reason: card.reason ?? null,
        submittedAt: iso(card.submittedAt),
    }
}

/** Card de PV com as linhas calculadas (CON final, rolagens gravadas). */
export function hitPointsDto(card: IMaddoxHitPointsCard, doc: Pick<InterviewDoc, "messages" | "build" | "hitPointRolls"> | null): MaddoxHitPointsDto {
    const con = doc ? constitutionModifier(doc) : 0
    const rolls = doc?.hitPointRolls ?? []
    return {
        status: card.status,
        level: card.level,
        hitDie: card.hitDie,
        constitutionModifier: con,
        levelOne: getLevelOneHpMax(card.hitDie, con),
        rows: hitPointRows(card.level, card.hitDie, con, rolls),
        choices: card.choices ?? null,
        total: card.choices ? hitPointsTotal(card.level, card.hitDie, con, card.choices, rolls) : null,
        reason: card.reason ?? null,
        submittedAt: iso(card.submittedAt),
    }
}

function messageDto(message: IMaddoxInterviewMessage, doc: Pick<InterviewDoc, "messages" | "build" | "hitPointRolls"> | null = null): MaddoxInterviewMessageDto {
    return {
        id: message.id,
        role: message.role,
        content: message.content,
        proposal: Boolean(message.proposal),
        error: message.error ?? null,
        ...(message.abilityScores ? { abilityScores: abilityScoresDto(message.abilityScores) } : {}),
        ...(message.hitPoints ? { hitPoints: hitPointsDto(message.hitPoints, doc) } : {}),
        createdAt: new Date(message.createdAt).toISOString(),
    }
}

function abilityRollsDto(doc: InterviewDoc): MaddoxAbilityRollsDto | null {
    const rolls = doc.abilityRolls
    if (!rolls) return null
    return { rolls: rolls.rolls.map((roll) => ({ dice: roll.dice, score: roll.score })), sixth: rolls.sixth ?? null, invalid: Boolean(rolls.invalid) }
}

export function interviewDto(doc: InterviewDoc): MaddoxInterviewDto {
    const lockedAt = doc.generating?.startedAt ? new Date(doc.generating.startedAt).getTime() : 0
    return {
        id: String(doc._id),
        campaignId: String(doc.campaignId),
        kind: doc.kind,
        status: doc.status,
        scriptVersion: doc.scriptVersion,
        // Falas internas (sistema) vão ao modelo, nunca à tela.
        messages: (doc.messages ?? []).filter((message) => !message.internal).map((message) => messageDto(message, doc)),
        generating: Boolean(doc.generating?.token) && Date.now() - lockedAt < MADDOX_INTERVIEW_LOCK_MS,
        abilityRolls: abilityRollsDto(doc),
        ...(doc.opexDraft ? { opexDraft: { ...doc.opexDraft, payload: doc.opexDraft.payload ?? null, guidance: doc.opexDraft.guidance ?? null, error: doc.opexDraft.error ?? null, createdAt: new Date(doc.opexDraft.createdAt).toISOString() } } : {}),
        completedAt: iso(doc.completedAt),
    }
}

const sessionPurpose = (kind: MaddoxScriptKind): Exclude<MaddoxSessionPurpose, "narrator"> => (kind === "scenario" ? "scenario-interview" : "character-interview")

const interviewFilter = (subject: InterviewSubject, kind: MaddoxScriptKind) => ({ campaignId: subject.campaign._id, kind, memberId: kind === "character" ? subject.member._id : null })

/** Campanha, meu registro de membro e (na de personagem) meu personagem, com as regras de acesso. */
export async function loadSubject(campaignId: string, kind: MaddoxScriptKind, userId: string, mode: "read" | "write", options: { createCharacter?: boolean } = {}): Promise<InterviewSubject> {
    const { campaign, member } = await loadMembership(campaignId, userId)
    if (!member) throw new DomainError(404, "Campanha não encontrada", "NOT_FOUND")
    if (kind === "scenario" && campaign.ownerId !== userId) throw new DomainError(403, "Só o dono da campanha faz a entrevista de cenário com o Maddox.", "FORBIDDEN")
    const character = member.characterId ? await MaddoxCharacterModel.findOne({ _id: member.characterId, userId }).lean<IMaddoxCharacter>() : null
    if (mode === "read") return { campaign, member, character }
    if (MADDOX_INVITE_CLOSED_STATUSES.includes(campaign.status)) throw new DomainError(409, "A campanha foi encerrada: as entrevistas não podem mais ser alteradas.", "CAMPAIGN_CLOSED")
    if (kind === "character") {
        if (campaign.scenarioInterview?.status !== "done") throw new DomainError(409, "A entrevista de personagem começa depois que o dono definir o cenário com o Maddox.", "SCENARIO_PENDING")
        // DND-31: o personagem nasce quando a entrevista começa; nome e retrato vêm dela.
        if (!character && options.createCharacter) {
            // Valida o entrevistador antes de criar o personagem: indisponível não deixa esboço órfão.
            await loadInterviewer()
            return { campaign, member, character: await ensureCharacterDraft(campaign, member, userId) }
        }
        if (!character) throw new DomainError(409, "Comece a entrevista do personagem com o Maddox.", "CHARACTER_DRAFT_REQUIRED")
    }
    return { campaign, member, character }
}

/** Minha entrevista (`null` = ainda não começou) e o avatar do Maddox para a conversa. */
export async function getInterview(campaignId: string, kind: MaddoxScriptKind, userId: string): Promise<MaddoxInterviewStateDto> {
    await dbConnect()
    const subject = await loadSubject(campaignId, kind, userId, "read")
    const doc = await MaddoxInterviewModel.findOne(interviewFilter(subject, kind)).lean<InterviewDoc>()
    const { loadMaddoxSettings } = await import("./settings")
    const { settings } = await loadMaddoxSettings()
    return { interview: doc ? interviewDto(doc) : null, maddoxAvatarUrl: settings.avatar.url ?? null }
}

// ── Modelo do entrevistador ────────────────────────────────────────────────────

export type InterviewerModel = MaddoxResolvedModel

/** Bloco do rigor > provedor próprio > "Mesmo do Maddox" no mesmo rigor (DND-32; regra em `model-resolution.ts`). */
export { resolveInterviewerModel }

export async function loadInterviewer(rigor?: MaddoxRigorLevel | null): Promise<{ settings: MaddoxSettings; model: InterviewerModel }> {
    const [{ loadMaddoxSettings }, { availability }] = await Promise.all([import("./settings"), import("@/features/ai/server/settings")])
    const { settings } = await loadMaddoxSettings()
    const model = resolveInterviewerModel(settings, rigor)
    const status = await availability({ enabled: settings.enabled, provider: model?.provider ?? null, model: model?.model ?? null }, '"Agente Maddox"')
    if (!status.available || !model) throw new DomainError(409, status.reason ?? 'O "Agente Maddox" não está disponível. Fale com um administrador.', "MADDOX_UNAVAILABLE")
    return { settings, model }
}

/**
 * Nomes da própria campanha que nunca viram menção do catálogo: o nome da campanha, os personagens da mesa e os
 * jogadores (ex.: a personagem "Lyra" não pode virar o monstro "Lyra").
 */
export async function campaignReservedNames(campaign: Pick<CampaignDoc, "_id" | "name">): Promise<string[]> {
    const [characters, members] = await Promise.all([
        MaddoxCharacterModel.find({ campaignId: campaign._id }).select("name").lean<{ name?: string }[]>(),
        MaddoxCampaignMemberModel.find({ campaignId: campaign._id }).select("userId").lean<{ userId: string }[]>(),
    ])
    const userIds = members.map((member) => member.userId).filter((id) => Types.ObjectId.isValid(id))
    const users = userIds.length ? await User.find({ _id: { $in: userIds } }).select("name username").lean<{ name?: string; username?: string }[]>() : []
    return [campaign.name, ...characters.map((item) => item.name ?? ""), ...users.flatMap((user) => [user.name ?? "", user.username ?? ""])].filter(Boolean)
}

// ── Contexto do roteiro ────────────────────────────────────────────────────────

export async function promptContext(subject: InterviewSubject, kind: MaddoxScriptKind, scriptVersion: number, settings: MaddoxSettings): Promise<InterviewPromptContext> {
    const { getMaddoxScriptVersion, currentMaddoxScript } = await import("./scripts")
    const script = (await getMaddoxScriptVersion(kind, scriptVersion)) ?? (await currentMaddoxScript(kind))
    let otherCharacters: string[] = []
    if (kind === "character") {
        const others = await MaddoxCharacterModel.find({ campaignId: subject.campaign._id, _id: { $ne: subject.character?._id } }).select("name").lean<{ name: string }[]>()
        // Personagem ainda sem nome (DND-31: nasce na entrevista) não entra na lista.
        otherCharacters = others.map((item) => item.name).filter(Boolean)
    }
    const { memoryBlock } = await import("@/features/ai/server/memory-block")
    return {
        kind,
        interviewerInstructions: settings.interviewerInstructions,
        agentMemories: await memoryBlock("maddox"),
        script: { version: script.version, guide: script.guide, topics: script.topics },
        campaign: {
            name: subject.campaign.name,
            rigor: subject.campaign.rigor,
            setting: subject.campaign.setting ?? "",
            openingSituation: subject.campaign.openingSituation ?? "",
            startingLevel: subject.campaign.startingLevel ?? null,
            startingStage: subject.campaign.startingStage ?? "",
            worldCatalog: worldCatalogOf(subject.campaign.worldCatalog),
        },
        character: subject.character ? { name: subject.character.name || null } : null,
        otherCharacters,
    }
}

// ── Trava ──────────────────────────────────────────────────────────────────────

const BUSY = "O Maddox ainda está respondendo. Aguarde a resposta terminar."

async function acquireLock(interviewId: Types.ObjectId): Promise<{ doc: InterviewDoc; token: string }> {
    const token = randomUUID()
    const stale = new Date(Date.now() - MADDOX_INTERVIEW_LOCK_MS)
    const doc = await MaddoxInterviewModel.findOneAndUpdate(
        { _id: interviewId, status: { $ne: "done" }, $or: [{ generating: null }, { "generating.startedAt": { $lt: stale } }] },
        { $set: { generating: { token, startedAt: new Date() } } },
        { new: true },
    ).lean<InterviewDoc>()
    if (!doc) throw new DomainError(409, BUSY, "INTERVIEW_BUSY")
    return { doc, token }
}

async function releaseLock(interviewId: Types.ObjectId, token: string, set: Record<string, unknown> = {}) {
    await MaddoxInterviewModel.updateOne({ _id: interviewId, "generating.token": token }, { $set: { ...set, generating: null } })
}

// ── Turno ──────────────────────────────────────────────────────────────────────

export interface PreparedTurn {
    subject: InterviewSubject
    kind: MaddoxScriptKind
    userId: string
    interview: InterviewDoc
    token: string
    userMessage: IMaddoxInterviewMessage | null
    settings: MaddoxSettings
    model: InterviewerModel
    opencodeSessionId: string | null
    context: InterviewPromptContext
}

/** Entrevista de personagem num grau com ficha: atributos pelo card, com as ferramentas do entrevistador. */
export const usesAbilityCard = (subject: InterviewSubject, kind: MaddoxScriptKind) => kind === "character" && MADDOX_SHEET_RIGORS.includes(subject.campaign.rigor)

/** Entrevista de cenário do Fiel ao D&D (Maddox 8): povos e classes do mundo pelo catálogo, com ferramentas. */
export const usesWorldTools = (subject: InterviewSubject, kind: MaddoxScriptKind) => kind === "scenario" && MADDOX_WORLD_CATALOG_RIGORS.includes(subject.campaign.rigor)

/** O turno recebe as ferramentas do entrevistador (AI SDK ou MCP do Maddox). */
export const usesInterviewTools = (subject: InterviewSubject, kind: MaddoxScriptKind) => usesAbilityCard(subject, kind) || usesWorldTools(subject, kind)

/** Resolve modelo, roteiro e sessão do OpenCode; qualquer falha libera a trava e propaga (erro JSON). */
export async function prepareTurn(subject: InterviewSubject, kind: MaddoxScriptKind, userId: string, interview: InterviewDoc, token: string, userMessage: IMaddoxInterviewMessage | null): Promise<PreparedTurn> {
    try {
        const { settings, model } = await loadInterviewer(subject.campaign.rigor)
        const context = await promptContext(subject, kind, interview.scriptVersion, settings)
        let opencodeSessionId: string | null = null
        if (model.provider === "opencode") {
            // As ferramentas do entrevistador chegam pelo MCP do Maddox: sem ele, o turno não começa (nada é gravado).
            if (usesInterviewTools(subject, kind)) {
                const { ensureMaddoxMcp } = await import("./opencode-mcp")
                await ensureMaddoxMcp(settings)
            }
            const { ensureMaddoxSession } = await import("./opencode-sessions")
            opencodeSessionId = await ensureMaddoxSession({
                campaignId: String(subject.campaign._id),
                purpose: sessionPurpose(kind),
                memberId: String(subject.member._id),
                agent: model.agent,
                model: model.model,
                variant: model.variant,
                title: kind === "scenario" ? `Maddox · cenário · ${subject.campaign.name}` : `Maddox · personagem ${subject.character?.name || "em criação"} · ${subject.campaign.name}`,
            })
        }
        return { subject, kind, userId, interview, token, userMessage, settings, model, opencodeSessionId, context }
    } catch (error) {
        await releaseLock(interview._id, token)
        throw error
    }
}

/** Conversa enviada ao modelo: a abertura como primeira fala do usuário e o histórico sem as falhas. */
export function conversationMessages(kind: MaddoxScriptKind, messages: readonly IMaddoxInterviewMessage[]): ModelMessage[] {
    // As falas internas (ex.: atributos enviados) entram como fala do usuário: o modelo precisa vê-las.
    const history = messages.filter((message) => !message.error && message.content.trim())
    return [{ role: "user", content: openingPrompt(kind) }, ...history.map((message): ModelMessage => (message.role === "user" ? { role: "user", content: message.content } : { role: "assistant", content: mentionsToMarkup(message.content) }))]
}

/** JEV "Fim da entrevista": já há base suficiente para propor a síntese? Falha = não opina. */
async function jevSaysReady(turn: PreparedTurn): Promise<boolean> {
    if (!turn.settings.jev["interview-complete"] || !turn.userMessage) return false
    try {
        const { askJevSystemOne } = await import("@/lib/ai/jev")
        const response = await askJevSystemOne({
            model: MADDOX_JEV_MODEL,
            tracking: { feature: "maddox", subject: String(turn.subject.campaign._id) },
            state: {
                entrevista: turn.kind === "scenario" ? "cenário" : "personagem",
                roteiro: turn.context.script.guide,
                topicos: turn.context.script.topics.filter((topic) => topic.active).map((topic) => topic.text),
                conversa: transcriptText([...turn.interview.messages.filter((message) => !message.error)]),
            },
            questions: {
                ready: {
                    type: "noul",
                    instructions: "A conversa já tem base suficiente, pelos critérios de conclusão do roteiro, para o entrevistador apresentar a síntese e pedir a confirmação?",
                    criteria: { true: "Os tópicos essenciais foram respondidos e não há pendência essencial.", false: "Ainda faltam tópicos essenciais ou há pendência em aberto." },
                },
            },
        })
        const answer = response.answers?.ready
        return answer?.type === "noul" && answer.noul >= 0.5
    } catch (error) {
        log.warn({ err: error instanceof Error ? error.message : String(error) }, "[maddox] JEV indisponível na decisão de fim da entrevista")
        return false
    }
}

type InterviewStreamEvent = { type: "delta"; text: string } | { type: "error"; message: string } | { type: "other" }

/**
 * Turno com as ferramentas de atributos nos provedores diretos (Gemini, Anthropic, OpenAI, DeepSeek): `streamText`
 * da AI SDK com o laço de ferramentas, no mesmo formato de eventos do `streamAi`. Texto de um passo novo depois de
 * ferramentas sai separado por parágrafo.
 */
async function* streamWithInterviewTools(
    request: { provider: InterviewerModel["provider"]; model: string; variant: string | null; temperature: number | null; maxOutputTokens: number | null; instructions: string; messages: ModelMessage[]; sessionKey: string; consumption: { origin: string; subject: string }; endUser: string | null },
    context: { interviewId: Types.ObjectId; lockToken: string },
    kind: MaddoxScriptKind,
): AsyncGenerator<InterviewStreamEvent> {
    const [{ streamText, stepCountIs }, { prepareModel, samplingOptions, describeAiError }, { buildInterviewAiTools }, { recordAiConsumption }] = await Promise.all([
        import("ai"),
        import("@/lib/ai/stream"),
        import("./interview-tools"),
        import("@/lib/ai/consumption"),
    ])
    let prepared: Awaited<ReturnType<typeof prepareModel>>
    try {
        prepared = await prepareModel({ provider: request.provider, model: request.model, variant: request.variant, sessionKey: request.sessionKey, endUser: request.endUser, consumption: request.consumption })
    } catch (error) {
        yield { type: "error", message: describeAiError(error, request) }
        return
    }
    try {
        const result = streamText({
            model: prepared.model,
            instructions: request.instructions,
            messages: request.messages,
            tools: await buildInterviewAiTools(context, kind),
            stopWhen: stepCountIs(MADDOX_INTERVIEW_MAX_STEPS),
            providerOptions: prepared.providerOptions,
            ...(prepared.reasoning ? { reasoning: prepared.reasoning } : {}),
            ...samplingOptions({ provider: request.provider, variant: request.variant, temperature: request.temperature, maxOutputTokens: request.maxOutputTokens }),
        })
        let written = ""
        let stepHasText = false
        const meter = createStepCostMeter(prepared)
        for await (const part of result.fullStream) {
            if (part.type === "start-step") stepHasText = false
            else if (part.type === "finish-step") {
                meter.add(part.providerMetadata)
            }
            else if (part.type === "text-delta" && part.text) {
                if (!stepHasText && written && !written.endsWith("\n")) {
                    written += "\n\n"
                    yield { type: "delta", text: "\n\n" }
                }
                stepHasText = true
                written += part.text
                yield { type: "delta", text: part.text }
            } else if (part.type === "error") {
                yield { type: "error", message: describeAiError(part.error, request) }
            } else if (part.type === "finish") {
                if (part.finishReason === "error") yield { type: "error", message: "O modelo terminou com erro" }
                else {
                    const usage = part.totalUsage
                    const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null)
                    await recordAiConsumption({
                        dedupKey: `maddox-interview:${randomUUID()}`,
                        provider: request.provider,
                        origin: request.consumption.origin,
                        subject: request.consumption.subject,
                        model: request.model,
                        inputTokens: num(usage?.inputTokens),
                        outputTokens: num(usage?.outputTokens),
                        totalTokens: num(usage?.totalTokens),
                        ...meter.consumption(),
                    }).catch((error: unknown) => log.warn({ err: error instanceof Error ? error.message : String(error) }, "[maddox] não foi possível registrar o consumo da entrevista"))
                }
            }
        }
    } catch (error) {
        yield { type: "error", message: describeAiError(error) }
    } finally {
        await prepared.dispose().catch(() => undefined)
    }
}

/**
 * Gera a resposta do Maddox, transmitindo os deltas (sem o marcador) e gravando a mensagem ao fim.
 * Nunca lança: falha do provedor vira uma mensagem com `error` ("Tentar de novo").
 */
export async function runTurn(turn: PreparedTurn, emit: (line: MaddoxInterviewStreamLine) => void): Promise<void> {
    const { interview, token, kind } = turn
    if (turn.userMessage) emit({ type: "user", message: messageDto(turn.userMessage) })
    let text = ""
    let failure: string | null = null
    try {
        const hint = await jevSaysReady(turn)
        const { streamAi } = await import("@/lib/ai/stream")
        const filter = createMarkerFilter()
        // Depois do marcador de proposta: as citações `{{Tipo:Nome}}` saem em negrito (nunca cruas) até gravar.
        const markup = createMarkupFilter()
        const abilities = usesAbilityCard(turn.subject, kind)
        const world = usesWorldTools(turn.subject, kind)
        const withTools = abilities || world
        const viaMcp = withTools && turn.model.provider === "opencode"
        let context = turn.context
        if (world) {
            const { createMaddoxInterviewToken } = await import("./master-turn-token")
            context = {
                ...context,
                world: {
                    status: worldStatusText(interview.world),
                    tools: viaMcp ? { kind: "mcp", server: MADDOX_MCP_SERVER_NAME, token: createMaddoxInterviewToken({ interviewId: String(interview._id), lockToken: token }) } : { kind: "ai-sdk" },
                },
            }
        }
        if (abilities) {
            const { createMaddoxInterviewToken } = await import("./master-turn-token")
            context = {
                ...context,
                build: { status: await buildStatusText(interview, buildContextOfCampaign(turn.subject.campaign)) },
                abilities: {
                    status: abilityStatusText(interview),
                    tools: viaMcp ? { kind: "mcp", server: MADDOX_MCP_SERVER_NAME, token: createMaddoxInterviewToken({ interviewId: String(interview._id), lockToken: token }) } : { kind: "ai-sdk" },
                },
            }
        }
        const instructions = buildInterviewInstructions(context) + (hint ? `\n\n## Orientação deste turno\n${JEV_PROPOSAL_HINT}` : "")
        const request = {
            provider: turn.model.provider,
            model: turn.model.model,
            agent: turn.model.agent,
            variant: turn.model.variant,
            temperature: turn.model.temperature,
            maxOutputTokens: turn.model.maxOutputTokens,
            instructions,
            prompt: openingPrompt(kind),
            messages: conversationMessages(kind, interview.messages),
            opencodeSessionId: turn.opencodeSessionId,
            sessionKey: `maddox-interview:${String(interview._id)}`,
            title: `Maddox · entrevista · ${turn.subject.campaign.name}`,
            consumption: { origin: MADDOX_INTERVIEW_CONSUMPTION_ORIGIN, subject: String(turn.subject.campaign._id) },
            // DND-80: o usuário entrevistado (dono no cenário, membro no personagem).
            endUser: (await import("./ai-end-user")).maddoxEndUser(turn.subject.campaign, turn.userId),
        }
        const source = withTools && !viaMcp ? streamWithInterviewTools(request, { interviewId: interview._id, lockToken: token }, kind) : streamAi(request)
        for await (const event of source) {
            if (event.type === "delta") {
                text += event.text
                const visible = markup.push(filter.push(event.text))
                if (visible) emit({ type: "delta", text: visible })
            } else if (event.type === "error") {
                failure = event.message
            }
        }
        const rest = markup.push(filter.flush()) + markup.flush()
        if (rest && !failure) emit({ type: "delta", text: rest })
    } catch (error) {
        failure = error instanceof Error ? error.message : String(error)
    }

    const { content: raw, proposal } = extractProposal(text)
    const content = raw && !failure ? await linkCatalogMentions(raw, { reserved: await campaignReservedNames(turn.subject.campaign) }) : raw
    if (!failure && !content) failure = "O Maddox não respondeu. Tente de novo."
    // Card pedido nesta fala (ferramentas): só existe se a fala for gravada.
    const draft = takeInterviewDraft(token)
    if (failure && (draft?.card || draft?.resetRolls || draft?.hitPoints)) log.info({ campaignId: String(turn.subject.campaign._id) }, "[maddox] card pedido descartado: a geração falhou")
    const card: IMaddoxAbilityScoresCard | null =
        !failure && draft?.card ? { status: "pending", method: null, base: null, prefill: draft.card.prefill, bonus: draft.card.bonus, reason: draft.card.reason, submittedAt: null } : null
    const hitPoints: IMaddoxHitPointsCard | null =
        !failure && draft?.hitPoints ? { status: "pending", level: draft.hitPoints.level, hitDie: draft.hitPoints.hitDie, choices: null, reason: draft.hitPoints.reason, submittedAt: null } : null
    const message: IMaddoxInterviewMessage = {
        id: randomUUID(),
        role: "maddox",
        content: failure ? "" : content,
        proposal: !failure && proposal,
        error: failure,
        ...(card ? { abilityScores: card } : {}),
        ...(hitPoints ? { hitPoints } : {}),
        createdAt: new Date(),
    }
    const status = message.proposal ? "proposed" : "in-progress"
    const resetRolls = !failure && Boolean(draft?.resetRolls)
    try {
        if (card) {
            // Reaberto: o card enviado anterior fica como histórico ("Reaberto abaixo").
            await MaddoxInterviewModel.updateOne(
                { _id: interview._id, "generating.token": token },
                { $set: { "messages.$[old].abilityScores.status": "superseded" } },
                { arrayFilters: [{ "old.abilityScores.status": { $in: ["submitted", "pending"] } }] },
            )
        }
        if (hitPoints) {
            // Card de PV reaberto: o anterior fica como histórico.
            await MaddoxInterviewModel.updateOne(
                { _id: interview._id, "generating.token": token },
                { $set: { "messages.$[old].hitPoints.status": "superseded" } },
                { arrayFilters: [{ "old.hitPoints.status": { $in: ["submitted", "pending"] } }] },
            )
        }
        await MaddoxInterviewModel.updateOne({ _id: interview._id, "generating.token": token }, { $push: { messages: message }, $set: { status, generating: null, ...(resetRolls ? { abilityRolls: null } : {}) } })
        if (!failure && kind === "scenario") {
            // Só avisa a mesa quando a situação do cenário muda (proposta feita ou desfeita).
            const moved = await MaddoxCampaignModel.updateOne({ _id: turn.subject.campaign._id, "scenarioInterview.status": { $nin: ["done", status] } }, { $set: { "scenarioInterview.status": status } })
            if (moved.modifiedCount > 0) await changed(turn.subject.campaign._id)
        }
        const saved = await MaddoxInterviewModel.findById(interview._id).lean<InterviewDoc>()
        await notifyInterviewChanged(String(turn.subject.campaign._id), kind, turn.userId)
        if (failure) {
            log.warn({ campaignId: String(turn.subject.campaign._id), kind, err: failure }, "[maddox] falha ao gerar a resposta da entrevista")
            emit({ type: "error", message: failure, ...(saved ? { interview: interviewDto(saved) } : {}) })
        } else if (saved) {
            emit({ type: "done", message: messageDto(message, saved), interview: interviewDto(saved) })
        }
    } catch (error) {
        await releaseLock(interview._id, token).catch(() => undefined)
        log.error({ err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao gravar a resposta da entrevista")
        emit({ type: "error", message: "Não foi possível gravar a resposta do Maddox. Tente de novo." })
    }
}

// ── Operações ──────────────────────────────────────────────────────────────────

const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && (error as { code?: number }).code === 11000

/**
 * Começa (ou retoma) a entrevista. Na primeira vez grava a versão do roteiro, muda a campanha para
 * "Em entrevista" (cenário, travando o rigor) ou a entrevista do personagem para "em andamento" e
 * prepara a abertura do Maddox. `turn: null` = já começou e nada precisa ser gerado agora.
 */
export async function startInterview(campaignId: string, kind: MaddoxScriptKind, userId: string): Promise<{ interview: MaddoxInterviewDto; turn: PreparedTurn | null }> {
    await dbConnect()
    const subject = await loadSubject(campaignId, kind, userId, "write", { createCharacter: true })
    let doc = await MaddoxInterviewModel.findOne(interviewFilter(subject, kind)).lean<InterviewDoc>()
    if (!doc) {
        if (kind === "scenario" && !["lobby", "interview"].includes(subject.campaign.status)) throw new DomainError(409, "A entrevista de cenário só acontece antes do início da campanha.", "SCENARIO_LOCKED")
        // Valida a disponibilidade antes de gravar qualquer coisa.
        await loadInterviewer(subject.campaign.rigor)
        const { currentMaddoxScript } = await import("./scripts")
        const pinned = kind === "scenario" ? subject.campaign.scriptVersions?.scenario : subject.campaign.scriptVersions?.character
        const scriptVersion = pinned ?? (await currentMaddoxScript(kind)).version
        try {
            doc = (await MaddoxInterviewModel.create({ ...interviewFilter(subject, kind), userId, characterId: subject.character?._id ?? null, scriptVersion, status: "in-progress" })).toObject() as InterviewDoc
        } catch (error) {
            if (!isDuplicateKey(error)) throw error
            doc = await MaddoxInterviewModel.findOne(interviewFilter(subject, kind)).lean<InterviewDoc>()
            if (!doc) throw error
            return { interview: interviewDto(doc), turn: null }
        }
        if (kind === "scenario") {
            await MaddoxCampaignModel.updateOne(
                { _id: subject.campaign._id },
                { $set: { status: "interview", "scenarioInterview.status": "in-progress", "scriptVersions.scenario": scriptVersion } },
            )
        } else {
            await MaddoxCharacterModel.updateOne({ _id: subject.character!._id }, { $set: { "interview.status": "in-progress", "interview.scriptVersion": scriptVersion } })
            await MaddoxCampaignModel.updateOne({ _id: subject.campaign._id, "scriptVersions.character": null }, { $set: { "scriptVersions.character": scriptVersion } }, { timestamps: false })
        }
        await recordAudit({
            userId,
            entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY,
            entidadeId: String(subject.campaign._id),
            acao: AcaoAuditoria.ATUALIZAR,
            depois: { interview: kind === "scenario" ? "cenário iniciado" : `personagem iniciado: ${subject.character?.name || "nome a combinar"}`, scriptVersion, rigor: subject.campaign.rigor },
        })
        await changed(subject.campaign._id)
    }
    if (doc.status === "done" || doc.messages.some((message) => message.role === "maddox" && !message.error)) return { interview: interviewDto(doc), turn: null }
    const { doc: locked, token } = await acquireLock(doc._id)
    const cleaned = { ...locked, messages: locked.messages.filter((message) => !message.error) }
    await MaddoxInterviewModel.updateOne({ _id: locked._id }, { $set: { messages: cleaned.messages } })
    return { interview: interviewDto(cleaned), turn: await prepareTurn(subject, kind, userId, cleaned, token, null) }
}

export async function existingInterview(subject: InterviewSubject, kind: MaddoxScriptKind): Promise<InterviewDoc> {
    if (kind === "scenario" && subject.campaign.scenarioInterview.status === "done") throw new DomainError(409, "Esta entrevista já foi concluída.", "INTERVIEW_DONE")
    const doc = await MaddoxInterviewModel.findOne(interviewFilter(subject, kind)).lean<InterviewDoc>()
    if (!doc) throw new DomainError(404, "A entrevista ainda não começou.", "INTERVIEW_NOT_STARTED")
    if (doc.status === "done") throw new DomainError(409, "Esta entrevista já foi concluída.", "INTERVIEW_DONE")
    return doc
}

/** Grava a resposta do usuário e prepara a resposta do Maddox. Uma nova mensagem desfaz a proposta pendente. */
export async function sendInterviewMessage(campaignId: string, kind: MaddoxScriptKind, input: MaddoxInterviewMessageInput, userId: string): Promise<PreparedTurn> {
    await dbConnect()
    const subject = await loadSubject(campaignId, kind, userId, "write")
    const doc = await existingInterview(subject, kind)
    if (doc.messages.length >= MADDOX_INTERVIEW_MESSAGES_MAX) throw new DomainError(409, "A entrevista chegou ao limite de mensagens. Peça ao Maddox a síntese e conclua.", "INTERVIEW_TOO_LONG")
    const { doc: locked, token } = await acquireLock(doc._id)
    const userMessage: IMaddoxInterviewMessage = { id: randomUUID(), role: "user", content: input.content, proposal: false, error: null, createdAt: new Date() }
    // Proposta anterior deixa de valer: a pessoa pediu ajustes.
    const messages = [...locked.messages.filter((message) => !message.error).map((message) => ({ ...message, proposal: false })), userMessage]
    // Prepara (entrevistador, roteiro, sessão do OpenCode) ANTES de gravar: se falhar, a trava é liberada e
    // a conversa fica intacta (sem mensagem órfã nem proposta desfeita).
    const turn = await prepareTurn(subject, kind, userId, { ...locked, messages, status: "in-progress" }, token, userMessage)
    try {
        const saved = await MaddoxInterviewModel.updateOne({ _id: locked._id, "generating.token": token, status: { $ne: "done" } }, { $set: { messages, status: "in-progress" } })
        if (!saved.matchedCount) throw new DomainError(409, "A entrevista mudou. Recarregue a página.", "INTERVIEW_CONFLICT")
    } catch (error) {
        await releaseLock(locked._id, token).catch(() => undefined)
        throw error
    }
    if (kind === "scenario" && locked.status === "proposed") {
        await MaddoxCampaignModel.updateOne({ _id: subject.campaign._id, "scenarioInterview.status": { $ne: "done" } }, { $set: { "scenarioInterview.status": "in-progress" } })
        await changed(subject.campaign._id)
    }
    return turn
}

/** Gera de novo a última resposta do Maddox que falhou. */
export async function retryInterviewTurn(campaignId: string, kind: MaddoxScriptKind, userId: string): Promise<PreparedTurn> {
    await dbConnect()
    const subject = await loadSubject(campaignId, kind, userId, "write")
    const doc = await existingInterview(subject, kind)
    const { doc: locked, token } = await acquireLock(doc._id)
    const last = locked.messages[locked.messages.length - 1]
    if (!last || last.role !== "maddox" || !last.error) {
        await releaseLock(locked._id, token)
        throw new DomainError(409, "Não há resposta com falha para tentar de novo.", "NOTHING_TO_RETRY")
    }
    const messages = locked.messages.filter((message) => !message.error)
    await MaddoxInterviewModel.updateOne({ _id: locked._id, "generating.token": token }, { $set: { messages } })
    return prepareTurn(subject, kind, userId, { ...locked, messages }, token, null)
}

export { acquireLock as acquireInterviewLock, releaseLock as releaseInterviewLock }
