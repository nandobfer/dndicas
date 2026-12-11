import type { MaddoxInterviewStreamLine } from "../interview-types"
import type { PreparedTurn } from "./interviews"

/**
 * Entrevista pelo terminal (DND-28) — SOMENTE servidor. A fala do entrevistador continua sendo gerada pelo Maddox do
 * servidor (`runTurn`); aqui as linhas do stream são juntadas e o resultado final volta de uma vez (sem NDJSON): a fala,
 * os cards pedidos, a proposta e o estado da entrevista.
 */

export interface InterviewTurnResult {
    /** Fala do entrevistador gravada nesta vez (`null` = falhou). */
    message: unknown
    interview: unknown
    error: string | null
}

export async function runTurnSync(turn: PreparedTurn, after?: () => void): Promise<InterviewTurnResult> {
    const { runTurn } = await import("./interviews")
    let result: InterviewTurnResult = { message: null, interview: null, error: null }
    await runTurn(turn, (line: MaddoxInterviewStreamLine) => {
        if (line.type === "done") result = { message: line.message, interview: line.interview, error: null }
        else if (line.type === "error") result = { message: null, interview: "interview" in line ? (line.interview ?? null) : null, error: line.message }
    })
    after?.()
    return result
}
