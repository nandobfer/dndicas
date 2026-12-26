import { outcomeOfMark, type PlanReviewContent } from "../../analysis/plan-review"
import { parsePlan } from "../../analysis/schema"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { items, type Evidence } from "../../models/session-analysis"
import type { PlanKind } from "../../plan/constants"
import type { SceneMark } from "../../play/constants"
import { withoutJournalLinks } from "../journal/markdown"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { routeIn, usedScript } from "../plays/access"
import type { Draft } from "./items"
import { planPrompt } from "./prompts"
import type { AnalysisSource } from "./source"
import { coded, resolve, unique, type AiStage, type StageInput } from "./stages"

/**
 * O roteiro diante do que ocorreu (DND-132). É a única etapa que recebe o plano: nada dele passa aos textos que podem ser publicados. As
 * cenas são as do roteiro usado na partida; os marcos, os de todo o plano que ainda não aconteceram.
 */
const MILESTONES = 120

interface Target {
    id: string
    kind: PlanKind
    title: string
    summary: string
    mark: SceneMark | null
    /** Previsto para esta sessão: sem evidência, aparece como "Sem registro". */
    expected: boolean
}

export async function planTargets({ id: analysisId, campaignId, play }: Pick<AnalysisSource, "id" | "campaignId" | "play">): Promise<Target[]> {
    if (!play) return []
    const [script, doc, reviewed] = await Promise.all([usedScript(play), CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>(), items().find({ session: analysisId, stage: "plan", marked: { $exists: true } }).toArray()])
    // O que o caminho da partida deixou de fora não estava previsto (DND-175): só entra se alguém o citar.
    const out = new Set(routeIn(script)?.flatMap((scene) => (scene.out ? [scene.id] : [])))
    // A marca que veio desta revisão não é do Escudo: o item que a pôs continua respondendo por ela.
    const own = new Map(reviewed.map((item) => [String(item.machine.nodeId), item.marked!.after]))
    const content = contentOf(doc)
    const lived = await livedEntries(campaignId, content)
    const milestones = content.nodes.filter((node) => node.kind === "milestone" && !(node.entryId && lived.has(node.entryId)))
    const expected = (parentId: string | null) => play.sessionId !== null && parentId === play.sessionId
    const planned = content.nodes.find((node) => node.id === play.sessionId)
    return [
        // Só o mestre diz que a sessão terminou; a que continua outra noite não é dada como vivida.
        ...(planned && play.closing?.finished && !(planned.entryId && lived.has(planned.entryId)) ? [{ id: planned.id, kind: planned.kind, title: planned.title, summary: "", mark: "done" as const, expected: true }] : []),
        ...script.scenes.map(({ id, title, summary }): Target => ({ id, kind: "scene", title, summary, mark: own.get(id) === play.scenes[id]?.mark ? null : (play.scenes[id]?.mark ?? null), expected: !out.has(id) })),
        ...milestones
            .sort((a, b) => Number(expected(b.parentId)) - Number(expected(a.parentId)))
            .slice(0, MILESTONES)
            .map(({ id, title, summary, parentId }): Target => ({ id, kind: "milestone", title, summary, mark: null, expected: expected(parentId) })),
    ]
}

const contentFor = ({ id, kind, title }: Target): Pick<PlanReviewContent, "nodeId" | "kind" | "title"> => ({ nodeId: id, kind, title })

/** O que o mestre marcou no Escudo. Vale mesmo com a IA desligada ou em falha. */
export const markedDrafts = (targets: Target[]): Draft[] =>
    targets.flatMap((target): Draft[] => {
        if (!target.mark) return []
        const machine: PlanReviewContent = { ...contentFor(target), outcome: outcomeOfMark(target.mark), text: "", marked: true }
        return [{ section: target.kind, identity: `mark:${target.id}`, machine, evidence: [], alerts: [] }]
    })

type Output = { target: string | null; title: string; text: string; evidence: Evidence[] }[]

/** Um item por cena ou marco que ocorreu, um por improviso e "Sem registro" no que estava previsto e ninguém citou. */
export function planDrafts(targets: Target[], output: Output): Draft[] {
    const open = targets.filter((target) => !target.mark)
    const found = open.flatMap((target): Draft[] => {
        const rows = output.filter((row) => row.target === target.id)
        if (!rows.length && !target.expected) return []
        const machine: PlanReviewContent = { ...contentFor(target), outcome: rows.length ? "happened" : "unknown", text: rows.map((row) => row.text).join("\n\n"), marked: false }
        return [{ section: target.kind, identity: `node:${target.id}`, ...(rows.length ? { nature: "ocorreu" as const } : {}), machine, evidence: unique(rows.flatMap((row) => row.evidence)), alerts: [] }]
    })
    const improvised = output.flatMap(({ target, title, text, evidence }): Draft[] => {
        const machine: PlanReviewContent = { nodeId: null, kind: null, title, outcome: "improvised", text, marked: false }
        return target ? [] : [{ section: "improvised", nature: "ocorreu", machine, evidence, alerts: [] }]
    })
    return [...found, ...improvised]
}

export function planStage({ facts, events }: StageInput, all: Target[]): AiStage | null {
    const targets = all.filter((target) => target.kind !== "session")
    const { list, known } = coded(events.filter((event) => event.nature === "ocorreu"))
    if (!list.length) return null
    return {
        prompt: planPrompt(
            facts,
            targets.map((target, i) => ({ code: `N${i + 1}`, text: [target.kind === "scene" ? "cena" : "marco", target.title, withoutJournalLinks(target.summary) || "-"].join(": ") })),
            list,
        ),
        ids: [targets.map((target) => target.id), [...known.values()].map((source) => source.evidence)],
        parse: (answer): Output | null =>
            parsePlan(answer)?.flatMap(({ target, title, text, refs }) => {
                const { evidence } = resolve(refs, known)
                const code = /^N(\d+)$/.exec(target)?.[1]
                const node = code ? targets[Number(code) - 1] : undefined
                // Código que não foi oferecido não vira improviso: não dá para saber do que se trata.
                if (!evidence.length || (!node && target !== "none")) return []
                return [{ target: node?.id ?? null, title: title ?? text.slice(0, 140), text, evidence }]
            }) ?? null,
        drafts: (output) => ({ group: "plan", list: planDrafts(all, output as Output) }),
    }
}
