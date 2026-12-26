import { telemetry } from "@/features/telemetry/server/telemetry"
import { FITS, type Fit } from "../format/budget"
import { MATERIAL_KINDS, type MaterialKind } from "../materials/constants"
import {
    MATERIAL_SIZES,
    MATERIAL_STAGES,
    materialSize,
    PREPARATION_AI_AREAS,
    PREPARATION_AI_ORIGINS,
    PREPARATION_BUCKETS,
    PREPARATION_DECISIONS,
    PREPARATION_FAILURES,
    PREPARATION_FIT_AREAS,
    PREPARATION_ITEMS,
    PREPARATION_REQUESTS,
    PREPARATION_RESUMES,
    PREPARATION_ROUTE_ISSUES,
    PREPARATION_ROUTES,
    PREPARATION_RUNS,
    PREPARATION_SERVER_OPERATIONS,
    PREPARATION_SUGGESTIONS,
    PREPARATION_TIMING_OUTCOMES,
    ONE_SHOT_BUCKETS,
    preparationFailure,
    RECONCILE_CYCLE_BUCKETS,
    type FitArea,
    type Metered,
    type PreparationArea,
    type PreparationDecision,
    type PreparationItem,
    type PreparationOperation,
    type PreparationResume,
    type PreparationRun,
    type PreparationScope,
    type SuggestionArea,
    type TimingOutcome,
} from "../preparation-telemetry-catalog"
import type { RouteIssueKind, RouteKey } from "../session-routes/constants"
import { type AiUsage, measured, type MeasureOptions, measuring, safely } from "./telemetry"
import type { CampaignResult } from "../telemetry-catalog"
import { ONE_SHOT_STEPS, type OneShotStep } from "../oneshot/constants"

/**
 * Sinais do servidor da Preparação (DND-147), no exportador único do app. Conte sempre depois do commit e fora do callback da
 * transação, que o Mongo pode repetir. Nada daqui lança: sem coleta, a preparação segue igual.
 */
export { measuring }

const operations = telemetry.counter("dndicas_preparation_operations_total", "Operações da Preparação, por resultado")
const durations = telemetry.histogram("dndicas_preparation_operation_duration_seconds", { help: "Execução das operações da Preparação no servidor, sem a espera na fila", limits: PREPARATION_BUCKETS })
const waits = telemetry.histogram("dndicas_preparation_wait_seconds", { help: "Espera na fila dos trabalhos da Preparação", limits: PREPARATION_BUCKETS })
const requests = telemetry.counter("dndicas_preparation_requests_total", "Trabalhos pedidos na Preparação: um a um, em lote ou pelo próprio servidor")
const resumes = telemetry.counter("dndicas_preparation_resumes_total", "Trabalhos da Preparação que voltaram a andar, por causa")
const failures = telemetry.counter("dndicas_preparation_failures_total", "Trabalhos da Preparação que não terminaram, por categoria")
const items = telemetry.counter("dndicas_preparation_items_total", "Itens da Preparação criados, aproveitados ou preservados")
const suggestions = telemetry.counter("dndicas_preparation_suggestions_total", "Sugestões da IA que o mestre aceitou, ajustou ou descartou")
const fits = telemetry.counter("dndicas_preparation_duration_fit_total", "One-shots preparadas, por como couberam no tempo de jogo previsto")
const routeChoices = telemetry.counter("dndicas_preparation_route_choices_total", "Caminhos de duração escolhidos para uma sessão")
const routeIssues = telemetry.counter("dndicas_preparation_route_issues_total", "O que as propostas de caminho deixaram em aberto, por tipo")
const timingOutcomes = telemetry.counter("dndicas_preparation_timing_outcomes_total", "Cenas com duração revista e jogadas depois, por distância entre a estimativa e o tempo real")
const materials = telemetry.counter("dndicas_preparation_materials_total", "Materiais recebidos, por tipo e faixa de tamanho")
// Uma série para cada etapa: o Opex separa as operações por um rótulo só, e somar as duas não diria nada.
const stages = {
    extraction: telemetry.counter("dndicas_preparation_material_extraction_total", "Extração dos materiais, por tipo e resultado"),
    classification: telemetry.counter("dndicas_preparation_material_classification_total", "Classificação dos materiais pela IA, por tipo e resultado"),
}
const cycles = telemetry.histogram("dndicas_preparation_reconcile_cycle_seconds", { help: "Do primeiro pedido de ajustes até não sobrar pendência no que foi pedido", limits: RECONCILE_CYCLE_BUCKETS })
const aiCost = telemetry.counter("dndicas_preparation_ai_cost_usd_total", "Custo de IA da Preparação, cobrado e estimado")
const aiTokens = telemetry.counter("dndicas_preparation_ai_tokens_total", "Tokens de IA da Preparação, de entrada e de saída")
const aiUnknown = telemetry.counter("dndicas_preparation_ai_unknown_cost_total", "Respostas de IA da Preparação sem custo cobrado conhecido")
const aiAnswers = telemetry.counter("dndicas_preparation_ai_answers_total", "Respostas de IA da Preparação, novas e reaproveitadas sem nova chamada")

const oneShots = telemetry.histogram("dndicas_preparation_oneshot_ready_seconds", { help: "Do pedido de preparar a one-shot até a Conferência utilizável, com a espera do mestre", limits: ONE_SHOT_BUCKETS })
const oneShotPauses = telemetry.counter("dndicas_preparation_oneshot_pauses_total", "Paradas da preparação da one-shot à espera do mestre, por etapa")
const oneShotCost = telemetry.counter("dndicas_preparation_oneshot_cost_usd_total", "Custo de IA por one-shot preparada, cobrado e estimado")
const oneShotUnknown = telemetry.counter("dndicas_preparation_oneshot_unknown_cost_total", "Respostas de IA de one-shots preparadas sem custo cobrado conhecido")

const each = <K extends string, V>(map: Record<K, V>) => Object.entries(map) as [K, V][]

/** Publica em zero o que é contado: sem isso, o primeiro uso depois de um deploy não aparece como aumento. */
export function seedPreparationSeries() {
    safely(() => {
        for (const [operation, results] of each(PREPARATION_SERVER_OPERATIONS)) for (const result of results) operations({ operation, result }, 0)
        for (const operation of Object.keys(PREPARATION_RUNS)) {
            for (const cause of PREPARATION_RESUMES) resumes({ operation, cause }, 0)
            for (const code of PREPARATION_FAILURES) failures({ operation, code }, 0)
        }
        for (const [operation, scopes] of each(PREPARATION_REQUESTS)) for (const scope of scopes) requests({ operation, scope }, 0)
        for (const [area, kinds] of each(PREPARATION_ITEMS)) for (const kind of kinds) items({ area, kind }, 0)
        for (const area of PREPARATION_SUGGESTIONS) for (const decision of PREPARATION_DECISIONS) suggestions({ area, decision }, 0)
        for (const area of PREPARATION_FIT_AREAS) for (const fit of FITS) fits({ area, fit }, 0)
        for (const path of PREPARATION_ROUTES) routeChoices({ path }, 0)
        for (const kind of PREPARATION_ROUTE_ISSUES) routeIssues({ kind }, 0)
        for (const result of PREPARATION_TIMING_OUTCOMES) timingOutcomes({ result }, 0)
        for (const type of MATERIAL_KINDS) for (const size of MATERIAL_SIZES) materials({ type, size }, 0)
        for (const type of MATERIAL_KINDS) for (const [stage, results] of each(MATERIAL_STAGES)) for (const result of results) stages[stage]({ type, result }, 0)
        for (const step of ONE_SHOT_STEPS) oneShotPauses({ step }, 0)
        for (const kind of ["charged", "estimated"]) oneShotCost({ kind }, 0)
        oneShotUnknown({}, 0)
        for (const area of PREPARATION_AI_AREAS) {
            for (const kind of ["charged", "estimated"]) aiCost({ area, kind }, 0)
            for (const kind of ["input", "output"]) aiTokens({ area, kind }, 0)
            for (const kind of ["new", "reused"]) aiAnswers({ area, kind }, 0)
            aiUnknown({ area }, 0)
        }
    })
}

/** Conta uma operação encerrada. O resultado que ela não declara conta como `refused` ou, se nem ele estiver, não conta. */
export function countPreparation(operation: PreparationOperation, result: CampaignResult, seconds?: number) {
    safely(() => {
        const known: readonly CampaignResult[] = PREPARATION_SERVER_OPERATIONS[operation]
        const counted = [result, "refused" as const].find((value) => known.includes(value))
        if (!counted) return
        operations({ operation, result: counted })
        if (seconds !== undefined && Number.isFinite(seconds)) durations({ operation }, Math.max(0, seconds))
    })
}
/** Mede um comando do mestre e devolve o resultado, ou relança o erro, sem alteração. Opções: `measured`. */
export const measurePreparation = <T>(operation: PreparationOperation, run: () => Promise<T>, options: MeasureOptions<T, PreparationOperation> = {}) => measured(countPreparation, operation, run, options)

/** Documentos que esta passada tomou de outra que caiu: a posse venceu sem ser devolvida. */
const taken = new WeakSet<object>()
/** O documento como ficou depois da posse, a partir do que ele era antes dela. Nada a mais é gravado. `round`: a rodada de agora. */
export function claimed<T extends { claim?: string; metered?: Metered; round?: number }, S extends object>(before: T | null, set: S, round: Metered["round"] | undefined = before?.round): (T & S) | null {
    if (!before) return null
    const doc = { ...before, ...set }
    // Início de uma rodada anterior: a coleta estava desligada quando esta começou.
    if (doc.metered?.round !== round) delete doc.metered
    if (before.claim) taken.add(doc)
    return doc
}

/**
 * A rodada começou de fato, depois do que ela esperava. `round` separa uma da outra; `since`, desde quando estava pedida. O início fica
 * no documento: outra passada, ou outro processo, continua a mesma conta. Desligada, não lê nem grava nada.
 */
export async function runStarted(operation: PreparationRun, doc: { metered?: Metered }, { round, since }: { round: Metered["round"]; since?: number }, save: (metered: Metered) => Promise<unknown>) {
    const resumed = taken.delete(doc)
    if (!measuring()) return
    if (resumed) countResume(operation, "interrupted")
    if (doc.metered?.round === round) return
    const at = Date.now()
    doc.metered = { round, at }
    if (since && at >= since) safely(() => waits({ operation }, (at - since) / 1000))
    try {
        await save(doc.metered)
    } catch {
        // Sem o início gravado, uma retomada conta só o tempo dela.
    }
}

/** O estado final foi gravado por quem tinha a posse. `code`: o motivo interno da falha, publicado só como categoria. Devolve o resultado contado. */
export function runEnded(operation: PreparationRun, doc: { metered?: Metered }, result: CampaignResult, code?: string | null): CampaignResult | undefined {
    if (!measuring()) return
    const seconds = doc.metered && result !== "cancelled" ? (Date.now() - doc.metered.at) / 1000 : undefined
    if (result === "error") {
        const { category, refused } = preparationFailure(code)
        safely(() => failures({ operation, code: category }))
        const counted = refused ? "refused" : "error"
        countPreparation(operation, counted, seconds)
        return counted
    }
    if (result === "partial" && code) safely(() => failures({ operation, code: preparationFailure(code).category }))
    countPreparation(operation, result, seconds)
    return result
}
/**
 * Um desfecho de "Preparar one-shot" (DND-174). Continuar mantém a operação: cada resultado dela conta uma vez, e o motivo da falha (`code`), a
 * cada tentativa. `set` é gravado junto com o estado, e `count` vem depois da gravação.
 */
export function oneShotEnding({ counted = [] }: { counted?: CampaignResult[] }, result: CampaignResult, code?: string): { set: { counted?: CampaignResult[] }; count: () => void } {
    if (!measuring()) return { set: {}, count: () => undefined }
    const { category, refused } = preparationFailure(code)
    const final = result === "error" && refused ? "refused" : result
    const known = counted.includes(final)
    return {
        set: known ? {} : { counted: [...counted, final] },
        count: () => {
            if (result === "error" || (result === "partial" && code)) safely(() => failures({ operation: "oneshot.prepare", code: category }))
            if (!known) countPreparation("oneshot.prepare", final)
        },
    }
}
/** A leitura de um material terminou. O desfecho dela é o da extração: a revisão com IA que falha não derruba o que foi lido. */
export function materialEnded(type: MaterialKind, doc: { metered?: Metered }, result: "ok" | "partial" | "error", code?: string | null) {
    const counted = runEnded("material.import", doc, result, code)
    if (counted) safely(() => stages.extraction({ type, result: counted }))
}
export const countClassified = (type: MaterialKind, result: "ok" | "error") => safely(() => stages.classification({ type, result }))
/** Parado pelo mestre. O tempo não entra: ele diria quando alguém desistiu, e não quanto o trabalho leva. */
export const runsCancelled = (operation: PreparationRun, amount = 1) => {
    for (let i = 0; i < amount; i++) countPreparation(operation, "cancelled")
}

/** Trabalhos novos que entraram na fila. Continuar um que falhou ou parou não é um pedido: é `countResume`. */
export const countRequest = (operation: PreparationRun, amount = 1, scope: PreparationScope = amount > 1 ? "batch" : "one") => {
    if (amount > 0) safely(() => requests({ operation, scope }, amount))
}
export const countResume = (operation: PreparationRun, cause: PreparationResume, amount = 1) => {
    if (amount > 0) safely(() => resumes({ operation, cause }, amount))
}
export const countItems = <A extends PreparationArea>(area: A, kind: PreparationItem<A>, amount: number) => {
    if (amount > 0) safely(() => items({ area, kind }, amount))
}
export const countSuggestions = (area: SuggestionArea, decision: PreparationDecision, amount = 1) => {
    if (amount > 0) safely(() => suggestions({ area, decision }, amount))
}
/** Uma vez por rodada concluída de one-shot. Editar, continuar ou tentar de novo não conta outra vez. */
export const countFit = (area: FitArea, fit: Fit) => safely(() => fits({ area, fit }))
/** O mestre passou a usar outro caminho. */
export const countRouteChoice = (path: RouteKey) => safely(() => routeChoices({ path }))
/** Uma vez por proposta gravada, e uma vez por tipo: dez cenas sem mapa são uma inconsistência só. */
export const countRouteIssues = (issues: readonly { kind: RouteIssueKind }[]) => safely(() => new Set(issues.map(({ kind }) => kind)).forEach((kind) => routeIssues({ kind })))
/** Uma vez por cena revista, quando ela é jogada até o fim (DND-180). */
export const countTimingOutcome = (result: TimingOutcome) => safely(() => timingOutcomes({ result }))
/** O desfecho de "Jogar novamente" (DND-179). O tempo e o reaproveitamento só existem na que terminou; as tentativas ficam em `adventure.run`. */
export function replayEnded(result: "ok" | "partial" | "error" | "cancelled", { seconds, taken = 0, left = 0, code }: { seconds?: number; taken?: number; left?: number; code?: string } = {}) {
    countPreparation("adventure.replay", result === "error" && preparationFailure(code).refused ? "refused" : result, seconds)
    countItems("replay", "taken", taken)
    countItems("replay", "left", left)
}
/** O que o mestre aprovou: como a IA escreveu ou depois de mudar. */
export function countApproved(area: SuggestionArea, items: readonly { edit: unknown }[]) {
    const adjusted = items.filter((item) => item.edit).length
    countSuggestions(area, "accepted", items.length - adjusted)
    countSuggestions(area, "adjusted", adjusted)
}
export const countMaterial = (type: MaterialKind, bytes: number) => safely(() => materials({ type, size: materialSize(bytes) }))
export const observeCycle = (from: number, to = Date.now()) => {
    if (to >= from) safely(() => cycles({}, (to - from) / 1000))
}

export const observeOneShot = (from: number, to = Date.now()) => {
    if (to >= from) safely(() => oneShots({}, (to - from) / 1000))
}
/** Uma vez por espera: olhar de novo a mesma parada não conta outra. */
export const countOneShotPause = (step: OneShotStep) => safely(() => oneShotPauses({ step }))
/** O que a one-shot gastou desde a última conta. O mesmo gasto também está nas áreas dele: os dois sinais não se somam. */
export const countOneShotCost = ({ charged, estimated, unknown }: { charged: number; estimated: number; unknown: number }) =>
    safely(() => {
        if (charged > 0) oneShotCost({ kind: "charged" }, charged)
        if (estimated > 0) oneShotCost({ kind: "estimated" }, estimated)
        if (unknown > 0) oneShotUnknown({}, unknown)
    })

/** Consumo recém-registrado de uma resposta. O custo desconhecido é contado à parte e nunca vira zero. */
export function countPreparationAi(origin: string, { charged, estimated, input, output }: AiUsage) {
    const area = PREPARATION_AI_ORIGINS[origin]
    if (!area) return
    safely(() => {
        aiAnswers({ area, kind: "new" })
        if (typeof charged === "number") aiCost({ area, kind: "charged" }, charged)
        else aiUnknown({ area })
        if (typeof estimated === "number") aiCost({ area, kind: "estimated" }, estimated)
        if (typeof input === "number") aiTokens({ area, kind: "input" }, input)
        if (typeof output === "number") aiTokens({ area, kind: "output" }, output)
    })
}
/** Uma resposta já paga serviu de novo: nenhuma chamada saiu. */
export const countReusedAnswer = (origin: string) => {
    const area = PREPARATION_AI_ORIGINS[origin]
    if (area) safely(() => aiAnswers({ area, kind: "reused" }))
}
