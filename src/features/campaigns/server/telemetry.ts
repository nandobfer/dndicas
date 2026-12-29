import mongoose from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { MOVE_BLOCKED } from "../barriers/blocked"
import { STORY_CHOICES, type StoryChoice } from "../conclusion/constants"
import { CAMPAIGN_FORMATS, type CampaignFormat } from "../format/constants"
import { countedOutcomes } from "../models/counted-outcomes"
import { admissionProof, admittedUser } from "./admission-proof"
import {
    CAMPAIGN_AI_AREAS,
    CAMPAIGN_AI_ORIGINS,
    CAMPAIGN_ENCOUNTER_BUCKETS,
    CAMPAIGN_FORMAT_CHANGES,
    CAMPAIGN_LEFT_CHARACTERS,
    CAMPAIGN_READINESS_ENDS,
    CAMPAIGN_READY_BUCKETS,
    CAMPAIGN_PACE_BUCKETS,
    CAMPAIGN_PACE_RECOVERIES,
    CAMPAIGN_RECOVERIES,
    CAMPAIGN_ROOM_CLOSES,
    CAMPAIGN_SERVER_OPERATIONS,
    CAMPAIGN_STAGE_BUCKETS,
    CAMPAIGN_STORY_REVIEW_BUCKETS,
    CAMPAIGN_ADAPT_DECISIONS,
    CAMPAIGN_TIME_PROPOSALS,
    CAMPAIGN_TRANSPORTS,
    CAMPAIGN_UNTIMED,
    SYNC_PROOF_HEADER,
    SYNC_REASON_HEADER,
    SYNC_RECHECK,
    syncReason,
    type CampaignAdaptChange,
    type CampaignAdaptDecision,
    type CampaignFormatChange,
    type CampaignLeftCharacter,
    type CampaignOperation,
    type CampaignReadinessEnd,
    type CampaignPaceRecovery,
    type CampaignRecovery,
    type CampaignResult,
    type CampaignRoomClose,
    type CampaignStage,
    type CampaignTimeProposal,
    type CampaignTransport,
} from "../telemetry-catalog"

/**
 * Sinais do servidor de Campanhas (DND-108), no exportador único do app. Conte sempre depois do commit e fora do callback da
 * transação, que o Mongo pode repetir. Nada daqui lança: sem coleta, o jogo segue igual.
 */

const operations = telemetry.counter("dndicas_campaign_operations_total", "Operações de Campanhas, por resultado")
const durations = telemetry.histogram("dndicas_campaign_operation_duration_seconds", { help: "Tempo das operações de Campanhas no servidor" })
const formats = telemetry.counter("dndicas_campaign_format_saves_total", "Campanhas criadas ou editadas com formato, por formato e mudança")
const readinessEnds = telemetry.counter("dndicas_campaign_readiness_ended_total", "Jogadores que deixaram de estar prontos, por motivo")
const leftBeforeReady = telemetry.counter("dndicas_campaign_left_before_ready_total", "Jogadores que saíram por conta própria sem nunca ficar prontos naquela participação, por terem tido ou não personagem")
const firstReady = telemetry.histogram("dndicas_campaign_ready_seconds", { help: "Da entrada na campanha até a primeira prontidão", limits: CAMPAIGN_READY_BUCKETS })
const choices = telemetry.counter("dndicas_campaign_story_choices_total", "Escolhas do mestre sobre a história: continuar, concluir ou virar campanha")
const reviews = telemetry.histogram("dndicas_campaign_story_review_seconds", { help: "Do fim das sugestões do final até a primeira publicação delas", limits: CAMPAIGN_STORY_REVIEW_BUCKETS })
const commands = telemetry.counter("dndicas_campaign_sync_commands_total", "Comandos da mesa confirmados, por transporte")
const bytes = telemetry.counter("dndicas_campaign_sync_bytes_total", "Bytes trocados pela sala da mesa, por sentido")
const recoveries = telemetry.counter("dndicas_campaign_sync_recoveries_total", "Comandos da mesa que ficaram sem resposta, por desfecho")
/** À parte dos desfechos: o servidor pode ter contado o mesmo comando e só a resposta ter se perdido. */
const unsettled = telemetry.counter("dndicas_campaign_sync_unsettled_total", "Comandos sem resposta que o navegador desistiu de conferir")
const opened = telemetry.counter("dndicas_campaign_rooms_opened_total", "Salas da mesa abertas")
const closed = telemetry.counter("dndicas_campaign_rooms_closed_total", "Salas da mesa encerradas, por motivo")
const stages = telemetry.histogram("dndicas_campaign_stage_seconds", { help: "Espera e processamento das etapas longas da sessão", limits: CAMPAIGN_STAGE_BUCKETS })
const paceDifference = telemetry.histogram("dndicas_campaign_pacing_difference_minutes", { help: "Diferença entre o término combinado e o real da partida, em minutos", limits: CAMPAIGN_PACE_BUCKETS })
const paceRecoveries = telemetry.counter("dndicas_campaign_pacing_recoveries_total", "Mudanças de ritmo que esperaram a conexão voltar, por desfecho")
const timeProposals = telemetry.counter("dndicas_campaign_pacing_proposals_total", "Opções de tempo que o mestre usou, descartou ou tentou usar vencidas")
const adaptations = telemetry.counter("dndicas_campaign_pacing_adaptations_total", "Ajustes do restante da partida que o mestre aplicou, ignorou ou desfez, por tipo de mudança")
const encounterDifference = telemetry.histogram("dndicas_campaign_encounter_difference_minutes", { help: "Diferença entre a duração real da luta e o meio da faixa estimada no início, em minutos", limits: CAMPAIGN_ENCOUNTER_BUCKETS })
const aiCost = telemetry.counter("dndicas_campaign_ai_cost_usd_total", "Custo de IA das sessões, cobrado e estimado")
const aiTokens = telemetry.counter("dndicas_campaign_ai_tokens_total", "Tokens das gerações de IA das sessões, de entrada e de saída")
const aiUnknown = telemetry.counter("dndicas_campaign_ai_unknown_cost_total", "Gerações de IA das sessões sem custo cobrado conhecido")

/** Desligada, a medição também não lê nem grava nada. */
export const measuring = () => telemetry.settings().enabled

export function safely(emit: () => void) {
    try {
        emit()
    } catch {
        // A coleta nunca interrompe a operação medida.
    }
}

/** Publica em zero o que é contado: sem isso, o primeiro uso depois de um deploy não aparece como aumento. */
export function seedCampaignSeries() {
    safely(() => {
        for (const [operation, results] of Object.entries(CAMPAIGN_SERVER_OPERATIONS)) for (const result of results) operations({ operation, result }, 0)
        for (const format of CAMPAIGN_FORMATS) for (const change of CAMPAIGN_FORMAT_CHANGES) formats({ format, change }, 0)
        for (const reason of CAMPAIGN_READINESS_ENDS) readinessEnds({ reason }, 0)
        for (const character of CAMPAIGN_LEFT_CHARACTERS) leftBeforeReady({ character }, 0)
        for (const choice of STORY_CHOICES) choices({ choice }, 0)
        for (const transport of CAMPAIGN_TRANSPORTS) for (const kind of ["new", "repeated"]) commands({ transport, kind }, 0)
        for (const direction of ["in", "out"]) bytes({ direction }, 0)
        for (const outcome of CAMPAIGN_RECOVERIES) recoveries({ outcome }, 0)
        unsettled({}, 0)
        opened({}, 0)
        for (const reason of CAMPAIGN_ROOM_CLOSES) closed({ reason }, 0)
        for (const outcome of CAMPAIGN_PACE_RECOVERIES) paceRecoveries({ outcome }, 0)
        for (const outcome of CAMPAIGN_TIME_PROPOSALS) timeProposals({ outcome }, 0)
        for (const [decision, changes] of Object.entries(CAMPAIGN_ADAPT_DECISIONS)) for (const change of changes) adaptations({ decision, change }, 0)
        for (const area of CAMPAIGN_AI_AREAS) {
            for (const kind of ["charged", "estimated"]) aiCost({ area, kind }, 0)
            for (const kind of ["input", "output"]) aiTokens({ area, kind }, 0)
            aiUnknown({ area }, 0)
        }
    })
}

/** Regra respondida com um status que diria outra coisa: a parede não é disputa entre janelas, e a mesa cheia não é defeito. */
const RULES = new Set<string | undefined>([MOVE_BLOCKED, "TABLE_FULL"])

/** Resposta esperada do domínio ou falha técnica. Só `error` conta como defeito. */
export function campaignFailure(error: unknown): CampaignResult {
    if (error instanceof z.ZodError) return "refused"
    // Resposta ao modelo: a causa, quando existe, diz se foi recusa ou falha.
    if (error instanceof Error && error.name === "OpexToolError") return error.cause ? campaignFailure(error.cause) : "refused"
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled"
    if (error instanceof DomainError && RULES.has(error.code)) return "refused"
    if (!(error instanceof DomainError) || error.status >= 500) return "error"
    if (error.status === 409) return "conflict"
    return [401, 403, 404].includes(error.status) ? "denied" : "refused"
}

/** Conta uma operação encerrada. `seconds` só quando o tempo é do servidor. */
export function countCampaign(operation: CampaignOperation, result: CampaignResult, seconds?: number) {
    safely(() => {
        const known: readonly CampaignResult[] = CAMPAIGN_SERVER_OPERATIONS[operation]
        const counted = [result, "refused" as const].find((value) => known.includes(value))
        if (!counted) return
        operations({ operation, result: counted })
        if (seconds !== undefined && Number.isFinite(seconds) && !CAMPAIGN_UNTIMED.has(operation)) durations({ operation }, Math.max(0, seconds))
    })
}

export interface MeasureOptions<T, O> {
    skip?: (value: T) => boolean
    result?: (value: T) => CampaignResult
    as?: (value: T) => O
    ignore?: (error: unknown) => Promise<boolean>
    once?: (error: unknown) => Promise<boolean> | undefined
}
/**
 * Mede `run` e devolve o resultado, ou relança o erro, sem alteração. `skip` tira da conta o que não é uso novo, como a repetição do
 * mesmo pedido; `result` classifica um retorno que não é sucesso; `as` troca a operação pelo que o commit fez; `ignore` tira da conta
 * a recusa de um pedido que já foi contado. `once` faz o mesmo sem segurar o erro: ele segue na hora, e a conta entra quando a resposta
 * chegar. Sem promessa, a recusa conta como as outras.
 */
export async function measured<T, O>(count: (operation: O, result: CampaignResult, seconds: number) => void, operation: O, run: () => Promise<T>, { skip, result, as, ignore, once }: MeasureOptions<T, O>): Promise<T> {
    const start = performance.now()
    const seconds = () => (performance.now() - start) / 1000
    let value: T
    try {
        value = await run()
    } catch (error) {
        const took = seconds()
        const refused = () => count(operation, campaignFailure(error), took)
        const first = measuring() ? once?.(error) : undefined
        if (first) void first.then((yes) => yes && refused()).catch(() => undefined)
        else if (measuring() && !(await ignore?.(error))) refused()
        throw error
    }
    safely(() => {
        if (!skip?.(value)) count(as?.(value) ?? operation, result?.(value) ?? "ok", seconds())
    })
    return value
}
export const measureCampaign = <T>(operation: CampaignOperation, run: () => Promise<T>, options: MeasureOptions<T, CampaignOperation> = {}) => measured(countCampaign, operation, run, options)

/**
 * Se este é o primeiro desfecho do pedido. A recusa e o cancelamento, ou o reenvio da mesma desistência, chegam em qualquer ordem e em
 * qualquer processo: quem decide é o banco. Sem ele, conta: é melhor um desfecho a mais do que esconder a falha. Desligada, `false`.
 * `unsure`: o que responder quando o banco não confirma, para o sinal que prefere perder um desfecho a repeti-lo.
 */
export async function firstOutcome(scope: "scene" | "expose" | "sync" | "sync-failed" | "pace" | "pace-adapt" | "pace-stale" | "time-refused" | "time-error" | "time-cancelled" | "encounter" | "pregen-approve" | "timing" | "move-blocked" | "explore", campaignId: string, operation: string, unsure = true): Promise<boolean> {
    if (!measuring()) return false
    if (mongoose.connection.readyState !== 1) return unsure
    const _id = `${scope}:${campaignId}:${operation}`.toLowerCase()
    try {
        return (await countedOutcomes().updateOne({ _id }, { $setOnInsert: { at: new Date() } }, { upsert: true, maxTimeMS: 2_000 })).upsertedCount === 1
    } catch (error) {
        return (error as { code?: unknown } | null)?.code !== 11_000 && unsure
    }
}

/** Desfechos que uma pessoa pode somar por minuto, em memória. O que passa não conta nem grava. */
export const RECOVERIES_PER_MINUTE = 60
const PEOPLE = 5_000
const globalQuota = globalThis as typeof globalThis & { __campaignRecoveryQuota?: Map<string, { left: number; until: number }> }
const quota = (globalQuota.__campaignRecoveryQuota ??= new Map())
/** Quantos dos `amount` desfechos ainda cabem no minuto desta pessoa. */
function allowed(userId: string, amount = 1): number {
    const now = Date.now()
    let mine = quota.get(userId)
    if (!mine || mine.until <= now) {
        if (quota.size >= PEOPLE) for (const [key, { until }] of quota) if (until <= now) quota.delete(key)
        if (quota.size >= PEOPLE) return 0
        quota.set(userId, (mine = { left: RECOVERIES_PER_MINUTE, until: now + 60_000 }))
    }
    const taken = Math.min(amount, mine.left)
    mine.left -= taken
    return taken
}

/** Entregue pela sala a quem ela admitiu. Desligada a coleta, não há prova, e o navegador nem confere os pendentes. */
export const recoveryProof = (campaignId: string, userId: string) => (measuring() ? admissionProof(campaignId, userId) : undefined)

/**
 * A pessoa logada que a sala desta campanha já admitiu, mesmo que tenha perdido o acesso depois. Se a sessão não pôde ser lida, vale a
 * assinatura: a falha técnica também precisa contar.
 */
async function admitted(headers: Pick<Headers, "get">, campaignId: string): Promise<string | undefined> {
    const userId = admittedUser(campaignId, headers.get(SYNC_PROOF_HEADER))
    if (!userId) return
    const { auth } = await import("@/features/perfix/server/auth")
    const session = await auth().catch(() => ({ userId }))
    return session.userId === userId ? userId : undefined
}

interface Resend {
    headers: Pick<Headers, "get">
    campaignId: string
    operation: string
}
/**
 * Como terminou um comando que a sala não respondeu, uma vez por pedido e só para quem ela admitiu. `failed` não é o fim: a tentativa
 * seguinte ainda conta o dela.
 */
export async function countRecovery({ headers, campaignId, operation }: Resend, outcome: CampaignRecovery) {
    if (!measuring()) return
    const userId = await admitted(headers, campaignId)
    if (!userId || !allowed(userId)) return
    if (await firstOutcome(outcome === "failed" ? "sync-failed" : "sync", campaignId, operation)) safely(() => recoveries({ outcome }))
}
/** Pendentes que o navegador desistiu de conferir, somados. Chega pela sala, de quem está nela. Não é desfecho. */
export function countLost(userId: string, amount: number) {
    safely(() => unsettled({}, allowed(userId, amount)))
}
/**
 * Mede a consulta ou o reenvio por HTTP de um comando que a sala não respondeu, desde a conferência de acesso: quem saiu da campanha é
 * recusado antes de chegar ao comando. `outcome` diz como terminou o que deu certo; sem valor, ainda não terminou.
 */
export async function measureRecovery<T>(resend: Resend, run: () => Promise<T>, outcome?: (value: T) => CampaignRecovery | undefined): Promise<T> {
    const reason = resend.headers.get(SYNC_REASON_HEADER)
    // Identificadores vêm do pedido: sem o formato certo, não são de nenhum comando.
    const known = (syncReason(reason) === "fallback" || reason === SYNC_RECHECK) && mongoose.isObjectIdOrHexString(resend.campaignId) && z.uuid().safeParse(resend.operation).success
    if (!known) return run()
    try {
        const value = await run()
        const ended = outcome?.(value)
        if (ended) await countRecovery(resend, ended)
        return value
    } catch (error) {
        // Sem sessão, não dá para saber se o pedido é de alguém da mesa.
        if (!(error instanceof DomainError && error.status === 401)) await countRecovery(resend, campaignFailure(error) === "error" ? "failed" : "discarded")
        throw error
    }
}
/** As rotas de comando da mesa. O reenvio que vale é contado em `commitTable`, que sabe se ele já tinha valido. */
export const measureResend = <T>(req: Pick<Request, "headers">, campaignId: string, run: () => Promise<T>) =>
    measureRecovery({ headers: req.headers, campaignId, operation: req.headers.get("X-Operation") ?? "" }, run)

export const countFormat = (format: CampaignFormat, change: CampaignFormatChange) => safely(() => formats({ format, change }))
export const countReadinessEnded = (reason: CampaignReadinessEnd) => safely(() => readinessEnds({ reason }))
export const countLeftBeforeReady = (character: CampaignLeftCharacter) => safely(() => leftBeforeReady({ character }))
/** Uma vez por participação. */
export const observeFirstReady = (joinedAt: Date) => safely(() => firstReady({}, Math.max(0, (Date.now() - joinedAt.getTime()) / 1000)))
export const countStoryChoice = (choice: StoryChoice) => safely(() => choices({ choice }))
/** Tempo entre dois instantes: o servidor pode ter reiniciado no meio, e a espera continua valendo. */
export const observeStoryReview = (from: number, to = Date.now()) => {
    if (to >= from) safely(() => reviews({}, (to - from) / 1000))
}
/** Encerrou uma partida que acompanhava o ritmo. `left`: quanto faltava, em ms, para o término combinado; nulo, ele não foi combinado. */
export function countPaceEnd(left: number | null) {
    countCampaign("pacing.use", "ok")
    if (left !== null) safely(() => paceDifference({ direction: left < 0 ? "late" : "early" }, Math.abs(left) / 60_000))
}
/** Uma luta estimada terminou. `difference`: minutos a mais, ou a menos, do que o meio da faixa. */
export const countEncounterEnd = (difference: number) => safely(() => encounterDifference({ direction: difference < 0 ? "shorter" : "longer" }, Math.abs(difference)))
export const countPaceRecovery = (outcome: CampaignPaceRecovery) => safely(() => paceRecoveries({ outcome }))
export const countTimeProposal = (outcome: CampaignTimeProposal) => safely(() => timeProposals({ outcome }))
/** Uma vez por tipo de mudança na decisão, depois do commit. É a escolha do mestre: as tentativas, com as falhas, ficam em `pacing.adapt`. */
export const countAdaptation = (decision: CampaignAdaptDecision, changes: readonly CampaignAdaptChange[]) =>
    safely(() => {
        for (const change of changes) adaptations({ decision, change })
    })
export const countCommand = (transport: CampaignTransport, repeated: boolean) => safely(() => commands({ transport, kind: repeated ? "repeated" : "new" }))
export const countBytes = (direction: "in" | "out", amount: number) => safely(() => bytes({ direction }, amount))
export const countRoomOpened = () => safely(() => opened({}))
export const countRoomClosed = (reason: CampaignRoomClose) => safely(() => closed({ reason }))

/** Tempo entre dois horários gravados no banco. Sem um deles (registro antigo), não há medida. */
export function observeStage(stage: CampaignStage, phase: "wait" | "work", from: number | null | undefined, to: number | null | undefined) {
    if (!from || !to || to < from) return
    safely(() => stages({ stage, phase }, (to - from) / 1000))
}

/** Operação de um comando da mesa. Os cortes finos (tamanho, luz, porta) contam como edição. */
export function tableSignal(kind: string, action: string): CampaignOperation {
    if (action === "undo" || action === "redo") return "table.history"
    if (kind === "exploration") return "table.explore"
    if (kind === "drawings") return "table.draw"
    return action === "move" ? "table.move" : "table.edit"
}

export type AiUsage = Partial<Record<"charged" | "estimated" | "input" | "output", number | null>>
/** Consumo recém-registrado de uma geração. O custo desconhecido é contado à parte e nunca vira zero; os tokens contam mesmo sem ele. */
export function countAiUsage(origin: string, { charged, estimated, input, output }: AiUsage) {
    const area = CAMPAIGN_AI_ORIGINS[origin]
    if (!area) return
    safely(() => {
        if (typeof charged === "number") aiCost({ area, kind: "charged" }, charged)
        else aiUnknown({ area })
        if (typeof estimated === "number") aiCost({ area, kind: "estimated" }, estimated)
        if (typeof input === "number") aiTokens({ area, kind: "input" }, input)
        if (typeof output === "number") aiTokens({ area, kind: "output" }, output)
    })
}
