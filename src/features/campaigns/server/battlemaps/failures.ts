import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { providerLimited } from "../../battlemaps/provider-limit"
import type { Draft, FailureCode, Stage } from "../../battlemaps/schema"
import { stageMinutes, STAGE_TIMEOUT } from "../../battlemaps/stages"
import { planFailure } from "./prompts"

/** Onde a tentativa estava. A causa da falha sai daqui, nunca do texto do erro. */
export type Phase = "prepare" | "provider" | "json" | "contract" | "geometry" | "save"
export interface Attempt {
    phase: Phase
    /** O pedido chegou a sair para o provedor. */
    sent: boolean
    /** Quanto durou a espera pelo provedor. */
    waitMs?: number
}

const KEPT = "O rascunho foi preservado."
const SUBJECTS: Record<Stage, string> = { plan: "A geração da planta", image: "A geração da arte", detect: "A detecção", review: "A conferência" }

function codeOf(error: unknown, phase: Phase): FailureCode {
    if (error instanceof DomainError) return ["BATTLEMAP_STAGE_UNAVAILABLE", "AI_IMAGE_UNAVAILABLE"].includes(error.code ?? "") ? "unavailable" : "failed"
    if (phase === "provider") return providerLimited(error) ? "provider-limit" : "provider"
    if (phase === "json") return "unreadable"
    if (phase === "contract") return "contract"
    return phase === "geometry" ? "invalid" : "failed"
}

/** `expired`: foi o nosso prazo que venceu, e não o do provedor. `problem`: o que a validação da geometria encontrou. */
export function failureOf(stage: Stage, { phase, sent }: Attempt, error: unknown, { draft, expired, problem }: { draft?: Draft; expired: boolean; problem?: string }): { code: FailureCode; reason: string } {
    const code = expired ? "timeout" : codeOf(error, phase)
    const reasons: Record<Exclude<FailureCode, "interrupted">, () => string> = {
        timeout: () => `${SUBJECTS[stage]} ultrapassou ${stageMinutes(stage)} minutos e foi encerrada. ${KEPT} Você pode tentar novamente.`,
        "provider-limit": () => "O provedor de IA recusou por limite de uso ou plano. O rascunho foi preservado; tente mais tarde ou troque o modelo do agente.",
        provider: () => `O provedor de IA falhou ou interrompeu a resposta. ${KEPT} Tente novamente mais tarde.`,
        unreadable: () => `A resposta da IA veio incompleta ou ilegível. ${KEPT} Tente novamente.`,
        contract: () => `A resposta da IA não seguiu o formato ${stage === "plan" ? "da planta" : "esperado"}. ${KEPT} Tente novamente.`,
        invalid: () => `${problem ?? (stage === "plan" && draft ? planFailure(draft) : "O resultado não pôde ser aproveitado no mapa.")} ${KEPT}`,
        unavailable: () => `${(error as Error).message} ${KEPT}`,
        failed: () => "Falha na etapa. O rascunho foi preservado; tente novamente.",
    }
    return { code, reason: reasons[code as keyof typeof reasons]() + (sent && code !== "provider-limit" ? " A chamada pode ter sido cobrada." : "") }
}
export const interruption = (sent: boolean) => `A etapa foi interrompida antes de terminar. ${KEPT} ${sent ? "A chamada pode ter sido cobrada: revise antes de repetir." : "Você pode tentar novamente."}`

/** Um registro por tentativa, sem pedido, descrição, pessoa nem mensagem do provedor. Falhar aqui não atrapalha a geração. */
export function logConclusion(job: { _id: unknown; provider?: string | null; model?: string | null }, stage: Stage, startedAt: number, attempt: Partial<Attempt>, code?: FailureCode) {
    try {
        logger[code ? "warn" : "info"](
            {
                module: "campaign-battlemap",
                job: String(job._id),
                stage,
                result: code ? "failed" : "done",
                ...(code ? { code } : {}),
                ...attempt,
                provider: job.provider ?? null,
                model: job.model ?? null,
                durationMs: Math.max(0, Date.now() - startedAt),
                timeoutMs: STAGE_TIMEOUT[stage],
            },
            "Etapa do Battlemaps concluída",
        )
    } catch {
        // O registro é só diagnóstico.
    }
}
