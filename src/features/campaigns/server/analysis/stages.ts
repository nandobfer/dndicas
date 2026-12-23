import { MAX_HIGHLIGHTS, natureLabels, type Nature } from "../../analysis/constants"
import { isPrivateOrigin } from "../../analysis/origins"
import { parseAnalysis, parseDigest, parseFeats, parseHighlights, parsePoints, parseRecap, type DigestAnswer } from "../../analysis/schema"
import { windowsOf } from "../../analysis/windows"
import { lines, type LineDoc } from "../../models/recordings"
import type { Evidence, ItemDoc } from "../../models/session-analysis"
import { describeCombat, usable, type SessionFacts } from "./facts"
import type { Draft } from "./items"
import { loadWritten, writtenEvidence, type Written } from "./notes"
import { analysisPrompt, digestPrompt, featsPrompt, highlightsPrompt, pointsPrompt, recapPrompt, roleOf, writtenPrompt, type Coded } from "./prompts"
import { evidenceAt, evidenceKey, type AnalysisSource } from "./source"

/**
 * Etapas com IA (DND-103). Cada uma monta a entrada, valida a resposta e diz quais itens grava. O servidor decide a
 * natureza e a evidência: código citado que não existe é descartado, e `ocorreu` que cita algo que não comprova vira `intencao`.
 */
/** `private`: veio de uma anotação autorizada. Só as propostas para o diário o recebem, sempre com alerta. */
export type DigestEvent = Omit<DigestAnswer, "refs"> & { evidence: Evidence[]; private?: true }
export type RecapOutput = { title: string; summary: { text: string; evidence: Evidence[] } }
export type PointsOutput = { section: string; nature: Nature; text: string; evidence: Evidence[] }[]
export type InsightOutput = { section: string; nature: Nature; about: string; text: string; evidence: Evidence[] }[]
export type StageInput = { source: AnalysisSource; facts: SessionFacts; events: DigestEvent[]; /** Só para as propostas do diário: vieram de anotações. */ notes: DigestEvent[]; /** Resumo já gerado; `null` se a etapa dele falhou. */ recap: RecapOutput | null; insights: InsightOutput }
export type AiStage = {
    prompt: string
    /** Ids por trás dos códigos: entram no hash da entrada junto com o texto. */
    ids: unknown
    parse: (answer: string) => unknown | null
    drafts: (output: unknown) => { group: ItemDoc["group"]; list: Draft[] } | null
}

/** O que se falou e não aconteceu na história: planos, hipóteses e conversa de fora do jogo. Só o mestre vê, e nada daqui é publicado. */
export const outsideDrafts = (events: DigestEvent[]): Draft[] =>
    events.flatMap(({ nature, text, evidence, private: hidden }): Draft[] => (nature === "ocorreu" || !evidence.length ? [] : [{ section: nature, nature, machine: { text }, evidence, alerts: hidden ? ["private"] : [] }]))

export const sessionWindows = async ({ recordings }: Pick<AnalysisSource, "recordings">) => {
    const all = await lines().find({ session: { $in: recordings.map((r) => r._id) } }).sort({ at: 1, _id: 1 }).toArray()
    // O corte vem antes do filtro de falas úteis: uma correção não muda a divisão das janelas.
    return windowsOf(all, (line: LineDoc) => line.machine.text.length + 40)
}

export const unique = (evidence: Evidence[]) => [...new Map(evidence.map((e) => [evidenceKey(e), e])).values()].sort((a, b) => a.at - b.at).slice(0, 20)

type Citable = Map<string, { evidence: Evidence; proves: boolean }>
/** Uma narração não confirma o que veio de outra fala: a citação mista rebaixa o item inteiro. */
const readDigest = (known: Citable) => (answer: string) =>
    parseDigest(answer)?.map(({ refs, nature, ...event }): DigestEvent => {
        const cited = refs.flatMap((code) => known.get(code) ?? [])
        const proven = cited.length > 0 && cited.every((c) => c.proves)
        const evidence = unique(cited.map((c) => c.evidence))
        return { ...event, nature: nature === "ocorreu" && !proven ? "intencao" : nature, evidence }
    }) ?? null

type TableRow = { code: string; at: number; text: string }
function tableOf(facts: SessionFacts, from: number, to: number): TableRow[] {
    const inside = <T extends { at: number }>(list: T[]) => list.filter((row) => row.at >= from && row.at < to)
    const combat = inside(facts.combat).flatMap((fact) => {
        const text = describeCombat(fact)
        return text ? [{ at: fact.at, text }] : []
    })
    return [
        ...combat.map((row, i) => ({ ...row, code: `F${i + 1}` })),
        ...inside(facts.rolls).map((roll, i) => ({ at: roll.at, code: `R${i + 1}`, text: `${roll.actor} rolou ${roll.dice} dado(s)${roll.label ? ` (${roll.label})` : ""}: total ${roll.total}${roll.natural === 20 ? ", 20 natural" : roll.natural === 1 ? ", 1 natural" : ""}` })),
        ...inside(facts.markers).map((mark, i) => ({ at: mark.at, code: `M${i + 1}`, text: `Momento marcado pelo mestre: ${mark.title}` })),
    ].sort((a, b) => a.at - b.at)
}
const citedTable = (source: AnalysisSource, table: TableRow[]) => table.map(({ code, at }) => [code, { evidence: evidenceAt(source, at), proves: code.startsWith("F") }] as const)

/** O que o mestre escreveu, dividido como a transcrição: `w` comprova (resumo e fatos), `n` só dá contexto (anotações). */
export async function writtenWindows(source: AnalysisSource): Promise<Record<"w" | "n", Written[][]>> {
    const { proven, context } = await loadWritten(source)
    const split = (rows: Written[]) => windowsOf(rows, (row) => row.text.length + 40)
    return { w: split(proven), n: split(context) }
}
export async function writtenStage({ source, facts }: StageInput, key: string): Promise<AiStage | null> {
    const kind = key[0] as "w" | "n"
    const n = Number(key.slice(1))
    const rows = (await writtenWindows(source))[kind][n]
    if (!rows?.length) return null
    // Sem transcrição, os registros da mesa vão com o texto do mestre: nada mais os leria.
    const table = kind === "w" && n === 0 && !(await sessionWindows(source)).length ? tableOf(facts, source.startedAt, source.endedAt + 1) : []
    const list = rows.map((row, i) => ({ ...row, code: `${kind === "w" ? "S" : "A"}${i + 1}` }))
    const known: Citable = new Map([...list.map((row) => [row.code, { evidence: writtenEvidence(row), proves: true }] as const), ...citedTable(source, table)])
    // A natureza do que veio de anotação é a que o modelo leu: `private` já impede que ele conte como fato comprovado.
    const read = readDigest(known)
    return {
        prompt: writtenPrompt({ facts, rows: list, table, proves: kind === "w" }),
        ids: list.map((row) => row.ref),
        parse: (answer) => {
            const events = read(answer)
            return kind === "w" ? events : (events?.flatMap((event): DigestEvent[] => (event.evidence.length && event.nature !== "fora" ? [{ ...event, private: true }] : [])) ?? null)
        },
        drafts: () => null,
    }
}
export const isPrivateEvidence = (evidence: Evidence[]) => evidence.some((e) => isPrivateOrigin(e.from))

export async function digestStage({ source, facts }: StageInput, n: number): Promise<AiStage | null> {
    const windows = await sessionWindows(source)
    const window = windows[n]
    if (!window) return null
    const from = n ? window[0]!.at : source.startedAt
    const to = windows[n + 1]?.[0]?.at ?? source.endedAt + 1
    const coded = window.filter(usable).map((line, i) => ({ code: `L${i + 1}`, line, role: roleOf(line, facts) }))
    if (!coded.length) return null
    const table = tableOf(facts, from, to)
    const known: Citable = new Map([
        ...coded.map(({ code, line, role }) => [code, { evidence: evidenceAt(source, line.at, { id: line._id, recording: line.session }), proves: role.narration }] as const),
        ...citedTable(source, table),
    ])
    return {
        prompt: digestPrompt({ facts, startedAt: source.startedAt, lines: coded, table }),
        ids: coded.map(({ line }) => line._id),
        parse: readDigest(known),
        drafts: () => null,
    }
}

type Source = { nature: Nature; evidence: Evidence[] }
export const coded = (events: DigestEvent[]) => {
    const useful = events.filter((event) => event.nature !== "fora")
    const list: Coded[] = useful.map((event, i) => ({ code: `E${i + 1}`, text: `[${event.type}, ${natureLabels[event.nature]}] ${event.text}${event.about.length ? ` (${event.about.join(", ")})` : ""}` }))
    return { list, known: new Map<string, Source>(useful.map((event, i) => [`E${i + 1}`, event])) }
}
/** Só é fato o item cujas fontes são todas fatos: uma intenção citada junto rebaixa o conjunto. */
function settleNature(claimed: Nature, sources: Source[]): Nature {
    if (claimed !== "ocorreu") return claimed
    if (sources.length && sources.every((s) => s.nature === "ocorreu")) return "ocorreu"
    return sources.length && sources.every((s) => s.nature === "hipotese") ? "hipotese" : "intencao"
}
export const resolve = (refs: string[], known: Map<string, Source>) => {
    const sources = refs.flatMap((code) => known.get(code) ?? [])
    return { sources, evidence: unique(sources.flatMap((s) => s.evidence)) }
}
const alertsOf = (evidence: Evidence[]): Draft["alerts"] => (evidence.length ? [] : ["evidence"])

/** Distingue as sessões do mesmo dia: o título também nomeia o capítulo do diário. */
const sessionDate = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" })
/**
 * Título e resumo: o modelo só recebe o que ocorreu. O parágrafo sem fato, ou que cita algo fora da lista, sai; sem
 * nenhum, é recusado. O título não cita fontes: se algum parágrafo saiu, ele pode afirmar o mesmo e dá lugar à data.
 */
export function recapStage({ source, facts, events }: StageInput): AiStage | null {
    const { list, known } = coded(events.filter((event) => event.nature === "ocorreu"))
    if (!list.length) return null
    return {
        prompt: recapPrompt(facts, list),
        ids: [...known.values()].map((s) => s.evidence),
        parse: (answer): RecapOutput | null => {
            const value = parseRecap(answer)
            const kept = value?.summary.filter(({ refs }) => refs.length > 0 && refs.every((code) => known.has(code))) ?? []
            const { evidence } = resolve(kept.flatMap(({ refs }) => refs), known)
            if (!value || !evidence.length) return null
            const title = kept.length === value.summary.length ? value.title : `Sessão de ${sessionDate.format(source.startedAt)}`
            return { title, summary: { text: kept.map(({ text }) => text).join("\n\n").slice(0, 6000), evidence } }
        },
        drafts: (output) => {
            const { title, summary } = output as RecapOutput
            return { group: "recap", list: [{ section: "summary", identity: "summary", nature: "ocorreu", machine: { title, text: summary.text }, evidence: summary.evidence, alerts: [] }] }
        },
    }
}

/** Decisões, descobertas, ganchos e planos, cada um com a sua natureza. */
export function pointsStage({ facts, events }: StageInput): AiStage | null {
    const { list, known } = coded(events)
    if (!list.length) return null
    return {
        prompt: pointsPrompt(facts, list),
        ids: [...known.values()].map((s) => s.evidence),
        parse: (answer): PointsOutput | null =>
            parsePoints(answer)?.flatMap((item) => {
                const { sources, evidence } = resolve(item.refs, known)
                const nature = settleNature(item.nature, sources)
                if (nature === "fora") return []
                // O que não ocorreu nunca aparece como decisão, descoberta ou consequência consumada.
                const section = nature === "intencao" ? "plan" : nature === "hipotese" && !["mystery", "hook"].includes(item.section) ? "mystery" : item.section
                return [{ section, nature, text: item.text, evidence }]
            }) ?? null,
        drafts: (output) => ({
            group: "recap",
            list: (output as PointsOutput).map(({ section, nature, text, evidence }) => ({ section, nature, machine: { text }, evidence, alerts: alertsOf(evidence) })),
        }),
    }
}

export function analysisStage({ source, facts, events }: StageInput): AiStage | null {
    const { list, known } = coded(events)
    if (!list.length) return null
    const table = facts.combat.flatMap((fact) => {
        const text = describeCombat(fact)
        return text ? [{ text, evidence: [evidenceAt(source, fact.at)] }] : []
    })
    table.forEach((row, i) => known.set(`F${i + 1}`, { nature: "ocorreu", evidence: row.evidence }))
    return {
        prompt: analysisPrompt(
            facts,
            list,
            table.map((row, i) => ({ code: `F${i + 1}`, text: row.text })),
        ),
        ids: [...known.values()].map((s) => s.evidence),
        parse: (answer): InsightOutput | null =>
            parseAnalysis(answer)?.flatMap(({ refs, ...item }) => {
                const { sources, evidence } = resolve(refs, known)
                const nature = settleNature(item.nature, sources)
                return nature === "fora" ? [] : [{ ...item, nature, evidence }]
            }) ?? null,
        drafts: (output) => ({
            group: "analysis",
            list: (output as InsightOutput).map(({ section, nature, about, text, evidence }) => ({ section, nature, machine: { about, text }, evidence, alerts: alertsOf(evidence) })),
        }),
    }
}

/** Cenas para ilustrar, em ordem de destaque: só o que ocorreu, com evidência. A imagem é outra etapa. */
export function highlightsStage({ facts, events, recap }: StageInput): AiStage | null {
    const { list, known } = coded(events.filter((event) => event.nature === "ocorreu"))
    if (!list.length) return null
    type Output = { title: string; text: string; names: string[]; evidence: Evidence[] }[]
    return {
        prompt: highlightsPrompt(facts, recap?.summary.text ?? "", list),
        ids: [...known.values()].map((s) => s.evidence),
        parse: (answer): Output | null =>
            parseHighlights(answer)
                ?.flatMap(({ title, scene, about, refs }) => {
                    const { evidence } = resolve(refs, known)
                    return evidence.length ? [{ title, text: scene, names: about, evidence }] : []
                })
                .slice(0, MAX_HIGHLIGHTS) ?? null,
        drafts: (output) => ({
            group: "highlight",
            list: (output as Output).map(({ title, text, names, evidence }) => ({ section: "scene", nature: "ocorreu", machine: { title, text, names }, evidence, alerts: [] })),
        }),
    }
}

/** Feitos narrativos: exigem evidência de algo que ocorreu; sem ela, a sugestão é descartada. */
export function featsStage({ facts, events }: StageInput): AiStage | null {
    const { list, known } = coded(events)
    const players = facts.people.filter((p) => !p.owner)
    if (!list.length || !players.length) return null
    type Output = { member: { id: string; name: string }; title: string; reason: string; evidence: Evidence[] }[]
    return {
        prompt: featsPrompt(
            facts,
            players.map((p, i) => ({ code: `P${i + 1}`, text: p.name })),
            list,
        ),
        ids: [players.map((p) => p.id), [...known.values()].map((s) => s.evidence)],
        parse: (answer): Output | null => {
            const count = new Map<string, number>()
            return (
                parseFeats(answer)?.flatMap((feat) => {
                    const player = players[Number(/^P(\d+)$/.exec(feat.player)?.[1]) - 1]
                    const { sources, evidence } = resolve(feat.refs, known)
                    if (!player || !evidence.length || settleNature("ocorreu", sources) !== "ocorreu") return []
                    const used = count.get(player.id) ?? 0
                    if (used >= 2) return []
                    count.set(player.id, used + 1)
                    return [{ member: { id: player.id, name: player.name }, title: feat.title, reason: feat.reason, evidence }]
                }) ?? null
            )
        },
        drafts: (output) => ({
            group: "feat",
            list: (output as Output).map(({ member, title, reason, evidence }) => ({ section: "narrative", nature: "ocorreu", machine: { title, reason, members: [member] }, evidence, alerts: [] })),
        }),
    }
}
