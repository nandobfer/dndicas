import { playDate, type PlayWhen } from "../play/when"
import { timeText } from "../session-prep/timing"
import type { Comparison, EncounterStats, SceneStats } from "./compare"
import { TIMING, type TimingState, type TimingVersion } from "./constants"
import type { TimingDto, TimingNight, TimingRun, TimingSample, TimingScene, TimingSummaryDto } from "./types"

/** Textos da comparação de durações (DND-180). A justificativa sai das contas, sem IA. Módulo puro. */

const MINUTE = 60_000
export const count = (value: number, one: string, many: string) => `${value.toLocaleString("pt-BR")} ${value === 1 ? one : many}`
/** Tempo jogado, no minuto mais próximo. */
export const spentText = (ms: number) => (ms > 0 && ms < MINUTE / 2 ? "menos de 1 min" : timeText(Math.round(ms / MINUTE)))
const list = (parts: readonly string[]) => (parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}`)

const day = (at: number) => new Date(at).toLocaleDateString("pt-BR")
const dateOf = ({ at, when }: { at: number; when?: PlayWhen }) => playDate(at, when, day)
/** "12/03/2026 a 02/04/2026", "12/03/2026", "data desconhecida". */
export function periodText(runs: readonly Pick<TimingRun, "from" | "to">[]): string {
    if (!runs.length) return ""
    const from = runs.reduce((first, { from }) => (from.at < first.at ? from : first), runs[0]!.from)
    const to = runs.reduce((last, { to }) => (to.at > last.at ? to : last), runs[0]!.to)
    const [a, b] = [dateOf(from), dateOf(to)]
    return a === b ? a : `${a} a ${b}`
}
export const runName = (runs: readonly Pick<TimingRun, "key">[], key: string) => `Execução ${runs.findIndex((run) => run.key === key) + 1}`

export function summaryText({ measured, runs, suggestions }: TimingSummaryDto): string {
    if (!runs) return "Ainda não há sessões jogadas para comparar."
    if (!measured) return `${count(runs, "execução", "execuções")} sem duração medida`
    return [count(measured, "execução medida", "execuções medidas"), suggestions > 0 && count(suggestions, "estimativa a rever", "estimativas a rever")].filter(Boolean).join(" · ")
}

const APART: Record<Exclude<TimingState, "done" | "unplayed">, string> = { skipped: "pulada", postponed: "adiada", open: "sem conclusão", unmeasured: "sem medição" }
const VERSIONS: Record<Exclude<TimingVersion, "same">, string> = { revised: "texto revisado", changed: "outra versão da cena", mixed: "jogada em parte em outra versão", resized: "encurtada ou ampliada na partida" }
/** Por que esta execução fica fora da conta da cena. */
export const apartReason = ({ state, version }: Pick<TimingSample, "state" | "version">): string => (state !== "done" && state !== "unplayed" ? APART[state] : state === "unplayed" ? "não jogada" : version === null || version === "same" ? "sem o roteiro usado" : VERSIONS[version])
export const versionNote = ({ version }: Pick<TimingSample, "version">) => (version === "revised" ? VERSIONS.revised : null)

/** "1 pulada, 2 sem medição". */
export function apartText(stats: Pick<SceneStats, "apart">): string {
    const reasons = Map.groupBy(stats.apart, apartReason)
    return list([...reasons].map(([reason, rows]) => `${rows.length} ${reason}`))
}

/** Por que a estimativa mudaria. */
export function reasonText({ counted, median, revised, planned, long, apart }: SceneStats, minutes: number | null): string {
    const times = counted.map((sample) => sample.played).toSorted((a, b) => a - b)
    const shown = times.length > 6 ? `de ${spentText(times[0]!)} a ${spentText(times.at(-1)!)}` : list(times.map(spentText))
    const parts = [
        `Em ${count(counted.length, "execução comparável", "execuções comparáveis")}, a cena durou ${shown}${median !== null && counted.length > 2 ? ` (mediana ${spentText(median)})` : ""}.`,
        minutes === null ? "Ela ainda não tem estimativa." : `A estimativa de agora é ${timeText(minutes)}.`,
    ]
    if (long) parts.push(`Passou bem do previsto em ${long} de ${planned}.`)
    if (revised) parts.push(`O texto mudou desde ${count(revised, "execução", "execuções")}.`)
    if (apart.length) parts.push(`Fora da conta: ${apartText({ apart })}.`)
    return parts.join(" ")
}
/** O que falta para haver uma sugestão, ou por que ela não é necessária. */
export function noSuggestionText({ counted, median }: SceneStats): string {
    if (!counted.length || median === null) return "Sem execução comparável."
    if (counted.length < TIMING.sample) return `Só ${count(counted.length, "execução comparável", "execuções comparáveis")}: é pouco para sugerir outra duração.`
    return "A estimativa de agora acompanha o tempo de mesa."
}

/** "Pulada em 1 de 4 · prolongada em 2 de 3 · 1 com revisita (12 min)". */
export function frequencyText({ skipped, decided, long, planned, revisited, again }: SceneStats): string {
    return [skipped > 0 && `pulada em ${skipped} de ${decided}`, long > 0 && `prolongada em ${long} de ${planned}`, revisited > 0 && `${count(revisited, "execução", "execuções")} com revisita (${spentText(again)})`].filter(Boolean).join(" · ")
}
export const signedText = (ms: number) => `${ms < 0 ? "−" : "+"}${spentText(Math.abs(ms))}`

/** "12/03/2026: previsto 2 h, de mesa 2 h 15 min (+15 min) · 3 de 3 cenas jogadas · terminada". A diferença só aparece quando a noite foi até o fim do que estava previsto, com um previsto só. */
export function nightText({ at, when, measured, finished, scenes, reached, changed, planned, missing, played, idle }: TimingNight): string {
    const spent = measured ? `de mesa ${spentText(played)}${finished && played > 0 && planned !== null && !missing ? ` (${signedText(played - planned)})` : ""}` : "sem medição"
    const parts = [
        [planned !== null && `previsto ${spentText(planned)}`, spent].filter(Boolean).join(", "),
        changed && "o roteiro mudou durante a noite, sem um previsto só para comparar",
        planned !== null && missing > 0 && `${count(missing, "cena", "cenas")} sem estimativa`,
        idle > 0 && `${spentText(idle)} sem cena conhecida`,
        scenes !== 0 && (measured || reached > 0) && `${scenes === null ? "" : `${reached} de `}${count(scenes ?? reached, "cena jogada", "cenas jogadas")}`,
        finished === null ? "não diz se terminou" : finished ? "terminada" : "encerrada antes do fim",
    ]
    return `${dateOf({ at, ...(when ? { when } : {}) })}: ${parts.filter(Boolean).join(" · ")}`
}

export const encounterText = ({ fights, median, estimate }: EncounterStats) => `${count(fights, "luta", "lutas")}: ${spentText(median * MINUTE)} de mesa, ${spentText(estimate * MINUTE)} estimados`

/** O que impede de tirar conclusões, do mais ao menos importante. */
export function warningsOf({ runs, open }: Pick<TimingDto, "runs" | "open">, { runs: totals, covered, scenes, complete }: Comparison): string[] {
    const measured = totals.filter((run) => run.scenes > 0).length
    const warnings: string[] = []
    if (!measured) warnings.push("Nenhuma execução desta aventura tem cenas medidas que possam ser comparadas com o roteiro de agora.")
    else if (measured < TIMING.sample) warnings.push("Há uma só execução comparável. Ela mostra como foi aquela mesa, e não quanto a aventura costuma durar.")
    if (measured && !complete) warnings.push("Nenhuma execução foi medida do começo ao fim: os totais são a soma das cenas medidas, e não a duração da aventura.")
    if (measured && covered < scenes) warnings.push(`${count(scenes - covered, "cena não tem", "cenas não têm")} execução comparável.`)
    const blind = runs.reduce((sum, run) => sum + run.unmeasured, 0)
    if (blind) warnings.push(`${count(blind, "sessão foi jogada", "sessões foram jogadas")} sem medir o tempo.`)
    if (open) warnings.push("Uma partida em andamento só entra depois de encerrada.")
    return warnings
}

/** O que acontece com os caminhos quando a duração da cena muda. */
export const ROUTE_NOTE = "Os caminhos Essencial e Estendido que mexem nestas cenas vão avisar que a cena mudou. Confira-os antes de jogar."
export const isApplicable = (scene: Pick<TimingScene, "played">) => !scene.played
