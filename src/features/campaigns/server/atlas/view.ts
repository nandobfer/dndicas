import { createHash } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { projectRoute } from "../../atlas/journeys"
import type { AtlasPoint, AtlasVisibility } from "../../atlas/schema"
import { visibleTree } from "../../atlas/tree"
import type { AtlasDto, AtlasJourneyDto, AtlasMapDto, AtlasMarkDto, AtlasPlaceDto, PlayerImage } from "../../atlas/types"
import { MemberModel } from "../../models"
import { Atlases, AtlasJourneys, AtlasMarks, AtlasNodes, type AtlasJourneyDoc, type AtlasMarkDoc, type AtlasNodeDoc } from "../../models/atlas"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Maps, MapAssets, MapVersions, type Asset } from "../../models/maps"
import { Scenes } from "../../models/scenes"
import { ownerOnly } from "../journal/entries"
import { contentOf, journalVisibilityFilter, kindOf, publicOf, type JournalViewer } from "../journal/visibility"

/**
 * O atlas de cada leitor (DND-140), sempre por lista explícita de campos. Um lugar, um ponto ou uma parada só chega ao jogador quando
 * ele e a entrada do diário estão liberados para essa pessoa; o que falta não deixa contagem, lacuna nem aviso.
 */

export const placeMissing = () => new DomainError(404, "Este lugar não está no atlas.", "PLACE_NOT_FOUND")
export const DELETED_TITLE = "Registro excluído"

/** "Ver como jogador": a mesma leitura que essa pessoa faria. Só o dono pode pedir. */
export async function viewAs(viewer: JournalViewer, memberId: string | null): Promise<JournalViewer> {
    if (!memberId) return viewer
    if (!viewer.owner) throw ownerOnly()
    const member = mongoose.isObjectIdOrHexString(memberId) ? await MemberModel.findOne({ _id: memberId, campaignId: viewer.campaignId, status: "joined", role: "player" }).select("userId").lean() : null
    if (!member) throw new DomainError(404, "Este participante não está mais na campanha.", "NOT_FOUND")
    return { ...viewer, owner: false, memberId: String(member._id), userId: member.userId }
}

/**
 * Tudo o que decide o que um leitor vê sai do mesmo instante do banco: uma remoção confirmada entre duas consultas nunca mostra o ponto sem
 * a retenção dele. Dentro da sessão, as consultas vão uma de cada vez.
 */
export const atOnce = <T>(read: (session: ClientSession) => Promise<T>): Promise<T> => mongoose.connection.transaction(read, { readConcern: { level: "snapshot" } })

type Reader = Pick<JournalViewer, "campaignId" | "owner" | "memberId">
const allows = ({ mode, memberIds }: AtlasVisibility, viewer: Reader) => viewer.owner || mode === "party" || (mode === "members" && memberIds.includes(viewer.memberId))
const visibilityDto = ({ mode, memberIds }: AtlasVisibility) => ({ mode, memberIds: [...memberIds] })

export type EntryRow = Pick<JournalEntryDoc, "_id" | "kind" | "visibility" | "deletedAt" | "draft" | "publication">
/** As entradas que o leitor vê. O mestre recebe também as excluídas, para saber o que ficou sem registro. */
export async function loadEntries(viewer: Reader, ids: readonly string[], session: ClientSession): Promise<Map<string, EntryRow>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const rows = await JournalEntries.find({ ...(viewer.owner ? { campaignId: viewer.campaignId } : journalVisibilityFilter(viewer)), _id: { $in: unique } })
        .select({ kind: 1, visibility: 1, deletedAt: 1, "draft.title": 1, "publication.title": 1, "publication.kind": 1 })
        .session(session)
        .lean<EntryRow[]>()
    return new Map(rows.map((row) => [String(row._id), row]))
}
const titleOf = (row: EntryRow | undefined, viewer: Reader) => (row ? contentOf(row, viewer)?.title : undefined) ?? DELETED_TITLE
/** Alguém que recebe o item não recebe `other`. */
function narrower({ mode, memberIds }: AtlasVisibility, other: AtlasVisibility): boolean {
    if (mode === "master" || other.mode === "party") return false
    return other.mode === "master" || mode === "party" || memberIds.some((id) => !other.memberIds.includes(id))
}
const entryHidden = (visibility: AtlasVisibility, row: EntryRow | undefined) => visibility.mode !== "master" && !!row && !row.deletedAt && (!publicOf(row) || narrower(visibility, row.visibility))

export interface VersionImage {
    mapId: string
    asset: Asset & { _id: unknown }
}
export async function versionImages(campaignId: string, ids: readonly (string | null)[], session: ClientSession): Promise<Map<string, VersionImage>> {
    const wanted = [...new Set(ids.flatMap((id) => id ?? []))]
    if (!wanted.length) return new Map()
    const versions = await MapVersions.find({ campaignId, _id: { $in: wanted } }).select("mapId assetId").session(session).lean()
    const assets = await MapAssets.find({ campaignId, state: "ready", _id: { $in: versions.map((row) => row.assetId) } }).session(session).lean()
    const byId = new Map(assets.map((row) => [String(row._id), row]))
    return new Map(versions.flatMap((row) => (byId.has(row.assetId) ? [[String(row._id), { mapId: row.mapId, asset: byId.get(row.assetId)! }] as const] : [])))
}
/** A imagem do leitor. O jogador só recebe a dele, e só com a marca "Pode ir aos jogadores". */
function imageOf(node: AtlasNodeDoc, viewer: Reader, images: ReadonlyMap<string, VersionImage>) {
    const versionId = viewer.owner ? node.masterVersionId : node.playerVersionId
    const image = versionId ? images.get(versionId) : undefined
    if (!versionId || !image || image.mapId !== node.mapId || (!viewer.owner && image.asset.exposure !== "players")) return null
    return { versionId, asset: image.asset }
}

/** O que está gravado, igual para qualquer leitor. */
async function loadStored(campaignId: string, session: ClientSession) {
    const atlas = await Atlases.findOne({ campaignId }).select("withheld").session(session).lean()
    const nodes = await AtlasNodes.find({ campaignId }).sort({ order: 1, _id: 1 }).session(session).lean<AtlasNodeDoc[]>()
    const journeys = await AtlasJourneys.find({ campaignId }).sort({ _id: 1 }).session(session).lean<AtlasJourneyDoc[]>()
    return { nodes, journeys, withheld: atlas?.withheld ?? [] }
}

export async function loadAtlas(viewer: Reader, session: ClientSession, stored?: Awaited<ReturnType<typeof loadStored>>) {
    const { campaignId } = viewer
    const { nodes, journeys, withheld } = stored ?? (await loadStored(campaignId, session))
    const entries = await loadEntries(viewer, [...nodes.map((node) => node.entryId), ...journeys.flatMap((journey) => journey.stops.map((stop) => stop.entryId))], session)
    const images = await versionImages(campaignId, nodes.flatMap((node) => (viewer.owner ? [node.masterVersionId, node.playerVersionId] : [node.playerVersionId])), session)
    const places = visibleTree(
        nodes.map((node) => ({ id: String(node._id), parentId: node.parentId, entryId: node.entryId, node })),
        ({ node }) => viewer.owner || (allows(node.visibility, viewer) && entries.has(node.entryId)),
    )
    const placed = new Set(places.map((place) => place.entryId))
    // Um lugar que saiu do atlas oculto continua oculto nos pontos e nas paradas que ficaram.
    const hidden = new Set([...nodes.flatMap((node) => (placed.has(node.entryId) ? [] : [node.entryId])), ...withheld.flatMap(({ entryId, visibility }) => (allows(visibility, viewer) ? [] : [entryId]))])
    /** Uma parada some quando a entrada ou o lugar dela está oculto; as demais são renumeradas. */
    const shown = journeys
        .filter((journey) => allows(journey.visibility, viewer))
        .map((journey) => ({
            id: String(journey._id),
            journey,
            stops: journey.stops.flatMap(({ id, entryId }) => (viewer.owner || (entries.has(entryId) && !hidden.has(entryId)) ? [{ id, entryId, title: titleOf(entries.get(entryId), viewer) }] : [])),
        }))
        // Uma viagem sem nenhuma parada para mostrar não é anunciada.
        .filter(({ stops }) => viewer.owner || stops.length)
    return { places, hidden, withheld, entries, images, journeys: shown }
}
type LoadedAtlas = Awaited<ReturnType<typeof loadAtlas>>

const playerImage = (node: AtlasNodeDoc, images: ReadonlyMap<string, VersionImage>): PlayerImage => {
    const image = node.playerVersionId ? images.get(node.playerVersionId) : undefined
    return image && image.mapId === node.mapId ? (image.asset.exposure ?? "unchecked") : "none"
}

export const readAtlas = (viewer: JournalViewer): Promise<AtlasDto> => atOnce(async (session) => atlasDto(viewer, await loadAtlas(viewer, session), session))

async function atlasDto(viewer: Reader & Partial<Pick<JournalViewer, "status">>, { places, entries, images, journeys }: LoadedAtlas, session: ClientSession): Promise<AtlasDto> {
    const { campaignId, owner } = viewer
    const counts = owner ? await AtlasMarks.aggregate<{ _id: string; total: number }>([{ $match: { campaignId } }, { $group: { _id: "$nodeId", total: { $sum: 1 } } }]).session(session) : []
    const maps = owner ? await Maps.find({ campaignId, _id: { $in: places.flatMap(({ node }) => node.mapId ?? []) } }).select("name status").session(session).lean() : []
    const scenes = owner ? await Scenes.find({ campaignId, _id: { $in: places.flatMap(({ node }) => node.sceneIds) } }).select("_id").session(session).lean() : []
    const marks = new Map(counts.map((row) => [row._id, row.total]))
    const traces = journeys.flatMap(({ journey }) => journey.traces)
    const mapsById = new Map(maps.map((map) => [String(map._id), map]))
    const alive = new Set(scenes.map((scene) => String(scene._id)))
    return {
        canEdit: viewer.owner && viewer.status === "active",
        places: places.map(({ id, parentId, entryId, node }): AtlasPlaceDto => {
            const row = entries.get(entryId)
            const dto: AtlasPlaceDto = { id, entryId, parentId, level: node.level, title: titleOf(row, viewer), hasMap: !!imageOf(node, viewer, images) }
            if (!viewer.owner) return dto
            const map = node.mapId ? mapsById.get(node.mapId) : undefined
            dto.master = {
                revision: node.revision,
                visibility: visibilityDto(node.visibility),
                missing: !row || !!row.deletedAt,
                entryHidden: entryHidden(node.visibility, row),
                map: map && node.masterVersionId ? { id: String(map._id), versionId: node.masterVersionId, name: map.name, archived: map.status !== "active" } : null,
                playerVersionId: node.playerVersionId,
                playerImage: playerImage(node, images),
                marks: marks.get(id) ?? 0,
                traces: traces.filter((trace) => trace.nodeId === id).length,
                scenes: node.sceneIds.filter((scene) => alive.has(scene)).length,
            }
            return dto
        }),
        journeys: journeys.map(({ id, journey, stops }): AtlasJourneyDto => {
            const dto: AtlasJourneyDto = { id, kind: journey.kind, name: journey.name, color: journey.color, stops }
            if (viewer.owner) dto.master = { revision: journey.revision, visibility: visibilityDto(journey.visibility), stops: journey.stops, traces: journey.traces, dismissed: journey.dismissed }
            return dto
        }),
    }
}

/** O mapa de um lugar, com o que está sobre ele. */
export const readMap = (viewer: JournalViewer, nodeId: string): Promise<AtlasMapDto> =>
    atOnce(async (session) => {
        const atlas = await loadAtlas(viewer, session)
        const place = atlas.places.find(({ id }) => id === nodeId)
        if (!place) throw placeMissing()
        const marks = await AtlasMarks.find({ campaignId: viewer.campaignId, nodeId }).sort({ _id: 1 }).session(session).lean<AtlasMarkDoc[]>()
        return mapDto(viewer, atlas, place, marks, await loadEntries(viewer, marks.flatMap((mark) => mark.entryId ?? []), session))
    })

function mapDto(viewer: Reader, { places, hidden, withheld, images, journeys }: LoadedAtlas, { id: nodeId, node }: LoadedAtlas["places"][number], stored: readonly AtlasMarkDoc[], entries: ReadonlyMap<string, EntryRow>): AtlasMapDto {
    const image = imageOf(node, viewer, images)
    if (!image) return { placeId: nodeId, image: null, marks: [], routes: [] }
    const rows = stored.filter((mark) => allows(mark.visibility, viewer))
    const placeReaders = new Map([...withheld.map(({ entryId, visibility }) => [entryId, visibility] as const), ...places.map((place) => [place.entryId, place.node.visibility] as const)])
    const marks = rows.flatMap((mark): AtlasMarkDto[] => {
        const row = mark.entryId ? entries.get(mark.entryId) : undefined
        // Um lugar oculto não aparece nem pelo ponto dele em outro mapa.
        if (mark.entryId && !viewer.owner && (!row || hidden.has(mark.entryId))) return []
        const dto: AtlasMarkDto = {
            id: String(mark._id),
            shape: mark.shape,
            points: mark.points.map(({ x, y }) => ({ x, y })),
            color: mark.color,
            title: mark.entryId ? titleOf(row, viewer) : mark.label,
            entryId: mark.entryId,
            kind: row ? kindOf(row, viewer) : null,
        }
        const own = mark.entryId ? placeReaders.get(mark.entryId) : undefined
        if (viewer.owner) dto.master = { revision: mark.revision, visibility: visibilityDto(mark.visibility), label: mark.label, missing: !!mark.entryId && (!row || !!row.deletedAt), entryHidden: entryHidden(mark.visibility, row), placeHidden: !!own && narrower(mark.visibility, own) }
        return [dto]
    })
    const points = new Map<string, AtlasPoint>()
    for (const mark of marks) if (mark.shape === "point" && mark.entryId && !points.has(mark.entryId)) points.set(mark.entryId, mark.points[0]!)
    const tree = new Map(places.map(({ id, parentId, entryId }) => [id, { id, parentId, entryId }]))
    return {
        placeId: nodeId,
        // A chave só muda quando a imagem muda: não é o id da versão.
        image: { width: image.asset.width, height: image.asset.height, key: createHash("sha256").update(image.versionId).digest("hex").slice(0, 16) },
        marks,
        routes: journeys.flatMap(({ id, journey, stops }) => {
            const route = projectRoute({ nodeId, places: tree, points, stops, traces: journey.traces, order: journey.stops.map((stop) => stop.id) })
            return route.stops.length ? [{ journeyId: id, ...route }] : []
        }),
    }
}

/** Tudo o que cada jogador recebe do atlas nesta sessão, pela mesma projeção da leitura: comparar antes e depois diz quem viu algo mudar. */
export async function playerViews(campaignId: string, session: ClientSession): Promise<Map<string, string>> {
    const views = new Map<string, string>()
    const members = await MemberModel.find({ campaignId, status: "joined", role: "player" }).select("userId").session(session).lean()
    if (!members.length) return views
    const stored = await loadStored(campaignId, session)
    const marks = await AtlasMarks.find({ campaignId }).sort({ _id: 1 }).session(session).lean<AtlasMarkDoc[]>()
    const marksOf = new Map<string, AtlasMarkDoc[]>()
    for (const mark of marks) marksOf.set(mark.nodeId, [...(marksOf.get(mark.nodeId) ?? []), mark])
    for (const { _id, userId } of members) {
        const viewer: Reader = { campaignId, memberId: String(_id), owner: false }
        const atlas = await loadAtlas(viewer, session, stored)
        const entries = await loadEntries(viewer, marks.flatMap((mark) => mark.entryId ?? []), session)
        views.set(userId, JSON.stringify([await atlasDto(viewer, atlas, session), atlas.places.map((place) => mapDto(viewer, atlas, place, marksOf.get(place.id) ?? [], entries))]))
    }
    return views
}

/** O arquivo que o leitor pode abrir agora. */
export async function imageKey(viewer: JournalViewer, nodeId: string, thumbnail: boolean) {
    const { places, images } = await atOnce((session) => loadAtlas(viewer, session))
    const place = places.find(({ id }) => id === nodeId)
    const image = place && imageOf(place.node, viewer, images)
    if (!image) throw placeMissing()
    return thumbnail ? { key: image.asset.thumbnailKey, type: "image/webp" } : { key: image.asset.storageKey, type: image.asset.mimeType }
}
