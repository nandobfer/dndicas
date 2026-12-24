import { DomainError } from "@/lib/api/route"
import { describeProblem, PlanError, type Problem } from "../../battlemaps/problems"
import { providerLimited } from "../../battlemaps/provider-limit"
import type { Draft, Failure, FailureCode, Stage } from "../../battlemaps/schema"
import { stageMinutes } from "../../battlemaps/stages"
import { planFailure } from "./prompts"

/** Onde a tentativa estava. A causa da falha sai daqui, nunca do texto do erro. */
export type Phase = "prepare" | "provider" | "json" | "contract" | "geometry" | "save"
export interface Attempt {
    phase: Phase
    /** O pedido chegou a sair para o provedor. */
    sent: boolean
    /** Quanto durou a espera pelo provedor. */
    waitMs?: number
    /** O que reprovou a primeira resposta da planta. */
    issues?: Problem[]
    /** Correção automática: não autorizada, sem tempo ou espaço para outra chamada, ou o resultado dela. */
    repair?: "declined" | "skipped" | "failed" | "done"
}

const KEPT = "O rascunho foi preservado."
const SUBJECTS: Record<Stage, string> = { plan: "A geração da planta", image: "A geração da arte", detect: "A detecção", review: "A conferência" }

function codeOf(error: unknown, phase: Phase): FailureCode {
    if (error instanceof PlanError) return error.phase === "format" ? "contract" : "invalid"
    if (error instanceof DomainError) return ["BATTLEMAP_STAGE_UNAVAILABLE", "AI_IMAGE_UNAVAILABLE"].includes(error.code ?? "") ? "unavailable" : "failed"
    if (phase === "provider") return providerLimited(error) ? "provider-limit" : "provider"
    if (phase === "json") return "unreadable"
    if (phase === "contract") return "contract"
    return phase === "geometry" ? "invalid" : "failed"
}

export type Failed = Omit<Failure, "stage"> & { reason: string }
/** `expired`: foi o nosso prazo que venceu, e não o do provedor. `problem`: o que a validação da geometria encontrou. */
export function failureOf(stage: Stage, { phase, sent, repair }: Attempt, error: unknown, { draft, expired, problem }: { draft?: Draft; expired: boolean; problem?: string }): Failed {
    const code = expired ? "timeout" : codeOf(error, phase)
    const problems = !expired && error instanceof PlanError ? error.problems : undefined
    const details = problems?.map(describeProblem).join(" ")
    const again = repair === "failed" ? " A correção automática não resolveu." : ""
    const reasons: Record<Exclude<FailureCode, "interrupted">, () => string> = {
        timeout: () => `${SUBJECTS[stage]} ultrapassou ${stageMinutes(stage)} minutos e foi encerrada. ${KEPT} Você pode tentar novamente.`,
        "provider-limit": () => "O provedor de IA recusou por limite de uso ou plano. O rascunho foi preservado; tente mais tarde ou troque o modelo do agente.",
        provider: () => `O provedor de IA falhou ou interrompeu a resposta. ${KEPT} Tente novamente mais tarde.`,
        unreadable: () => `A resposta da IA veio incompleta ou ilegível. ${KEPT} Tente novamente.`,
        contract: () => `A resposta da IA não seguiu o formato ${stage === "plan" ? "da planta" : "esperado"}.${details ? ` ${details}` : ""}${again} ${KEPT} Tente novamente.`,
        invalid: () => `${details || problem || (stage === "plan" && draft ? planFailure(draft) : "O resultado não pôde ser aproveitado no mapa.")}${again} ${KEPT}`,
        unavailable: () => `${(error as Error).message} ${KEPT}`,
        failed: () => "Falha na etapa. O rascunho foi preservado; tente novamente.",
    }
    return { ...(problems ? { problems } : {}), ...(repair === "failed" ? { repaired: true } : {}), code, reason: reasons[code as keyof typeof reasons]() + (sent && code !== "provider-limit" ? " A chamada pode ter sido cobrada." : "") }
}
/** `unverified`: havia arte a conferir, e o armazenamento não respondeu até o prazo. */
export const interruption = (sent: boolean, unverified = false) => `A etapa foi interrompida antes de terminar.${unverified ? " O armazenamento não respondeu a tempo de conferir se a arte ficou pronta." : ""} ${KEPT} ${sent ? "A chamada pode ter sido cobrada: revise antes de repetir." : "Você pode tentar novamente."}`
