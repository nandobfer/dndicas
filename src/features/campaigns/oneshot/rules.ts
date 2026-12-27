import type { CampaignFormat } from "../format/constants"
import type { VersionState } from "../materials/constants"
import type { ReadyLevel, ReadyState, StepResult } from "../ready/constants"
import type { ReadyItemDto } from "../ready/dto"
import { summaryOf, summaryText, wanted } from "../ready/rules"
import type { StructureState } from "../structure/constants"
import { ONE_SHOT_STEPS, type OneShotPause, type OneShotRunState, type OneShotStage, type OneShotStep } from "./constants"
import type { OneShotAction, OneShotPart, OneShotPending, OneShotSessionDto, OneShotStageDto } from "./dto"

/**
 * O andamento da one-shot (DND-174), lido do que existe: proposta, plano, capítulos, roteiros e Conferência. Nada aqui é guardado, então o
 * que o mestre fez à mão conta igual e o que já vale nunca é refeito. Módulo puro.
 */

/** O preparo de um recurso, como a fila dele o deixou. */
export interface WorkState {
    state: StructureState
    revision: number
    failure: string | null
    /** A rodada da one-shot que pediu esta execução. Nulo: foi o mestre. */
    by: string | null
}
export interface OneShotSources {
    materials: { id: string; title: string; state: VersionState }[]
    story: { run: WorkState | null; /** Itens que esperam o mestre. */ pending: number; /** Fichas que ele precisa dizer a quem se referem. */ doubts: number; reviewed: boolean }
    /** Os capítulos do plano que ainda não aconteceram. */
    chapters: { id: string; title: string; sessions: number; run: WorkState | null; applied: boolean; /** O que aplicar agora mudaria. */ changes: number }[]
    chaptersInPlan: number
    /** As sessões do plano, na ordem. */
    sessions: { id: string; title: string; chapterId: string; chapter: string; lived: boolean; blocks: number; run: WorkState | null; /** Só das que ainda vão ser jogadas. */ items: ReadyItemDto[]; ready: { state: "running" | "waiting" | "done" | "canceled" } | null; /** Recursos que uma rodada ainda pediria ou voltaria a acompanhar. */ resume: readonly string[]; /** Há algo a pedir, e não só mapas à espera do mestre. */ todo: boolean; /** O que uma rodada não repetiria, com o resultado que já tem: a busca vazia, a arte que pode ter sido cobrada. */ left: Readonly<Record<string, StepResult>> }[]
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
/** A etapa fica no estado da parte que mais pede atenção; o que corre vem antes, porque ainda pode mudar o resto. */
const ORDER: OneShotStage[] = ["running", "failed", "todo", "review", "adjust", "done"]
const stageOf = (parts: readonly OneShotPart[]) => ORDER.find((stage) => parts.some((part) => part.stage === stage)) ?? "done"
const failed = (run: WorkState | null) => run?.state === "failed" || run?.state === "canceled"
const whyFailed = (run: WorkState | null) => (run?.state === "canceled" ? "Foi parada antes de terminar." : (run?.failure ?? "A preparação parou."))

/** O que a rodada escolheu ler. `unread`: o mestre mandou seguir sem a leitura com IA que faltava. */
export interface OneShotReading {
    materials: readonly string[] | null
    unread?: boolean
}
function materialsStage({ materials }: OneShotSources, { materials: only, unread }: OneShotReading): OneShotStageDto {
    // Sem uma escolha, a biblioteca não segura nada: a história pode partir só da ideia.
    if (!only) return { step: "materials", stage: "done", detail: materials.length ? plural(materials.length, "material na biblioteca.", "materiais na biblioteca.") : "Nenhum material: a história pode partir da ideia.", parts: [] }
    const parts = materials.filter((row) => only.includes(row.id)).map(({ id, title, state }): OneShotPart => {
        if (state === "uploading" || state === "queued" || state === "reading") return { id, title, stage: "running", detail: "O material está sendo lido." }
        if (state === "waiting" && unread) return { id, title, stage: "done", detail: "Usado sem a leitura com IA." }
        if (state === "waiting") return { id, title, stage: "review", detail: "A leitura com IA espera a sua autorização." }
        if (state === "failed" || state === "removing") return { id, title, stage: "failed", detail: "O material não foi lido." }
        return { id, title, stage: "done", detail: state === "partial" ? "Lido em parte." : "Lido." }
    })
    const stage = stageOf(parts)
    const count = parts.filter((part) => part.stage === stage).length
    const detail = !parts.length ? "Nenhum material: a história parte da ideia." : stage === "done" ? plural(count, "material lido.", "materiais lidos.") : stage === "running" ? plural(count, "material em leitura.", "materiais em leitura.") : stage === "review" ? plural(count, "leitura espera autorização.", "leituras esperam autorização.") : plural(count, "material não foi lido.", "materiais não foram lidos.")
    return { step: "materials", stage, detail, parts }
}

function storyStage({ story, chaptersInPlan }: OneShotSources): OneShotStageDto {
    const { run, pending, doubts, reviewed } = story
    const row = (stage: OneShotStage, detail: string): OneShotStageDto => ({ step: "story", stage, detail, parts: [] })
    if (run?.state === "running") return row("running", "A história está sendo escrita.")
    // O plano que já existe continua valendo: uma tentativa que falhou por cima dele não segura o resto.
    if (failed(run) && !chaptersInPlan) return row("failed", whyFailed(run))
    if (!run && !chaptersInPlan) return row("todo", "Parte da sua ideia ou de um material.")
    if (run?.state === "ready" && (!chaptersInPlan || (pending && !reviewed))) return row("review", doubts ? `${plural(doubts, "ficha precisa", "fichas precisam")} que você diga a quem se refere.` : pending ? `${plural(pending, "item espera", "itens esperam")} a sua aprovação.` : "Aprove ao menos um capítulo para continuar.")
    return row("done", "A história está no plano.")
}

function chaptersStage({ chapters, chaptersInPlan }: OneShotSources): OneShotStageDto {
    const parts = chapters.map(({ id, title, sessions, run, applied, changes }): OneShotPart => {
        const part = (stage: OneShotStage, detail: string) => ({ id, title, stage, detail })
        if (run?.state === "running") return part("running", "O capítulo está sendo aprofundado.")
        if (failed(run) && !sessions) return part("failed", whyFailed(run))
        if (!run || failed(run)) return sessions ? part("done", "Já tem sessões no plano.") : part("todo", "Ainda não tem sessões.")
        if (!applied) return part("review", "Confira as cenas, o elenco e a divisão em sessões.")
        return changes ? part("adjust", `${plural(changes, "mudança espera", "mudanças esperam")} você. O plano continua como estava.`) : part("done", plural(sessions, "sessão no plano.", "sessões no plano."))
    })
    if (!chaptersInPlan) return { step: "chapters", stage: "todo", detail: "Depende da história.", parts }
    const stage = stageOf(parts)
    return { step: "chapters", stage, detail: parts.find((part) => part.stage === stage)?.detail ?? "Tudo já foi jogado.", parts }
}

const scriptItem = (session: OneShotSources["sessions"][number]) => session.items.find((item) => item.kind === "script")
export const hasScript = (session: OneShotSources["sessions"][number]) => session.blocks > 0 && session.run?.state !== "running"
function scriptsStage({ sessions }: OneShotSources): OneShotStageDto {
    const open = sessions.filter((row) => !row.lived)
    const parts = open.map((row): OneShotPart => {
        const part = (stage: OneShotStage, detail: string) => ({ id: row.id, title: row.title, stage, detail })
        const item = scriptItem(row)
        if (row.run?.state === "running") return part("running", "O roteiro está sendo escrito.")
        if (failed(row.run) && row.run?.state === "failed") return part("failed", whyFailed(row.run))
        if (!row.blocks) return failed(row.run) ? part("failed", whyFailed(row.run)) : part("todo", "Ainda sem roteiro.")
        if (item?.state === "adjust") return part("adjust", item.detail)
        return part("done", item?.state === "decide" ? item.detail : "Roteiro escrito.")
    })
    if (!sessions.length) return { step: "scripts", stage: "todo", detail: "Depende das sessões do plano.", parts }
    const done = parts.filter((part) => part.stage === "done" || part.stage === "adjust").length
    return { step: "scripts", stage: stageOf(parts), detail: parts.length ? `${done} de ${plural(parts.length, "sessão com roteiro.", "sessões com roteiro.")}` : "Tudo já foi jogado.", parts }
}

const RESOURCE: Partial<Record<ReadyState, OneShotStage>> = { failed: "failed", adjust: "adjust", decide: "review", running: "running" }
/** O que falta ou espera uma decisão, e nenhuma fila sabe fazer sozinha no nível escolhido, é do mestre. A ficha que ainda aceita correção vai para a fila. */
function resourcesStage({ sessions }: OneShotSources, level: ReadyLevel): OneShotStageDto {
    const open = sessions.filter((row) => !row.lived)
    const parts = open.map((row): OneShotPart => {
        const items = row.items.filter((item) => item.kind !== "script" && item.state !== "ready")
        const asked = new Set(wanted(items, { level, scenes: null }).map((item) => item.key))
        const stages = items.map((item) => (asked.has(item.key) && item.state !== "failed" ? "todo" : (RESOURCE[item.state] ?? "review")))
        const stage: OneShotStage = !hasScript(row) ? "todo" : row.ready?.state === "running" ? "running" : (ORDER.find((value) => stages.includes(value)) ?? "done")
        return { id: row.id, title: row.title, stage, detail: !hasScript(row) ? "Depende do roteiro." : items.length ? `${summaryText(summaryOf(items))}.` : "Tudo pronto." }
    })
    if (!sessions.length) return { step: "resources", stage: "todo", detail: "Depende dos roteiros.", parts }
    const left = summaryText(summaryOf(open.flatMap((row) => row.items.filter((item) => item.kind !== "script"))))
    const waits = open.some((row) => !hasScript(row))
    return { step: "resources", stage: stageOf(parts), detail: waits ? "Depende dos roteiros." : left ? `${left}.` : "Fichas, lugares, encontros e documentos prontos.", parts }
}

export function oneShotStages(sources: OneShotSources, { level, ...reading }: { level: ReadyLevel } & OneShotReading): OneShotStageDto[] {
    return [materialsStage(sources, reading), storyStage(sources), chaptersStage(sources), scriptsStage(sources), resourcesStage(sources, level)]
}
export const stageIn = (stages: readonly OneShotStageDto[], step: OneShotStep) => stages.find((row) => row.step === step)!

/** Estados que não seguram a etapa seguinte. Um ajuste sugerido é do mestre: nada pronto é refeito por causa dele. */
const passes = (stage: OneShotStage) => stage === "done" || stage === "adjust"
/** Com a história já no plano, os materiais não seguram mais nada. */
export function currentStage(stages: readonly OneShotStageDto[]): OneShotStageDto | null {
    const told = passes(stageIn(stages, "story").stage)
    return stages.find((row) => !passes(row.stage) && !(row.step === "materials" && told)) ?? null
}
export const laterSteps = (step: OneShotStep) => ONE_SHOT_STEPS.slice(ONE_SHOT_STEPS.indexOf(step) + 1)

/* ------------------------------------------------------------------ prontidão */

export function sessionRows({ sessions }: OneShotSources): OneShotSessionDto[] {
    return sessions.map((row) => {
        const { id, title, chapterId, chapter, lived } = row
        const pending: OneShotPending[] = []
        // Sem roteiro, ainda não se sabe do que a sessão precisa.
        if (!lived && !scriptItem(row)) pending.push({ kind: "script", state: "missing", count: 1 })
        for (const { kind, state } of row.items) {
            if (state === "ready") continue
            const known = pending.find((other) => other.kind === kind && other.state === state)
            if (known) known.count++
            else pending.push({ kind, state, count: 1 })
        }
        const scriptReady = lived || (hasScript(row) && scriptItem(row)?.state === "ready")
        return { id, title, chapterId, chapter, lived, scriptReady, tableReady: lived || (scriptReady && !pending.length), pending }
    })
}
/** Cada selo olha só as sessões por jogar. Sem nenhuma sessão, nada está pronto. */
export function readiness(rows: readonly OneShotSessionDto[]): { scriptReady: boolean; tableReady: boolean } {
    return { scriptReady: rows.length > 0 && rows.every((row) => row.scriptReady), tableReady: rows.length > 0 && rows.every((row) => row.tableReady) }
}

/** Algum recurso ainda falta, falhou, mudou ou espera uma decisão. A revisão opcional não entra na conta. */
export const undelivered = (rows: readonly OneShotSessionDto[]) => rows.some((row) => row.pending.length > 0)
/** A Conferência ficou sem pendência antes de jogar: uma sessão que já aconteceu não prova que estava pronta. */
export const usable = (rows: readonly OneShotSessionDto[]) => rows.some((row) => !row.lived) && readiness(rows).tableReady

export function nextOneShotAction(stages: readonly OneShotStageDto[], rows: readonly OneShotSessionDto[], run: { state: OneShotRunState; pause: { kind: OneShotPause } | null } | null, { resumable = false, untried = false } = {}): OneShotAction | null {
    if (run?.state === "waiting" && run.pause && run.pause.kind !== "review") return "budget"
    const current = currentStage(stages)
    // Só as escolhas de lugar esperam alguém no meio da rodada. O resto se resolve na Conferência.
    if (current?.step === "resources" && run?.state === "waiting" && rows.some((row) => !row.lived && row.pending.some((item) => item.kind === "place" && item.state === "decide"))) return "maps"
    const halted = run?.state === "failed" || run?.state === "canceled"
    // Parada nos recursos, a rodada volta enquanto houver o que pedir ou um mapa a acompanhar. O resto é da Conferência.
    if (halted && current?.step === "resources" && current.stage !== "running") return resumable ? "continue" : "check"
    if (current?.stage === "review") return current.step === "materials" || current.step === "story" ? current.step : current.step === "resources" ? "check" : "chapters"
    if (run?.state === "running" || run?.state === "waiting" || current?.stage === "running") return current ? null : "check"
    if (halted && current) return "continue"
    if (!current) return rows.length ? "check" : "start"
    // O que já foi tentado nos recursos, por uma rodada ou pela Conferência, é da Conferência. O que ainda não foi pedido cabe em outra.
    return current.step === "resources" && !untried && (run?.state === "done" || !resumable) ? "check" : "start"
}

/** O que ainda falta em todas as sessões por jogar, na mesma conta da Conferência. */
export const pendingSummary = (rows: readonly OneShotSessionDto[]) => summaryOf(rows.flatMap((row) => (row.lived ? [] : row.pending)))
/** Com um capítulo só, o nome dele não diz nada que a one-shot já não diga. */
export const showsChapter = (chapters: number) => chapters > 1
/** Mostrar como one-shot (DND-182): abas, selos e textos, também na aventura da biblioteca. Nunca decide o que pode ser feito. */
export const looksOneShot = ({ format }: { format?: CampaignFormat | null }) => format === "one_shot"
/** O formato e o previsto à vista: uma aventura convencional continua só como aventura (DND-182). */
export const showsPlanning = (campaign: { format?: CampaignFormat | null; kind?: string }) => campaign.kind !== "adventure" || looksOneShot(campaign)
/** A one-shot que vai à mesa: só ela é preparada pela IA e jogada. Uma aventura da biblioteca só parece uma. */
export const isOneShot = (campaign: { format?: CampaignFormat | null; kind?: string }) => looksOneShot(campaign) && campaign.kind !== "adventure"
