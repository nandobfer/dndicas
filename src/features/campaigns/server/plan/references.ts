import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { withBasePath } from "@/lib/base-path"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Assets } from "../../models/media"
import { Scenes } from "../../models/scenes"
import type { CampaignPlanDto, PlanContent, PlanFactDto } from "../../plan/types"
import { storyTexts } from "../../plan/story"
import { arcEntries, entriesOf } from "../../plan/view"
import { mentionDtos } from "../journal/dto"
import { journalLinkTargets } from "../journal/markdown"
import type { JournalViewer } from "../journal/visibility"

/** O que o plano cita fora dele (DND-126): entradas do diário, cenas da mesa e imagens da biblioteca, sempre desta campanha. */

const invalid = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
const cited = (content: Pick<PlanContent, "story">) => storyTexts(content.story).flatMap((text) => journalLinkTargets(text).flatMap((target) => ("entryId" in target ? [target.entryId] : [])))
type Citing = Pick<PlanContent, "nodes" | "story"> & Partial<Pick<PlanContent, "arcs">>
const idsOf = (content: Citing) => ({
    entries: new Set([...content.nodes.flatMap(entriesOf), ...(content.arcs ?? []).flatMap(arcEntries), ...cited(content)]),
    lived: new Set(content.nodes.flatMap((node) => node.entryId ?? [])),
    scenes: new Set(content.nodes.flatMap((node) => node.sceneId ?? [])),
    images: new Set(content.nodes.flatMap((node) => node.imageId ?? [])),
})

/** Só o que entrou agora precisa existir: algo removido depois não impede salvar outra alteração. */
export async function checkReferences(campaignId: string, before: PlanContent, after: PlanContent, session: ClientSession) {
    const [old, now] = [idsOf(before), idsOf(after)]
    const added = (key: keyof typeof now) => [...now[key]].filter((id) => !old[key].has(id))
    const lived = added("lived")
    if (lived.length && (await JournalEntries.countDocuments({ campaignId, deletedAt: null, happened: true, _id: { $in: lived } }).session(session)) !== lived.length) throw invalid("Só uma entrada do diário marcada como “Já aconteceu na história” conta como algo que aconteceu.")
    const entries = added("entries")
    if (entries.length && (await JournalEntries.countDocuments({ campaignId, deletedAt: null, _id: { $in: entries } }).session(session)) !== entries.length) throw invalid("Um registro ligado a este item não existe mais na campanha.")
    const scenes = added("scenes")
    if (scenes.length && (await Scenes.countDocuments({ campaignId, _id: { $in: scenes } }).session(session)) !== scenes.length) throw invalid("Esta cena da mesa não existe mais na campanha.")
    const images = added("images")
    if (images.length && (await Assets.countDocuments({ campaignId, status: "ready", mime: /^image\//, _id: { $in: images } }).session(session)) !== images.length) throw invalid("Esta imagem não está mais na biblioteca da campanha.")
}

/** Destas cenas da mesa e imagens, as que ainda existem na campanha. */
export async function aliveResources(campaignId: string, { scenes, images }: Record<"scenes" | "images", readonly string[]>, session: ClientSession): Promise<Set<string>> {
    const [tables, pictures] = [
        scenes.length ? await Scenes.find({ campaignId, _id: { $in: scenes } }).select({ _id: 1 }).session(session).lean() : [],
        images.length ? await Assets.find({ campaignId, status: "ready", mime: /^image\//, _id: { $in: images } }).select({ _id: 1 }).session(session).lean() : [],
    ]
    return new Set([...tables, ...pictures].map((row) => String(row._id)))
}

export async function readReferences(viewer: JournalViewer, content: Citing, facts: readonly PlanFactDto[] = []): Promise<Pick<CampaignPlanDto, "entries" | "scenes" | "images">> {
    const { campaignId } = viewer
    const ids = idsOf(content)
    const entries = [...new Set([...ids.entries, ...facts.flatMap((fact) => fact.refs)])].filter((id) => /^[a-f0-9]{24}$/.test(id))
    const [docs, scenes, images] = await Promise.all([
        entries.length ? JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: entries } }).select({ kind: 1, visibility: 1, "draft.title": 1, "draft.status": 1, "draft.subject": 1, "publication.version": 1 }).lean<JournalEntryDoc[]>() : [],
        ids.scenes.size ? Scenes.find({ campaignId, _id: { $in: [...ids.scenes] } }).select({ name: 1, mapId: 1, mapVersionId: 1 }).lean() : [],
        ids.images.size ? Assets.find({ campaignId, status: "ready", _id: { $in: [...ids.images] } }).select({ name: 1 }).lean() : [],
    ])
    const base = `/api/campaigns/${campaignId}`
    return {
        entries: await mentionDtos(viewer, docs),
        scenes: scenes.map((scene) => ({ id: String(scene._id), name: scene.name, thumbnailUrl: scene.mapId && scene.mapVersionId ? withBasePath(`${base}/maps/${scene.mapId}/versions/${scene.mapVersionId}/thumbnail`) : null })),
        images: images.map((image) => ({ id: String(image._id), name: image.name, thumbnailUrl: withBasePath(`${base}/media/${String(image._id)}/thumbnail`) })),
    }
}
