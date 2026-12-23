import type { AtlasLevel } from "../../../atlas/constants"
import type { ClientSession } from "mongoose"
import { ASSEMBLY_LIMITS as L } from "../../../atlas/assembly-schema"
import { JournalEntries, type JournalEntryDoc } from "../../../models/journal"
import { materials, parts, versions } from "../../../models/materials"
import { CampaignPlans, type CampaignPlanDoc } from "../../../models/plan"
import { structureItems } from "../../../models/structure"
import type { StructureContent } from "../../../structure/types"
import type { PlanContent } from "../../../plan/types"
import { planTree } from "../../../plan/tree"
import { entriesOf } from "../../../plan/view"
import { sha256 } from "../../materials/job"
import { LISTED } from "../../materials/queries"
import { contentOf as planContent } from "../../plan/plan"
import { line } from "../../structure/prompts"
import { excerptOf } from "../../world/records"

/** O que a montagem lê (DND-155): só o que já foi aprovado ou lido. Nenhum PDF é aberto de novo por causa dela. */

export interface PlaceText {
    id: string
    title: string
    names: string[]
    /** O texto do lugar com as relações nos dois sentidos: é onde o trecho citado pela IA precisa estar. */
    text: string
    digest: string
    pages: { materialId: string; version: number; page: number }[]
}
export interface SceneText {
    id: string
    title: string
    text: string
    digest: string
}

type Row = Pick<JournalEntryDoc, "_id" | "kind" | "draft">

/** Os locais do diário, em ordem de criação, com o texto que a IA lê. */
export async function loadPlaces(campaignId: string, session?: ClientSession): Promise<PlaceText[]> {
    const own = session ?? null
    const rows = await JournalEntries.find({ campaignId, deletedAt: null }).select({ kind: 1, "draft.title": 1, "draft.aliases": 1, "draft.body": 1, "draft.relations": 1 }).sort({ _id: 1 }).session(own).lean<Row[]>()
    const places = rows.filter((row) => row.kind === "location")
    if (!places.length) return []
    const titles = new Map(rows.map((row) => [String(row._id), row.draft.title]))
    const incoming = new Map<string, string[]>()
    for (const row of places) for (const relation of row.draft.relations) incoming.set(relation.entryId, [...(incoming.get(relation.entryId) ?? []), `${row.draft.title} ${relation.label ?? ""} ${titles.get(relation.entryId) ?? ""}`])
    const items = await structureItems().find({ campaignId, kind: "location", "applied.entryId": { $in: places.map((row) => String(row._id)) } }, { projection: { applied: 1, "machine.segments.sources": 1 }, session }).toArray()
    const sources = new Map(items.map((item) => [item.applied!.entryId, (item.machine as Pick<StructureContent, "segments">).segments.flatMap((segment) => segment.sources.map(({ materialId, version, part }) => ({ materialId, version, page: part })))]))
    const headings = await sectionTitles(campaignId, [...sources.values()].flatMap((list) => list.slice(0, 1)), session)
    return places.map((row): PlaceText => {
        const { title, body, aliases, relations } = row.draft
        const id = String(row._id)
        const pages = sources.get(id) ?? []
        const names = [title, ...(aliases ?? []).map((alias) => alias.name)]
        const ties = [...new Set([...relations.slice(0, L.relations).map((relation) => `${title} ${relation.label ?? ""} ${titles.get(relation.entryId) ?? ""}`), ...(incoming.get(id) ?? []).slice(0, L.relations)].map(line))]
        const section = pages[0] ? headings.get(`${pages[0].materialId}:${pages[0].version}:${pages[0].page}`) : undefined
        const text = [names.slice(1).length && `Também: ${names.slice(1).map(line).join(", ")}.`, excerptOf(body, L.text), ties.length && `Relações: ${ties.join("; ")}.`, section && `Seção do material: ${line(section)}.`].filter(Boolean).join(" ")
        return { id, title, names, text, digest: sha256(title, "\0", text), pages }
    })
}

/** Título da seção de onde cada lugar saiu. */
async function sectionTitles(campaignId: string, refs: readonly PlaceText["pages"][number][], session?: ClientSession) {
    const found = new Map<string, string>()
    if (!refs.length) return found
    const docs = await versions().find({ campaignId, $or: [...new Map(refs.map((ref) => [`${ref.materialId}:${ref.version}`, { material: ref.materialId, version: ref.version }])).values()] }, { projection: { material: 1, version: 1 }, session }).toArray()
    const byKey = new Map(docs.map((doc) => [`${doc.material}:${doc.version}`, doc._id]))
    const ids = refs.flatMap((ref) => (byKey.has(`${ref.materialId}:${ref.version}`) ? [`${byKey.get(`${ref.materialId}:${ref.version}`)}:${ref.page}`] : []))
    const rows = new Map((await parts().find({ campaignId, _id: { $in: ids } }, { projection: { headings: 1, label: 1 }, session }).toArray()).map((row) => [row._id, row]))
    for (const ref of refs) {
        const row = rows.get(`${byKey.get(`${ref.materialId}:${ref.version}`)}:${ref.page}`)
        const title = row?.headings[0]?.title
        if (title) found.set(`${ref.materialId}:${ref.version}:${ref.page}`, title)
    }
    return found
}

export const loadPlan = async (campaignId: string, session?: ClientSession): Promise<PlanContent> => planContent(await CampaignPlans.findOne({ campaignId }).session(session ?? null).lean<CampaignPlanDoc>())

/** Cenas do roteiro que não citam nenhum lugar do diário. */
export function placelessScenes(plan: PlanContent, places: ReadonlySet<string>): SceneText[] {
    const tree = planTree(plan)
    return tree.sequence
        .filter((node) => node.kind === "scene" && !entriesOf(node).some((id) => places.has(id)))
        .map((node) => {
            const text = [line(node.summary), ...tree.ancestorsOf(node.id).map((holder) => `Em ${line(holder.title)}: ${line(holder.summary)}`)].join(" ").slice(0, L.text)
            return { id: node.id, title: node.title, text, digest: sha256(node.title, "\0", text) }
        })
}

export interface MapPage {
    materialId: string
    version: number
    page: number
    title: string
    label: string
    description: string
    headings: string[]
    text: string
}
/** Páginas dos materiais de agora que a leitura reconheceu como mapa. */
export async function loadMapPages(campaignId: string): Promise<MapPage[]> {
    const docs = await materials().find({ campaignId, movedTo: { $exists: false } }, { projection: { title: 1, current: 1 } }).sort({ createdAt: 1, _id: 1 }).toArray()
    if (!docs.length) return []
    const current = await versions().find({ campaignId, $or: docs.map((doc) => ({ material: doc._id, version: doc.current })), kind: { $in: ["pdf", "image"] }, ...LISTED }, { projection: { material: 1, version: 1 } }).toArray()
    const rows = await parts().find({ campaignId, version: { $in: current.map((row) => row._id) }, "visual.map": true }, { projection: { version: 1, n: 1, label: 1, visual: 1, headings: 1, text: 1 } }).limit(500).toArray()
    return docs.flatMap((doc) => {
        const own = current.find((row) => row.material === doc._id)
        return rows
            .filter((row) => row.version === own?._id)
            .sort((a, b) => a.n - b.n)
            .map((row) => ({ materialId: doc._id, version: own!.version!, page: row.n, title: doc.title, label: row.label, description: row.visual!.description, headings: (row.headings ?? []).map((heading) => heading.title), text: line(row.text ?? "").slice(0, 400) }))
    })
}

export type LevelOf = ReadonlyMap<string, AtlasLevel | null>
