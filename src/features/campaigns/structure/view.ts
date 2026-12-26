import type { JournalMentionDto } from "../journal/types"
import { planIssues } from "../plan/reachability"
import type { PlanContent, PlanNode } from "../plan/types"
import type { StructureSection } from "../world/links"
import { isSheet, STORY_SECTION_LABELS, STRUCTURE_LIMITS as L, type StructureKind } from "./constants"
import type { StructureDto, StructureItemDto } from "./dto"
import { arcColor } from "./preview"
import type { StructureEdit } from "./schema"
import type { Segment, StructureContent, StructureItem } from "./types"

/** O que a revisão mostra da proposta (DND-128): o roteiro no mapa da linha do tempo, os nomes citados e o que espera decisão. Módulo puro. */

/** Para as regras compartilhadas com o servidor, que leem o que vale agora. */
export const asItem = (item: StructureItemDto): StructureItem => ({ ...item, machine: item.content, edit: null })

/** Fichas da proposta e registros da campanha, como o texto os cita. */
export function proposalMentions({ items, records }: Pick<StructureDto, "items" | "records">): JournalMentionDto[] {
    const own = items.flatMap((item) => (isSheet(item.kind) ? [{ id: item.id, kind: item.kind, title: item.content.title, status: null, portraitUrl: null }] : []))
    const ids = new Set(own.map((item) => item.id))
    return [...own, ...records.flatMap((record) => (record.entryId && !ids.has(record.entryId) ? [{ id: record.entryId, kind: record.kind, title: record.title, status: null, portraitUrl: null }] : []))]
}

/** Texto sem os links, para onde só cabe texto simples. */
export const plain = (text: string) => text.replace(/\[((?:[^[\]\\]|\\.)*)\]\([^)\n]*\)/g, "$1").replace(/\\([\\[\]])/g, "$1")
export const plainText = (segments: readonly Segment[]) => segments.map((segment) => plain(segment.text)).join("\n\n")

/** O roteiro proposto como um plano, para o mesmo mapa e a mesma lista. Aprovado aparece como preparado; o resto, como sugerido. */
export function proposalPlan({ items }: Pick<StructureDto, "items">) {
    const alive = items.filter((item) => item.status !== "rejected")
    const byOrder = (a: StructureItemDto, b: StructureItemDto) => a.content.order - b.content.order
    const chapters = alive.filter((item) => item.kind === "chapter").sort(byOrder)
    const milestones = alive.filter((item) => item.kind === "milestone" && chapters.some((chapter) => chapter.id === item.content.parent)).sort(byOrder)
    const known = new Set([...chapters, ...milestones].map((item) => item.id))
    const arcs = alive.filter((item) => item.kind === "arc").sort(byOrder)
    const node = (item: StructureItemDto, order: number): PlanNode => {
        const { content } = item
        const clause = ({ id, text }: { id: string; text: string }) => ({ id, text: plain(text), entryIds: [] })
        const requires = content.requires.filter((id) => known.has(id) && id !== item.id)
        return {
            id: item.id,
            kind: item.kind as "chapter" | "milestone",
            parentId: item.kind === "milestone" ? content.parent : null,
            order,
            title: content.title,
            summary: plainText(content.segments),
            status: item.status === "approved" ? "prepared" : "suggested",
            arcIds: content.arcs.filter((id) => arcs.some((arc) => arc.id === id)),
            involved: content.involved,
            sceneId: null,
            imageId: null,
            entryId: null,
            requires: requires.length ? [{ mode: "all", nodeIds: requires }] : [],
            milestone:
                item.kind === "milestone"
                    ? { conditions: content.conditions.map(clause), choices: content.choices.map((row) => ({ ...clause(row), targetId: row.target && known.has(row.target) ? row.target : null })), consequences: content.consequences.map(clause) }
                    : null,
            levels: content.levels,
            brief: [],
            session: null,
        }
    }
    const plan: PlanContent = {
        nodes: [...chapters.map(node), ...chapters.flatMap((chapter) => milestones.filter((item) => item.content.parent === chapter.id).map(node))],
        paths: [],
        arcs: arcs.map((item, i) => ({ id: item.id, title: item.content.title, summary: plainText(item.content.segments), color: arcColor(i) })),
        currentNodeId: null,
        story: null,
    }
    return { ...plan, issues: planIssues(plan) }
}

/** O que espera o mestre: a quem a ficha se refere, novidades das fontes e avisos. */
export function pendingDecisions(items: readonly StructureItemDto[]) {
    const open = items.filter((item) => item.status === "pending")
    return {
        targets: open.filter((item) => isSheet(item.kind) && item.target === null),
        updates: items.filter((item) => item.status === "approved" && item.update),
        news: open.filter((item) => item.news),
        alerts: open.filter((item) => item.alerts.length > 0),
    }
}

/** Texto do editor de volta em trechos: os que não mudaram continuam inteiros, para guardar a origem; o resto vira parágrafos. */
export function splitText(text: string, before: readonly string[]): string[] {
    const known = before.filter(Boolean).sort((a, b) => b.length - a.length)
    const parts: string[] = []
    for (let rest = text.trim(); rest; ) {
        const same = known.find((part) => rest === part || rest.startsWith(`${part}\n\n`))
        const gap = rest.indexOf("\n\n")
        const end = same?.length ?? (gap < 0 ? rest.length : gap)
        parts.push(rest.slice(0, end).trim())
        rest = rest.slice(end).trim()
    }
    return parts.length <= L.segments ? parts : [...parts.slice(0, L.segments - 1), parts.slice(L.segments - 1).join("\n\n")]
}

/** O que o mestre está escrevendo num item: textos inteiros e listas com um valor por linha, como na tela. */
export type ProposalForm = Omit<StructureEdit, "segments" | "steps" | "aliases"> & { text?: string; steps?: string; aliases?: string }
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean)
export const textValue = (segments: readonly Segment[]) => segments.map((segment) => segment.text).join("\n\n")

export function formEdit({ text, steps, aliases, ...rest }: ProposalForm, content: StructureContent): StructureEdit {
    return {
        ...rest,
        ...(text === undefined ? {} : { segments: splitText(text, content.segments.map((segment) => segment.text)) }),
        ...(steps === undefined ? {} : { steps: lines(steps) }),
        ...(aliases === undefined ? {} : { aliases: lines(aliases) }),
    }
}

export const titleOf = (item: Pick<StructureItemDto, "section" | "content">) => (item.section ? STORY_SECTION_LABELS[item.section] : item.content.title)

/** O que o mestre pode mudar em cada tipo. As fichas só têm os campos que a entrada do diário aproveita. */
const SHEET = ["title", "aliases", "segments"] as const
export const EDITABLE_FIELDS: Record<StructureKind, readonly Exclude<keyof StructureContent, "order">[]> = {
    story: ["segments"],
    ending: ["title", "segments"],
    arc: ["title", "segments"],
    chapter: ["title", "segments", "levels", "arcs", "involved"],
    milestone: ["title", "segments", "parent", "involved", "requires", "conditions", "choices", "consequences"],
    npc: [...SHEET, "motivation", "location", "relations"],
    faction: [...SHEET, "motivation", "relations"],
    location: [...SHEET, "relations"],
    item: [...SHEET, "relations"],
    quest: [...SHEET, "steps", "reward", "relations"],
}

/** A aba da revisão em que o item mora. */
export function sectionOf(kind: StructureKind): StructureSection {
    if (isSheet(kind)) return "elenco"
    return kind === "story" || kind === "ending" ? "historia" : "linha"
}
export const REVIEW_SECTIONS: Record<StructureSection, string> = { historia: "História", linha: "Linha do tempo", elenco: "Elenco", decisoes: "Decisões" }

/** Campos que a atualização muda, com nome para a comparação. */
export const STRUCTURE_FIELD_LABELS: Record<keyof StructureContent, string> = {
    title: "Nome",
    segments: "Texto",
    order: "Posição",
    parent: "Capítulo",
    levels: "Níveis",
    arcs: "Arcos",
    involved: "Envolvidos",
    requires: "Depende de",
    conditions: "Condições",
    choices: "Alternativas",
    consequences: "Consequências",
    motivation: "Motivação",
    aliases: "Apelidos",
    steps: "Etapas",
    reward: "Recompensa",
    location: "Local",
    relations: "Relações",
    time: "Tempo de mesa",
    outcome: "Tipo de desfecho",
}

/** Em quantos lugares diferentes dos materiais um texto se apoia. */
export const sourceCount = (segments: readonly Segment[]) => new Set(segments.flatMap(({ sources }) => sources.map((ref) => `${ref.materialId}:${ref.version}:${ref.part}`))).size
