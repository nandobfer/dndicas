import { withBasePath } from "@/lib/base-path"
import { ATLAS_LIMITS } from "../../atlas/constants"
import type { AtlasCardDto, AtlasSceneDto } from "../../atlas/types"
import type { JournalEntryKind } from "../../journal/constants"
import type { JournalMentionDto } from "../../journal/types"
import { AtlasNodes } from "../../models/atlas"
import { assemblies } from "../../models/atlas-assembly"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Maps } from "../../models/maps"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { Scenes } from "../../models/scenes"
import type { PlanContent } from "../../plan/types"
import { entriesOf } from "../../plan/view"
import { mentionDtos } from "../journal/dto"
import { findVisibleEntry } from "../journal/entries"
import { entryPreview } from "../journal/preview"
import { contentOf, journalVisibilityFilter, kindField, kindOf, recentSort, type JournalViewer } from "../journal/visibility"
import { contentOf as planContent } from "../plan/plan"
import { excerptOf } from "../world/records"
import { atOnce, loadAtlas } from "./view"

const PEOPLE: JournalEntryKind[] = ["npc", "character"]

/** As entradas visíveis ao leitor que citam o lugar. A consulta já parte do filtro do diário e, para o jogador, da cópia pública. */
const citing = (viewer: JournalViewer, entryId: string, kinds: JournalEntryKind[], where: Record<string, unknown>) =>
    JournalEntries.find({ ...journalVisibilityFilter(viewer), $and: [where], [kindField(viewer)]: { $in: kinds }, _id: { $ne: entryId } })
        .sort(recentSort(viewer))
        .limit(ATLAS_LIMITS.related)
        .lean<JournalEntryDoc[]>()

/** Cenas que o mestre ligou ao lugar e as do roteiro que o envolvem. Uma cena excluída some da lista. */
async function scenesOf(campaignId: string, entryId: string, linked: readonly string[], plan: PlanContent): Promise<AtlasSceneDto[]> {
    const planned = plan.nodes.flatMap((node) => (node.sceneId && entriesOf(node).includes(entryId) ? [node.sceneId] : []))
    const ids = [...new Set([...linked, ...planned])]
    const rows = ids.length ? await Scenes.find({ campaignId, _id: { $in: ids } }).lean() : []
    const byId = new Map(rows.map((row) => [String(row._id), row]))
    return ids.flatMap((id): AtlasSceneDto[] => {
        const row = byId.get(id)
        if (!row) return []
        return [{ id, name: row.name, revision: row.revision, thumbnailUrl: withBasePath(`/api/campaigns/${campaignId}/maps/${row.mapId}/versions/${row.mapVersionId}/thumbnail`), from: linked.includes(id) ? "atlas" : "plan" }]
    })
}

/** Cenas do roteiro que ainda não estão na mesa: as que citam o lugar e as que a montagem da IA situou nele. */
async function plannedOf(campaignId: string, entryId: string, plan: PlanContent) {
    const doc = await assemblies().findOne({ _id: campaignId }, { projection: { scenes: 1 } })
    const guessed = new Set((doc?.scenes ?? []).flatMap((scene) => (scene.entryId === entryId ? [scene.id] : [])))
    return plan.nodes.flatMap((node) => {
        if (node.kind !== "scene" || node.sceneId) return []
        const cites = entriesOf(node).includes(entryId)
        return cites || guessed.has(node.id) ? [{ id: node.id, title: node.title, guess: !cites }] : []
    })
}

/** Cartão de um lugar, ou de qualquer registro marcado num mapa: só o que o leitor já lê no diário. */
export async function readCard(viewer: JournalViewer, entryId: string): Promise<AtlasCardDto> {
    const { campaignId } = viewer
    const doc = await findVisibleEntry(viewer, entryId)
    const root = viewer.owner ? "draft" : "publication"
    const own = new Map((contentOf(doc, viewer)?.relations ?? []).map((relation) => [relation.entryId, relation.label]))
    const [preview, people, quests, events, atlas] = await Promise.all([
        entryPreview(viewer, entryId),
        citing(viewer, entryId, PEOPLE, { $or: [{ [`${root}.details.location`]: entryId }, { [`${root}.relations.entryId`]: entryId }, { _id: { $in: [...own.keys()] } }] }),
        citing(viewer, entryId, ["quest"], { [`${root}.refs`]: entryId }),
        citing(viewer, entryId, ["event", "chapter"], { [`${root}.refs`]: entryId }),
        atOnce((session) => loadAtlas(viewer, session)),
    ])
    const mentions = new Map((await mentionDtos(viewer, [...people, ...quests, ...events])).map((mention) => [mention.id, mention]))
    const badges = (docs: JournalEntryDoc[]): JournalMentionDto[] => docs.map((row) => mentions.get(String(row._id))!)
    const place = atlas.places.find((item) => item.entryId === entryId)
    const card: AtlasCardDto = {
        ...preview,
        placeId: place?.id ?? null,
        npcs: people.map((row) => {
            const id = String(row._id)
            return { ...mentions.get(id)!, role: own.get(id) || contentOf(row, viewer)?.relations.find((relation) => relation.entryId === entryId)?.label || "" }
        }),
        quests: badges(quests),
        events: badges(events),
    }
    if (!viewer.owner) return card
    const node = place ? await AtlasNodes.findOne({ campaignId, _id: place.id }).select("sceneIds mapId").lean() : null
    const cited = kindOf(doc, viewer) === "location" && !node?.mapId ? doc.draft.details?.map : null
    const map = cited ? await Maps.findOne({ campaignId, _id: cited, status: "active" }).select("name currentVersionId").lean() : null
    const plan = planContent(await CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>())
    const [scenes, planned] = await Promise.all([scenesOf(campaignId, entryId, node?.sceneIds ?? [], plan), plannedOf(campaignId, entryId, plan)])
    card.master = { scenes, planned, brief: excerptOf(doc.draft.body, 3000), suggestedMap: map ? { id: String(map._id), versionId: map.currentVersionId, name: map.name } : null }
    return card
}
