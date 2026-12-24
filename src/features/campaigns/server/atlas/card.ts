import { withBasePath } from "@/lib/base-path"
import { ATLAS_LIMITS } from "../../atlas/constants"
import type { AtlasCardDto, AtlasSceneDto } from "../../atlas/types"
import type { JournalEntryKind } from "../../journal/constants"
import { placeRole } from "../../journal/relations"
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

/**
 * O que do roteiro se passa no lugar, com ou sem cena na mesa. O que o roteiro e o mestre dizem hoje vale mais que o palpite da montagem:
 * ele só serve para uma cena que não cita nenhum local nem foi ligada a outro lugar.
 */
async function storyOf(campaignId: string, entryId: string, plan: PlanContent) {
    const doc = await assemblies().findOne({ _id: campaignId }, { projection: { scenes: 1 } })
    const guessed = new Set((doc?.scenes ?? []).flatMap((scene) => (scene.entryId === entryId ? [scene.id] : [])))
    const maybe = plan.nodes.filter((node) => guessed.has(node.id) && !entriesOf(node).includes(entryId))
    const [locations, nodes] = maybe.length
        ? await Promise.all([
              JournalEntries.find({ campaignId, deletedAt: null, kind: "location", _id: { $in: maybe.flatMap(entriesOf) } }).select("_id").lean(),
              AtlasNodes.find({ campaignId, entryId: { $ne: entryId }, sceneIds: { $in: maybe.flatMap((node) => node.sceneId ?? []) } }).select("sceneIds").lean(),
          ])
        : [[], []]
    const places = new Set(locations.map((row) => String(row._id)))
    const elsewhere = new Set(nodes.flatMap((node) => node.sceneIds))
    const guesses = new Set(maybe.filter((node) => !entriesOf(node).some((id) => places.has(id)) && !(node.sceneId && elsewhere.has(node.sceneId))).map((node) => node.id))
    return plan.nodes.flatMap((node) => (guesses.has(node.id) || entriesOf(node).includes(entryId) ? [{ node, guess: guesses.has(node.id) }] : []))
}
type Story = Awaited<ReturnType<typeof storyOf>>

/** Cenas que o mestre ligou ao lugar e as do roteiro que se passam nele. Uma cena excluída some da lista. */
async function scenesOf(campaignId: string, linked: readonly string[], story: Story): Promise<AtlasSceneDto[]> {
    const planned = new Map<string, boolean>()
    for (const { node, guess } of story) if (node.sceneId) planned.set(node.sceneId, guess && planned.get(node.sceneId) !== false)
    const ids = [...new Set([...linked, ...planned.keys()])]
    const rows = ids.length ? await Scenes.find({ campaignId, _id: { $in: ids } }).lean() : []
    const byId = new Map(rows.map((row) => [String(row._id), row]))
    return ids.flatMap((id): AtlasSceneDto[] => {
        const row = byId.get(id)
        if (!row) return []
        const atlas = linked.includes(id)
        return [{ id, name: row.name, revision: row.revision, thumbnailUrl: withBasePath(`/api/campaigns/${campaignId}/maps/${row.mapId}/versions/${row.mapVersionId}/thumbnail`), from: atlas ? "atlas" : "plan", ...(!atlas && planned.get(id) ? { guess: true } : {}) }]
    })
}

/** Cartão de um lugar, ou de qualquer registro marcado num mapa: só o que o leitor já lê no diário. */
export async function readCard(viewer: JournalViewer, entryId: string): Promise<AtlasCardDto> {
    const { campaignId } = viewer
    const doc = await findVisibleEntry(viewer, entryId)
    const root = viewer.owner ? "draft" : "publication"
    // A relação encerrada não diz mais quem está no lugar.
    const ties = (row: JournalEntryDoc) => (contentOf(row, viewer)?.relations ?? []).filter((relation) => !relation.until)
    const own = new Map(ties(doc).toReversed().map((relation) => [relation.entryId, relation.label]))
    for (const person of own.keys()) own.set(person, placeRole(ties(doc), person)?.label || own.get(person)!)
    const [preview, people, quests, events, atlas] = await Promise.all([
        entryPreview(viewer, entryId),
        citing(viewer, entryId, PEOPLE, { $or: [{ [`${root}.details.location`]: entryId }, { [`${root}.relations`]: { $elemMatch: { entryId, until: null } } }, { _id: { $in: [...own.keys()] } }] }),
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
            return { ...mentions.get(id)!, role: own.get(id) || ties(row).find((relation) => relation.entryId === entryId)?.label || "" }
        }),
        quests: badges(quests),
        events: badges(events),
    }
    if (!viewer.owner) return card
    const node = place ? await AtlasNodes.findOne({ campaignId, _id: place.id }).select("sceneIds mapId").lean() : null
    const cited = kindOf(doc, viewer) === "location" && !node?.mapId ? doc.draft.details?.map : null
    const map = cited ? await Maps.findOne({ campaignId, _id: cited, status: "active" }).select("name currentVersionId").lean() : null
    const plan = planContent(await CampaignPlans.findOne({ campaignId }).lean<CampaignPlanDoc>())
    const story = await storyOf(campaignId, entryId, plan)
    const scenes = await scenesOf(campaignId, node?.sceneIds ?? [], story)
    // As que ainda não estão na mesa.
    const planned = story.flatMap(({ node, guess }) => (node.kind === "scene" && !node.sceneId ? [{ id: node.id, title: node.title, guess }] : []))
    card.master = { scenes, planned, brief: excerptOf(doc.draft.body, 3000), suggestedMap: map ? { id: String(map._id), versionId: map.currentVersionId, name: map.name } : null }
    return card
}
