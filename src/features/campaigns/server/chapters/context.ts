import type { CampaignStructurerSettings } from "@/features/ai/campaign-structurer"
import { CHAPTER_PART_LABELS } from "../../chapters/constants"
import { heldUnits, isLived } from "../../chapters/sessions"
import { effectivePart } from "../../chapters/types"
import { relevantRecords } from "../../analysis/matching"
import { Characters } from "../../models/preparation"
import type { ChapterContext, ChapterPrepDoc } from "../../models/chapters"
import { JournalStates, type JournalStateDoc, type JournalStateFields } from "../../models/journal"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { PLAN_KIND_LABELS, PLAN_SECTION_LABELS } from "../../plan/constants"
import { STORY_PART_LABELS, STORY_PARTS } from "../../plan/story"
import { planTree } from "../../plan/tree"
import type { PlanNode } from "../../plan/types"
import { entriesOf, hasHappened } from "../../plan/view"
import { loadRecords } from "../analysis/records"
import { arcsContext } from "../arcs/context"
import { withoutJournalLinks } from "../journal/markdown"
import { readFacts } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { StageError } from "../structure/job"
import { excerptOf } from "../world/records"
import { loadParts, type StoredPart } from "./parts"
import { SECRET } from "./fit"
import { plannedPartyText } from "./one-shot"
import { freezeSources } from "./scope"
import { partsNow } from "./state"

/**
 * O que a IA sabe da campanha ao preparar um capítulo (DND-129), separado por quanto vale: o que aconteceu, a situação de agora, o
 * que o mestre escreveu e o que é só plano. É montado uma vez por rodada, para que a retomada repita os mesmos pedidos. Fica inteiro
 * (DND-161): o que não couber num pedido é resumido na hora dele (`fit.ts`), nunca cortado.
 */
export const CHAPTER_RECORDS: ReadonlySet<string> = new Set(["npc", "character", "faction", "location", "item", "quest", "clue", "secret", "encounter"])

export const clean = (text: string) => withoutJournalLinks(text).replace(/\s+/g, " ").trim()
export const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text)
export const rows = (list: (string | false | null | undefined)[]) => list.filter(Boolean).join("\n")
/** Linhas inteiras até o limite. `last`: guarda as do fim, que são as mais recentes. */
export function fitRows(list: readonly string[], max: number, last = false) {
    let left = max
    const kept: string[] = []
    for (const row of last ? [...list].reverse() : list) {
        if (row.length > left) break
        left -= row.length + 1
        kept.push(row)
    }
    return (last ? kept.reverse() : kept).join("\n")
}

const STATE_LABELS: Record<keyof JournalStateFields, string> = { scene: "Cena", location: "Onde", situation: "Situação", pendingDecision: "Decisão em aberto" }
export const stateText = (state: JournalStateFields | null | undefined) => rows((Object.keys(STATE_LABELS) as (keyof JournalStateFields)[]).map((key) => state?.[key]?.trim() && `${STATE_LABELS[key]}: ${clean(state[key])}`))

export async function partyOf(campaignId: string): Promise<{ name: string; className: string; level: number }[]> {
    const docs = await Characters.find({ campaignId, active: true }).select("sheet.name sheet.class sheet.level").sort({ _id: 1 }).lean()
    return docs.map(({ sheet }) => ({ name: sheet?.name ?? "", className: sheet?.class ?? "", level: sheet?.level ?? 1 }))
}

/** O texto de uma parte ou de um item do plano numa linha. */
const partLine = (part: StoredPart) => {
    const content = effectivePart(part)
    const texts = [content.segments, content.ways, content.conditions, content.choices, content.consequences].flat().map((row) => clean(row.text))
    return `${part.section ? PLAN_SECTION_LABELS[part.section] : CHAPTER_PART_LABELS[part.kind]} — ${content.title}: ${texts.join(" ")}`
}
export const nodeLine = (node: PlanNode) => `${PLAN_KIND_LABELS[node.kind]} — ${node.title}${node.summary ? `: ${clean(node.summary)}` : ""}`
/** O papel de cada registro na lista de nomes; a ficha inteira de quem tem mais do que isso vai à parte. */
const ROLE = 200
/** Com muitos registros, a lista de nomes pode ter de ir sem os papéis: aí todos vão à parte. */
const CROWD = 120
export const sheetRows = (records: readonly { title: string; body: string }[]) => rows(records.map(({ title, body }) => clean(body).length > (records.length > CROWD ? 0 : ROLE) && `${title}: ${clean(body)}`))
export const roleText = (body: string | undefined) => excerptOf(body ?? "", ROLE)

export async function buildContext(doc: Pick<ChapterPrepDoc, "_id" | "campaignId" | "config">, settings: CampaignStructurerSettings): Promise<{ context: ChapterContext; known: ChapterPrepDoc["known"] }> {
    const { campaignId, _id: chapterId } = doc
    const [plan, state, stored, party, records, told] = await Promise.all([
        CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>(),
        JournalStates.findOne({ campaignId }).lean<JournalStateDoc>(),
        loadParts(campaignId, chapterId),
        partyOf(campaignId),
        loadRecords(campaignId, null),
        arcsContext(campaignId),
    ])
    const content = contentOf(plan)
    const tree = planTree(content)
    const chapter = tree.byId.get(chapterId)
    const facts = await readFacts(campaignId, content, true)
    const lived = new Set(facts.map((fact) => fact.entryId))
    if (chapter?.kind !== "chapter" || hasHappened(chapter, lived)) throw new StageError("access", true)
    // O texto que o mestre mudou no plano é o que a IA lê, e não o que a preparação tinha escrito.
    const { parts, places } = partsNow(stored, content, chapterId, lived)
    const held = heldUnits(content, chapterId, lived)
    const inside = tree.subtreeOf(chapterId).slice(1)

    const chapters = tree.childrenOf(null).filter((node) => node.kind === "chapter")
    const at = chapters.indexOf(chapter)
    const brief = (node: PlanNode) => rows([nodeLine(node), ...node.brief.map((block) => `- ${PLAN_SECTION_LABELS[block.section]}${block.title ? ` — ${block.title}` : ""}: ${clean([block.text, ...block.ways.map((way) => way.text)].join(" "))}`), ...tree.subtreeOf(node.id).filter((row) => row.kind === "milestone").map((row) => `- ${nodeLine(row)}`)])
    const story = content.story && rows([...STORY_PARTS.map((part) => content.story![part] && `${STORY_PART_LABELS[part]}: ${clean(content.story![part])}`), ...content.story.endings.map((ending) => `Desfecho possível — ${ending.title}: ${clean(ending.text)}`)])
    const arcs = content.arcs.filter((arc) => chapter.arcIds.includes(arc.id)).map((arc) => `Arco — ${arc.title}: ${clean(arc.summary)}`)

    // O que o mestre escreveu, travou ou mudou no plano; e o que ele criou dentro do capítulo sem a preparação.
    const byMaster = parts.filter((part) => part.status !== "rejected" && places.get(part.id) !== "removed" && !held.has(part.id) && (part.locked || part.edit || places.get(part.id) === "changed"))
    const known = new Set(parts.map((part) => part.id))
    const manual = inside.filter((node) => !known.has(node.id) && !isLived(content, node.id, lived) && !node.session)

    const cited = new Set(tree.subtreeOf(chapterId).flatMap(entriesOf))
    const usable = records.filter((record) => CHAPTER_RECORDS.has(record.kind))
    const text = [chapter.title, chapter.summary, doc.config.guidance, ...inside.flatMap((node) => [node.title, node.summary]), ...chapter.brief.flatMap((block) => [block.title, block.text])].map(clean).join("\n")
    const near = [...new Set([...usable.filter((record) => record.entry && cited.has(record.entry.id)), ...relevantRecords(usable, [], text, Infinity)])]
    // A análise não lista encontros: os desta preparação entram pela própria parte.
    const encounters = parts.filter((part) => part.applied && !records.some((record) => record.entry?.id === part.applied!.entryId))

    const context = {
        chapter: { title: chapter.title, summary: clean(chapter.summary), levels: chapter.levels ? `do ${chapter.levels.from} ao ${chapter.levels.to}` : "" },
        happened: rows([
            ...facts.map((fact) => `${fact.label ? `${fact.label} — ` : ""}${fact.title}${fact.masterOnly ? SECRET : ""}: ${fact.excerpt}`),
            ...inside.filter((node) => held.has(node.id) || isLived(content, node.id, lived)).map((node) => `Já jogado neste capítulo: ${nodeLine(node)}`),
        ]),
        now: stateText(state?.publication),
        draft: state?.dirty ? stateText(state.draft) : "",
        master: rows([...byMaster.map(partLine), ...manual.map(nodeLine)]),
        story: rows([story, ...arcs]),
        arcs: told,
        before: rows(chapters.slice(0, at).map(brief)),
        after: rows(chapters.slice(at + 1).map(nodeLine)),
        party: party.map((row) => rows([`${row.name || "Personagem"}: ${row.className || "classe não informada"}, nível ${row.level}`])).join("\n") || (doc.config.oneShot ? plannedPartyText(doc.config.oneShot.defaults) : ""),
        sheets: sheetRows(near.map((record) => ({ title: record.title, body: record.entry?.body ?? "" }))),
        records: [
            ...near.map((record) => ({ id: record.id, kind: record.kind as string, title: record.title, role: roleText(record.entry?.body), entryId: record.entry?.id ?? null })),
            ...encounters.map((part) => ({ id: `entry:${part.applied!.entryId}`, kind: part.kind as string, title: effectivePart(part).title, role: "", entryId: part.applied!.entryId })),
        ],
        chapters: chapters.filter((node) => node !== chapter).map((node) => ({ id: node.id, title: node.title })),
        milestones: chapters.slice(0, at + 1).flatMap((node) => tree.subtreeOf(node.id).filter((row) => row.kind === "milestone").map((row) => ({ id: row.id, title: row.title, own: node === chapter && !held.has(row.id) }))),
    }
    return {
        known: parts.map((part) => ({
            id: part.id,
            kind: part.kind,
            section: part.section,
            title: effectivePart(part).title,
            target: part.target,
            entryId: part.applied?.entryId ?? null,
            out: part.status === "rejected" || held.has(part.id) || places.get(part.id) === "removed",
        })),
        context: { ...context, sources: await freezeSources(doc, settings, [context.chapter.title, ...context.records.map((record) => record.title)]) },
    }
}
