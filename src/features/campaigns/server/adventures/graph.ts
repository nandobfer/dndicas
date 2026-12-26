import type { CopyVersion } from "../../adventures/constants"
import { idsOf } from "../../adventures/refs"
import type { CopyItem, CopyItemType } from "../../adventures/selection"
import type { JournalEntryKind } from "../../journal/constants"
import type { SessionBlockDoc } from "../../models/session-prep"
import type { PlanLevels } from "../../plan/schema"
import type { PlanContent } from "../../plan/types"
import type { PlanKind } from "../../plan/constants"
import type { Token } from "../../tokens/schema"
import { blocksFor, bornInPlay, entryBaseline, planFor, type EntryChange } from "./baseline"
import { tokenBefore } from "./clean/board"
import type { EntryText } from "./clean/journal"
import { versionGoes } from "./clean/library"
import { pregenGoes } from "./clean/pregens"
import { blockGoes } from "./clean/script"
import type { Source } from "./read"

/** A preparação lida como itens que precisam uns dos outros (DND-146): é o que o mestre escolhe e o que decide o que vai junto. Módulo puro. */

export interface GraphItem extends CopyItem {
    title: string
    /** Tipo do item do plano, do registro ou do material. */
    kind?: PlanKind | JournalEntryKind | string
    /** Tamanho dos arquivos dele. */
    bytes: number
    order?: number
    levels?: PlanLevels | null
    /** Só registros: se o texto mudou com o jogo. */
    change?: EntryChange
    /** Cita personagens de jogadores: o mestre confere depois. */
    players?: boolean
}
export interface PlacedToken {
    row: Source["rows"]["campaign_scene_tokens"][number]
    token: Token
}
export interface Graph {
    version: CopyVersion
    content: PlanContent
    blocks: SessionBlockDoc[]
    items: ReadonlyMap<string, GraphItem>
    texts: ReadonlyMap<string, EntryText>
    tokens: readonly PlacedToken[]
    /** Cenas com tokens cuja posição de antes do jogo já saiu do histórico, e quantos. */
    lost: ReadonlyMap<string, number>
}

/** O item do plano que contém um bloco do roteiro. */
export const containerOf = (block: Pick<SessionBlockDoc, "sceneId" | "sessionId">) => block.sceneId ?? block.sessionId ?? ""

/** Ids soltos são vínculos; os que aparecem no meio de um texto são citações. */
function linksIn(value: unknown) {
    const needs = new Set<string>()
    const cites = new Set<string>()
    const visit = (item: unknown): void => {
        if (typeof item === "string") for (const id of idsOf(item)) (id.length === item.length ? needs : cites).add(id)
        else if (Array.isArray(item)) item.forEach(visit)
        else if (item && typeof item === "object") Object.values(item).forEach(visit)
    }
    visit(value)
    return { needs, cites }
}
const present = (...ids: (string | null | undefined)[]) => ids.filter((id): id is string => Boolean(id))

/** `current`: registros em que o mestre preferiu o texto de agora. */
export function buildGraph(source: Source, version: CopyVersion, current: ReadonlySet<string> = new Set()): Graph {
    const { rows } = source
    const content = planFor(source, version)
    const items = new Map<string, GraphItem>()
    const links = new Map<string, { needs: Set<string>; cites: Set<string> }>()
    const link = (id: string, found: { needs?: Iterable<string>; cites?: Iterable<string> }) => {
        if (!links.has(id)) links.set(id, { needs: new Set(), cites: new Set() })
        const held = links.get(id)!
        for (const need of found.needs ?? []) held.needs.add(need)
        for (const cite of found.cites ?? []) held.cites.add(cite)
    }
    const put = (id: string, type: CopyItemType, title: string, rest: Partial<GraphItem> = {}) => items.set(id, { id, type, title, bytes: 0, needs: [], cites: [], ...rest })

    // Plano e roteiro
    for (const node of content.nodes) {
        put(node.id, "node", node.title, { kind: node.kind, parentId: node.parentId, order: node.order, levels: node.levels })
        link(node.id, linksIn({ ...node, id: null, parentId: null, requires: null, entryId: null }))
    }
    const nodes = new Set(content.nodes.map((node) => node.id))
    const blocks = blocksFor(source, version).filter((block) => blockGoes(block, source.lived) && nodes.has(block.sessionId ?? "") && (!block.sceneId || nodes.has(block.sceneId)))
    /** Bloco → item que o leva. */
    const holder = new Map<string, string>()
    for (const block of blocks) {
        const fight = block.content.kind === "encounter"
        holder.set(block._id, fight ? block._id : containerOf(block))
        if (fight) put(block._id, "encounter", block.content.title || "Encontro", { kind: "encounter", parentId: containerOf(block), order: block.order })
        link(holder.get(block._id)!, linksIn(block.content))
    }
    for (const prep of rows.campaign_session_preps) if (nodes.has(prep._id)) link(prep._id, { needs: prep.config.scopes.map((scope) => scope.materialId) })
    for (const plan of rows.campaign_encounters) if (holder.has(plan._id)) link(plan._id, linksIn({ ...plan, party: null, started: null, outcome: null, runs: null }))
    for (const { _id, routes } of rows.campaign_session_routes) {
        // As cenas novas do Estendido citam registros, cenas da mesa e imagens que ainda não estão no plano.
        if (nodes.has(_id)) link(_id, linksIn(routes))
    }
    for (const member of rows.campaign_cast_members) {
        const at = new Set(member.places.flatMap((place) => holder.get(place.blockId) ?? []))
        if (!at.size && nodes.has(member.sessionId)) at.add(member.sessionId)
        const found = linksIn([member.ref?.type === "entry" ? member.ref.id : null, member.entryId, member.slots, member.sheet.choice, member.image.assetId, member.token, member.written])
        for (const id of at) link(id, found)
    }
    for (const place of rows.campaign_scene_preps) if (nodes.has(place._id)) link(place._id, { needs: linksIn([place.source, place.image, place.scene.sceneId]).needs })
    for (const text of rows.campaign_scene_descriptions) if (nodes.has(text._id)) link(text._id, linksIn([text.request, text.suggestion]))

    // Diário e atlas
    const playerEntries = new Set(rows.campaign_journal_entries.filter((doc) => doc.draft.subject?.kind === "character").map((doc) => String(doc._id)))
    const firstPlay = source.plays[0]?.startedAt ?? null
    const texts = new Map<string, EntryText>()
    for (const doc of rows.campaign_journal_entries) {
        const id = String(doc._id)
        if (doc.deletedAt || playerEntries.has(id)) continue
        const { change, before } = entryBaseline(doc, source.entryVersions.get(id) ?? [], firstPlay, version)
        const text = change === "play" && !current.has(id) ? before : { kind: doc.kind, content: doc.draft }
        if (text.content.subject?.kind === "character") continue
        texts.set(id, text)
        const { subject, attachments, details, sources: _sources, ...rest } = text.content
        const cited = idsOf([rest.title, rest.body, rest.relations, details])
        put(id, "entry", rest.title, { kind: text.kind, change, born: bornInPlay(doc, firstPlay, version), players: [...cited].some((other) => playerEntries.has(other) || source.characters.has(other)) })
        link(id, { needs: present(subject?.id, details?.map, ...attachments), cites: cited })
    }
    const placeOf = new Map(rows.campaign_atlas_nodes.map((node) => [String(node._id), node]))
    for (const node of rows.campaign_atlas_nodes)
        link(node.entryId, {
            needs: node.mapId && node.masterVersionId ? present(node.mapId, node.masterVersionId, node.playerVersionId) : [],
            cites: present(...node.sceneIds, placeOf.get(node.parentId ?? "")?.entryId),
        })
    for (const mark of rows.campaign_atlas_marks) link(placeOf.get(mark.nodeId)?.entryId ?? "", { cites: present(mark.entryId) })

    // Mesa
    const tokens: PlacedToken[] = []
    const lost = new Map<string, number>()
    for (const row of rows.campaign_scene_tokens) {
        const found = tokenBefore(row, { steps: source.tokens.get(row.id) ?? [], blanks: source.blanks })
        if (!found) continue
        const { token, sceneId } = found
        if (token === "lost") lost.set(sceneId, (lost.get(sceneId) ?? 0) + 1)
        else if (token.kind !== "character") {
            tokens.push({ row: { ...row, sceneId }, token })
            link(sceneId, { needs: token.kind === "npc" ? [token.npcId] : token.kind === "image" ? [token.assetId] : [] })
        }
    }
    for (const scene of rows.campaign_scenes) {
        const id = String(scene._id)
        put(id, "scene", scene.name)
        link(id, { needs: [scene.mapId, scene.mapVersionId] })
    }
    for (const place of rows.campaign_places) {
        const id = String(place._id)
        put(id, "place", "")
        // Um andar leva os outros: a passagem entre eles faz parte da preparação.
        link(id, { needs: place.floors.map((floor) => floor.sceneId) })
        for (const floor of place.floors) link(floor.sceneId, { needs: [id] })
    }
    for (const asset of rows.campaign_map_assets) if (asset.state === "ready") put(String(asset._id), "map-asset", "", { aside: true, bytes: (asset.size ?? 0) + (asset.video?.size ?? 0) })
    for (const row of rows.campaign_map_versions) {
        if (!items.has(row.assetId)) continue
        put(String(row._id), "map-version", "")
        link(String(row._id), { needs: [row.mapId, row.assetId] })
    }
    for (const map of rows.campaign_maps) {
        if (!items.has(map.currentVersionId)) continue
        put(String(map._id), "map", map.name)
        link(String(map._id), { needs: [map.currentVersionId] })
    }
    for (const { id, data } of rows.campaign_battlemap_versions) {
        put(id, "battlemap", data.settings.name)
        link(id, { needs: present(data.mapId, data.versionId, data.current.asset, data.accepted?.asset, data.lastSaved?.asset) })
        if (data.mapId) link(data.mapId, { needs: [id] })
    }

    // Fichas, imagens, materiais e sons
    for (const npc of rows.campaign_npcs) {
        if (!npc.active) continue
        const id = String(npc._id)
        put(id, "npc", String((npc.statBlock as { name?: unknown } | null)?.name ?? ""))
        link(id, { needs: present(npc.portraitAsset), cites: idsOf([npc.statBlock, npc.masterNotes]) })
    }
    for (const pregen of rows.campaign_pregens) {
        if (!pregenGoes(pregen)) continue
        const id = String(pregen._id)
        put(id, "pregen", pregen.sheet.name, { born: firstPlay !== null && pregen.createdAt.getTime() > firstPlay })
        link(id, { needs: present(pregen.portraitAsset), cites: idsOf([pregen.brief, pregen.sheet]) })
    }
    for (const image of rows.campaign_media_assets) if (image.status === "ready") put(String(image._id), "media", image.name, { bytes: image.size, aside: image.createdBy !== source.ownerId })
    for (const image of rows.campaign_token_assets) if (image.state === "ready") put(String(image._id), "token-asset", "", { aside: true })
    const sizes = new Map<string, number>()
    for (const row of rows.campaign_material_versions) if (versionGoes(row)) sizes.set(row.material!, (sizes.get(row.material!) ?? 0) + row.size)
    for (const material of rows.campaign_materials) {
        if (!sizes.has(material._id) && !material.movedTo) continue
        put(material._id, "material", material.title, { kind: material.category, bytes: sizes.get(material._id) ?? 0 })
        link(material._id, { needs: present(material.movedTo?.materialId) })
    }
    for (const track of rows.campaign_sound_tracks) if (track.status === "ready") put(String(track._id), "sound", track.title, { bytes: track.size })

    for (const [id, { needs, cites }] of links) {
        const item = items.get(id)
        if (!item) continue
        // Entre itens do plano, quem manda é a hierarquia.
        const goes = (other: string) => other !== id && items.has(other) && !["node", "encounter"].includes(items.get(other)!.type)
        items.set(id, { ...item, needs: [...needs].filter(goes), cites: [...cites].filter((other) => goes(other) && !needs.has(other)) })
    }
    return { version, content, blocks, items, texts, tokens, lost }
}
