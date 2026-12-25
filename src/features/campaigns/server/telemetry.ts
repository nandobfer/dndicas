import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { MOVE_BLOCKED } from "../barriers/blocked"
import {
    CAMPAIGN_AI_AREAS,
    CAMPAIGN_AI_ORIGINS,
    CAMPAIGN_ROOM_CLOSES,
    CAMPAIGN_SERVER_OPERATIONS,
    CAMPAIGN_STAGE_BUCKETS,
    type CampaignOperation,
    type CampaignResult,
    type CampaignRoomClose,
    type CampaignStage,
} from "../telemetry-catalog"

/**
 * Sinais do servidor de Campanhas (DND-108), no exportador único do app. Conte sempre depois do commit e fora do callback da
 * transação, que o Mongo pode repetir. Nada daqui lança: sem coleta, o jogo segue igual.
 */

const operations = telemetry.counter("dndicas_campaign_operations_total", "Operações de Campanhas, por resultado")
const durations = telemetry.histogram("dndicas_campaign_operation_duration_seconds", { help: "Tempo das operações de Campanhas no servidor" })
const commands = telemetry.counter("dndicas_campaign_sync_commands_total", "Comandos da mesa confirmados, por transporte")
const bytes = telemetry.counter("dndicas_campaign_sync_bytes_total", "Bytes trocados pela sala da mesa, por sentido")
const opened = telemetry.counter("dndicas_campaign_rooms_opened_total", "Salas da mesa abertas")
const closed = telemetry.counter("dndicas_campaign_rooms_closed_total", "Salas da mesa encerradas, por motivo")
const stages = telemetry.histogram("dndicas_campaign_stage_seconds", { help: "Espera e processamento das etapas longas da sessão", limits: CAMPAIGN_STAGE_BUCKETS })
const aiCost = telemetry.counter("dndicas_campaign_ai_cost_usd_total", "Custo de IA das sessões, cobrado e estimado")
const aiUnknown = telemetry.counter("dndicas_campaign_ai_unknown_cost_total", "Gerações de IA das sessões sem custo cobrado conhecido")

function safely(emit: () => void) {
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
        for (const transport of ["ws", "http"]) for (const kind of ["new", "repeated"]) commands({ transport, kind }, 0)
        for (const direction of ["in", "out"]) bytes({ direction }, 0)
        opened({}, 0)
        for (const reason of CAMPAIGN_ROOM_CLOSES) closed({ reason }, 0)
        for (const area of CAMPAIGN_AI_AREAS) {
            for (const kind of ["charged", "estimated"]) aiCost({ area, kind }, 0)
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
        operations({ operation, result: known.includes(result) ? result : "refused" })
        if (seconds !== undefined && Number.isFinite(seconds)) durations({ operation }, Math.max(0, seconds))
    })
}

/**
 * Mede `run` e devolve o resultado, ou relança o erro, sem alteração. `skip` tira da conta o que não é uso novo, como a repetição do
 * mesmo pedido; `result` classifica um retorno que não é sucesso.
 */
export async function measureCampaign<T>(
    operation: CampaignOperation,
    run: () => Promise<T>,
    { skip, result }: { skip?: (value: T) => boolean; result?: (value: T) => CampaignResult } = {},
): Promise<T> {
    const start = performance.now()
    const seconds = () => (performance.now() - start) / 1000
    let value: T
    try {
        value = await run()
    } catch (error) {
        countCampaign(operation, campaignFailure(error), seconds())
        throw error
    }
    safely(() => {
        if (!skip?.(value)) countCampaign(operation, result?.(value) ?? "ok", seconds())
    })
    return value
}

export const countCommand = (transport: "ws" | "http", repeated: boolean) => safely(() => commands({ transport, kind: repeated ? "repeated" : "new" }))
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

/** A coleta está ligada e a origem é de Campanhas. */
export const countsAiCost = (origin: string) => origin in CAMPAIGN_AI_ORIGINS && telemetry.settings().enabled

/** Consumo já registrado de uma geração. O custo desconhecido é contado à parte: nunca vira zero. */
export function countAiCost(origin: string, charged: number | null | undefined, estimated: number | null | undefined) {
    const area = CAMPAIGN_AI_ORIGINS[origin]
    if (!area) return
    safely(() => {
        if (typeof charged === "number") aiCost({ area, kind: "charged" }, charged)
        else aiUnknown({ area })
        if (typeof estimated === "number") aiCost({ area, kind: "estimated" }, estimated)
    })
}
