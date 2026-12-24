import { ALOUD_BLOCKS } from "../session-prep/constants"
import { KNOWLEDGE_STANCE_LABELS } from "../journal/knowledge"
import { COHERENCE_LIMITS as L, type CoherenceStage } from "./constants"
import { isBeing, isGone, rolesOf, type Context } from "./context"
import { linkedTo } from "./rules/quest"
import { cites, passagesOf, plainText, stampOf, wholeText } from "./text"

/** O que a IA lê de cada vez (DND-143): uma cena, um NPC em cena ou uma missão. Mudar uma cena só invalida a leitura dela. Módulo puro. */
export interface UnitPassage {
    targetId: string
    title: string
    label: string
    text: string
    /** Os jogadores ouvem ou recebem este texto. */
    shared: boolean
}
interface Base {
    /** `scene:<id>`, `npc:<id do trecho>` ou `quest:<id do registro>`. */
    id: string
    title: string
    /** Resumo do que a IA leria. Se não mudou, a leitura vale. */
    stamp: string
}
export type SceneUnit = Base & { kind: "scene"; passages: UnitPassage[]; people: { entryId: string; name: string; status: "dead" | "missing" }[]; secrets: { entryId: string; title: string; text: string }[] }
export type NpcUnit = Base & { kind: "npc"; entryId: string; name: string; passages: UnitPassage[]; known: { knowledgeId: string; stance: string; text: string; note: string }[] }
export type QuestUnit = Base & { kind: "quest"; steps: string[]; people: { entryId: string; name: string }[] }
export type CoherenceUnit = SceneUnit | NpcUnit | QuestUnit
export type UnitKind = Exclude<CoherenceStage, "simulation">

const MAX = { secrets: 12, people: 20, known: 20, text: 12_000 }
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const sealed = <T extends { id: string }>(unit: T): T & { stamp: string } => ({ ...unit, stamp: stampOf(unit) })

export function unitsOf(context: Context): CoherenceUnit[] {
    const { ahead, entries, knowledge, graph } = context
    const passages = (target: (typeof ahead)[number]): UnitPassage[] => {
        const content = target.subject.kind === "script" ? target.subject.content : null
        return passagesOf(target).map((row) => ({ targetId: target.id, title: target.title, label: row.label, text: cut(plainText(row.text), MAX.text), shared: content ? ALOUD_BLOCKS.has(content.kind) || (content.kind === "clue" && row.key === "reveals") : false }))
    }

    const scenes = [...Map.groupBy(ahead, (target) => target.scene?.id ?? target.nodeId)].flatMap(([sceneId, targets]): SceneUnit[] => {
        const texts = targets.flatMap(passages)
        if (!texts.length) return []
        const whole = targets.map(wholeText).join("\n")
        const near = new Set([...targets.flatMap((target) => rolesOf(target).map((role) => role.entryId)), ...[...entries.values()].flatMap((entry) => (cites(whole, entry) ? [entry.id] : []))])
        const people = [...near].flatMap((id) => {
            const entry = entries.get(id)
            return isGone(entry) ? [{ entryId: id, name: entry.title, status: entry.status as "dead" | "missing" }] : []
        })
        // Só os segredos que tocam em quem está na cena: a lista inteira faria a IA procurar o que não existe.
        const secrets = texts.some((row) => row.shared)
            ? [...entries.values()].filter((entry) => entry.kind === "secret" && entry.masterOnly && entry.body && (near.has(entry.id) || entry.relations.some((row) => near.has(row.entryId)) || [...near].some((id) => entries.get(id)?.relations.some((row) => row.entryId === entry.id)))).slice(0, MAX.secrets).map((entry) => ({ entryId: entry.id, title: entry.title, text: cut(plainText(entry.body), L.excerpt) }))
            : []
        const wanted = texts.filter((row) => people.length || row.shared)
        return people.length || secrets.length ? [sealed({ kind: "scene" as const, id: `scene:${sceneId}`, title: graph.tree.byId.get(sceneId)?.title ?? "", passages: wanted, people, secrets })] : []
    })

    const npcs = ahead.flatMap((target): NpcUnit[] => {
        if (target.subject.kind !== "script" || target.subject.content.kind !== "npc" || target.subject.content.ref?.type !== "entry") return []
        const entry = entries.get(target.subject.content.ref.id)
        const known = entry ? knowledge.flatMap((row) => row.npcs.flatMap((npc) => (npc.entryId === entry.id && row.text ? [{ knowledgeId: row.id, stance: KNOWLEDGE_STANCE_LABELS[npc.stance], text: cut(plainText(row.text), L.excerpt), note: npc.note }] : []))).slice(0, MAX.known) : []
        const texts = passages(target)
        return entry && known.length && texts.length ? [sealed({ kind: "npc" as const, id: `npc:${target.id}`, title: target.title, entryId: entry.id, name: entry.title, passages: texts, known })] : []
    })

    const quests = [...entries.values()].flatMap((entry): QuestUnit[] => {
        if (entry.kind !== "quest" || (entry.status && entry.status !== "active")) return []
        const steps = entry.steps.flatMap((step) => (step.done || !step.text ? [] : [step.text]))
        const linked = new Set(linkedTo(context, entry).map((row) => row.id))
        // A situação de cada um fica de fora: a etapa diz de quem precisa, viva a pessoa ou não.
        const people = [...entries.values()].filter((row) => isBeing(row) && (linked.has(row.id) || steps.some((step) => cites(step, row)))).slice(0, MAX.people).map((row) => ({ entryId: row.id, name: row.title }))
        return steps.length && people.length ? [sealed({ kind: "quest" as const, id: `quest:${entry.id}`, title: entry.title, steps, people })] : []
    })
    return [...scenes, ...npcs, ...quests]
}
