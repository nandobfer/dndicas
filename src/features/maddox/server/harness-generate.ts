import { Types } from "mongoose"
import { loggerFor } from "@/lib/logger"
import type { MaddoxHarnessTaskKind } from "../constants"
import { MaddoxCampaignModel } from "../models"
import { maddoxJobSignal } from "./game-live"
import { HarnessRevertedError, runHarnessTask } from "./harness-tasks"
import { backgroundContext, insideMcpCall } from "./run-context"

/**
 * Costura das gerações do mestre (DND-28) — SOMENTE servidor. Toda geração do Maddox que é julgamento do mestre passa por
 * aqui com as instruções e o texto já montados pelo mesmo builder:
 *
 * - campanha `server` (ou fora de segundo plano, ou dentro de uma chamada do terminal): `serverRun()`, como sempre;
 * - campanha `harness`, num job da fila ou execução em segundo plano: vira tarefa do terminal e espera o resultado. Se a
 *   campanha voltar ao Maddox do servidor no meio, cai em `serverRun()`.
 *
 * O pós-processamento (JSON, schemas, interpretação determinística) é de quem chama e é o mesmo nos dois caminhos.
 */

const log = loggerFor({ module: "maddox", feature: "harness-generate" })

export interface MaddoxGenerateSpec {
    campaignId: string
    kind: MaddoxHarnessTaskKind
    title: string
    instructions: string
    prompt: string
    output: "markdown" | "json"
    /** Formato esperado do JSON, para o terminal. */
    jsonHint?: string | null
    /** Registro das leituras do catálogo: as consultas do terminal na tarefa entram nele. */
    catalogRunId?: string | null
    turnNumber?: number
    validate?: (text: string) => string | null
    maxWaitMs?: number | null
    /** Quem gerou o resultado: `harness` = o terminal (fora de caches globais de regra) ou `server`. */
    onSource?: (source: "server" | "harness") => void
}

/** A geração deste contexto pode ir ao terminal: campanha `harness`, em segundo plano e fora de uma chamada do MCP. */
export async function harnessEligible(campaignId: string): Promise<{ jobId: string | null } | null> {
    const context = backgroundContext()
    if (!context || insideMcpCall()) return null
    if (!Types.ObjectId.isValid(campaignId)) return null
    const campaign = await MaddoxCampaignModel.findById(campaignId).select("masterEngine").lean<{ masterEngine?: string | null }>()
    if (campaign?.masterEngine !== "harness") return null
    return { jobId: context.jobId && context.campaignId === campaignId ? context.jobId : null }
}

/** Valida um JSON de resposta: texto vazio ou sem objeto JSON é recusado com a mensagem para o terminal. */
export function jsonResultProblem(text: string, parse: (text: string) => unknown, check?: (value: unknown) => string | null): string | null {
    let value: unknown
    try {
        value = parse(text)
    } catch (error) {
        return `o resultado precisa ser um objeto JSON (${error instanceof Error ? error.message : String(error)}).`
    }
    if (!value || typeof value !== "object") return "o resultado precisa ser um objeto JSON."
    return check?.(value) ?? null
}

export async function maddoxGenerate(spec: MaddoxGenerateSpec, serverRun: () => Promise<string>): Promise<string> {
    const server = () => {
        spec.onSource?.("server")
        return serverRun()
    }
    const eligible = await harnessEligible(spec.campaignId)
    if (!eligible) return server()
    try {
        const text = await runHarnessTask(spec.campaignId, {
            kind: spec.kind,
            title: spec.title,
            instructions: spec.instructions,
            prompt: spec.prompt,
            output: spec.output,
            jsonHint: spec.jsonHint ?? null,
            catalogRunId: spec.catalogRunId ?? null,
            jobId: eligible.jobId,
            turnNumber: spec.turnNumber ?? 0,
            signal: eligible.jobId ? maddoxJobSignal(spec.campaignId, eligible.jobId) : null,
            validate: spec.validate,
            maxWaitMs: spec.maxWaitMs ?? null,
        })
        spec.onSource?.("harness")
        return text
    } catch (error) {
        if (!(error instanceof HarnessRevertedError)) throw error
        log.info({ campaignId: spec.campaignId, kind: spec.kind }, "[maddox] tarefa do terminal sem resultado: o Maddox do servidor gera")
        return server()
    }
}
