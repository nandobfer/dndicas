import { randomUUID } from "node:crypto"
import { forLevel } from "../../adventures/levels"
import { leftovers } from "../../adventures/refs"
import type { CopiedCollection } from "../../adventures/registry"
import type { CopyChoice } from "../../adventures/selection"
import type { CastMemberDoc } from "../../models/cast"
import type { PlanContent } from "../../plan/types"
import * as board from "./clean/board"
import { cleanMember, cleanNpc, cleanOccurrence } from "./clean/cast"
import type { CleanContext } from "./clean/common"
import { cleanEntry } from "./clean/journal"
import * as library from "./clean/library"
import { cleanPlan } from "./clean/plan"
import * as script from "./clean/script"
import { containerOf, type Graph } from "./graph"
import type { Remap } from "./remap"
import { creatureOf, isLasting, lastingId, type TargetState } from "./reuse"
import type { Source } from "./read"

/** Monta o que entra no destino (DND-146): limpa cada documento escolhido, troca os ids e aponta os arquivos a copiar. Módulo puro. */

export interface AssembledDoc {
    collection: CopiedCollection
    doc: { _id: unknown } & Record<string, unknown>
    from: string
    /** Id do item na primeira campanha em que existiu; nulo no que não tem identidade própria. */
    identity: string | null
}
export interface AssembledFile {
    from: string
    to: string
}
export interface Assembled {
    docs: AssembledDoc[]
    files: AssembledFile[]
    /** Já com os ids do destino e só o que é novo nele. */
    plan: PlanContent
    pacing: unknown
    houseRules: string
    /** Item do plano no destino → identidade. */
    planOrigins: { itemId: string; identity: string }[]
    /** Quem do elenco do destino passa a aparecer também nos trechos trazidos. */
    joined: { memberId: string; places: CastMemberDoc["places"] }[]
    counts: Record<string, number>
    bytes: number
    /** Tokens cuja posição de antes do jogo não existe mais. */
    lost: number
}

export interface AssembleInput {
    source: Source
    graph: Graph
    choice: CopyChoice
    remap: Remap
    /** Id na origem → id no destino, do que já está lá. */
    reused: ReadonlyMap<string, string>
    identities: ReadonlyMap<string, string>
    /** Nível em que o segundo grupo começa. Nulo: os capítulos ficam como estão. */
    level: number | null
    target: TargetState
    instance: string
    now: number
}

/** O que cada tipo de item conta para o mestre. Imagens de tokens, versões e afins só existem por causa dos outros. */
const COUNTED: Record<string, string> = { encounter: "encounters", entry: "entries", npc: "npcs", scene: "scenes", map: "maps", material: "materials", media: "media", sound: "sounds" }
const PLAN_COUNTED: Record<string, string> = { chapter: "chapters", session: "sessions", scene: "planScenes" }

export function countItems(graph: Graph, choice: Pick<CopyChoice, "going" | "shells">, skip: { has(id: string): boolean }) {
    const counts: Record<string, number> = {}
    let bytes = 0
    for (const id of choice.going) {
        const item = graph.items.get(id)
        if (!item || skip.has(id)) continue
        bytes += item.bytes
        const name = item.type === "node" ? (PLAN_COUNTED[item.kind ?? ""] ?? "planItems") : COUNTED[item.type]
        if (name) counts[name] = (counts[name] ?? 0) + 1
    }
    return { counts, bytes }
}

export class DanglingError extends Error {}

export function assemble(input: AssembleInput): Assembled {
    const { source, graph, choice, remap, reused, identities, level, target, instance, now } = input
    const { rows } = source
    /** Entra agora: escolhido e ainda não está no destino. */
    const fresh = (id: string) => choice.going.has(id) && !reused.has(id)
    const opened = (id: string) => fresh(id) && !choice.shells.has(id)

    const blocks = graph.blocks.filter((block) => (block.content.kind === "encounter" ? choice.going.has(block._id) : opened(containerOf(block))))
    // O encontro de uma cena que já está no destino só entra de novo se o mestre o escolheu.
    const staged = new Set(blocks.map((block) => block._id))
    const members = rows.campaign_cast_members.filter((row) => !reused.has(row._id) && (row.places.length ? row.places.some((place) => staged.has(place.blockId)) : opened(row.sessionId)))
    const cast = new Set(members.map((row) => row._id))
    const nodes = new Set(rows.campaign_atlas_nodes.flatMap((row) => (fresh(row.entryId) && !reused.has(String(row._id)) ? [String(row._id)] : [])))
    const versions = new Set(rows.campaign_material_versions.flatMap((row) => (row.material && choice.going.has(row.material) && !reused.has(row._id) && library.versionGoes(row) ? [row._id] : [])))
    const mapOf = new Map(rows.campaign_map_versions.map((row) => [String(row._id), row.mapId]))
    const known = [staged, cast, nodes, versions]

    const has = (id: string | null | undefined) => Boolean(id) && (choice.going.has(id!) || reused.has(id!) || known.some((ids) => ids.has(id!)))
    const ctx: CleanContext = { ownerId: source.ownerId, masterId: source.masterId, instance, now, has, foreign: (id) => source.own.has(id) && !has(id) }

    const docs: AssembledDoc[] = []
    const files = new Map<string, AssembledFile>()
    const forbidden = new Set([...source.own, source.campaignId])
    const put = (collection: CopiedCollection, row: object | null) => {
        if (!row) return null
        const doc = row as { _id: unknown; id?: unknown }
        const moved = remap.doc(doc as Record<string, unknown>) as AssembledDoc["doc"]
        moved._id = remap.docId(doc._id)
        if (leftovers(moved, forbidden).length) throw new DanglingError(collection)
        const from = isLasting(collection) ? lastingId(collection, doc) : String(doc._id)
        docs.push({ collection, doc: moved, from, identity: isLasting(collection) ? (identities.get(from) ?? from) : null })
        return moved
    }
    /** O arquivo ganha chave própria no destino: apagar de um lado não toca no outro. */
    const file = (key: string | null | undefined) => {
        if (!key) return undefined
        const to = remap.key(key)
        files.set(to, { from: key, to })
        return to
    }

    // Diário e atlas
    for (const entry of rows.campaign_journal_entries) {
        const id = String(entry._id)
        const text = graph.texts.get(id)
        if (fresh(id) && text) put("campaign_journal_entries", cleanEntry(entry, text, ctx, source.holders.get(id)))
    }
    for (const row of rows.campaign_atlas_nodes) if (nodes.has(String(row._id))) put("campaign_atlas_nodes", board.cleanAtlasNode(row, ctx))
    for (const row of rows.campaign_atlas_marks) if (nodes.has(row.nodeId)) put("campaign_atlas_marks", board.cleanAtlasMark(row, ctx))

    // Roteiro, encontros e elenco
    const sessions = new Set(blocks.flatMap((block) => block.sessionId ?? []))
    for (const row of rows.campaign_session_preps) if ((sessions.has(row._id) || opened(row._id)) && !target.prepared.has(row._id)) put("campaign_session_preps", script.cleanPrep(row, ctx))
    for (const row of blocks) put("campaign_session_blocks", script.cleanBlock(row, ctx, source.lived))
    for (const row of rows.campaign_encounters) if (staged.has(row._id)) put("campaign_encounters", script.cleanEncounter(row, ctx))
    const joined = rows.campaign_cast_members.flatMap((row) => {
        const places = reused.has(row._id) ? row.places.filter((place) => staged.has(place.blockId)) : []
        return places.length ? [{ memberId: reused.get(row._id)!, places: remap.doc(places.map((place) => ({ ...place, sceneId: has(place.sceneId) ? place.sceneId : null }))) }] : []
    })
    for (const row of members) put("campaign_cast_members", cleanMember(row, ctx))
    for (const row of rows.campaign_scene_preps) if (opened(row._id)) put("campaign_scene_preps", script.cleanScenePrep(row, ctx))
    for (const row of rows.campaign_scene_descriptions) if (opened(row._id)) put("campaign_scene_descriptions", script.cleanDescription(row, ctx))
    for (const row of rows.campaign_npcs) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_npcs", cleanNpc(row, ctx))
        if (!doc) continue
        doc.instanceNumber = row.instanceNumber + (target.creatures.get(creatureOf(row)) ?? 0)
        if (row.portraitKey) doc.portraitKey = file(row.portraitKey)
    }

    // Mapas e mesa
    const tokens = new Set<string>()
    for (const row of rows.campaign_maps) if (fresh(String(row._id))) put("campaign_maps", board.cleanMap(row, ctx))
    const numbers = new Map(target.mapVersions)
    for (const row of [...rows.campaign_map_versions].sort((a, b) => a.version - b.version)) {
        if (!fresh(String(row._id))) continue
        const next = numbers.get(row.mapId)
        if (next !== undefined) numbers.set(row.mapId, next + 1)
        put("campaign_map_versions", board.cleanMapVersion(next === undefined ? row : { ...row, version: next }, ctx))
    }
    for (const row of rows.campaign_map_assets) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_map_assets", board.cleanMapAsset(row, ctx, (id) => mapOf.get(id)))
        if (!doc) continue
        doc.storageKey = file(row.storageKey)
        doc.thumbnailKey = file(row.thumbnailKey)
        if (row.video) doc.video = { ...(doc.video as object), key: file(row.video.key), upload: remap.key(row.video.upload) }
    }
    for (const row of rows.campaign_battlemap_versions) if (fresh(row.id)) put("campaign_battlemap_versions", board.cleanBattlemap(row, ctx))
    for (const row of rows.campaign_scenes) if (fresh(String(row._id))) put("campaign_scenes", board.cleanScene(row, ctx))
    for (const row of rows.campaign_scene_barriers) if (fresh(row.sceneId)) put("campaign_scene_barriers", board.cleanBarriers(row, ctx, { played: source.touched.has(row.sceneId), stamp: row.stamp || randomUUID() }))
    for (const { row, token } of graph.tokens) if (fresh(row.sceneId) && put("campaign_scene_tokens", board.cleanToken(row, token, ctx))) tokens.add(row.id)
    for (const row of rows.campaign_cast_occurrences) if (cast.has(row._id.split(":")[0]!)) put("campaign_cast_occurrences", cleanOccurrence(row, ctx, (id) => tokens.has(id)))
    for (const row of rows.campaign_token_assets) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_token_assets", board.cleanTokenAsset(row, ctx))
        if (doc) doc.key = file(row.key)
    }
    // Uma cena que já está noutro lugar do destino não muda de lugar.
    const places = new Set(rows.campaign_places.flatMap((row) => (fresh(String(row._id)) && !row.floors.some((floor) => reused.has(floor.sceneId)) ? [String(row._id)] : [])))
    for (const row of rows.campaign_places) if (places.has(String(row._id))) put("campaign_places", board.cleanPlace(row, ctx))
    for (const row of rows.campaign_passages) if (places.has(row.placeId)) put("campaign_passages", board.cleanPassage(row, ctx))

    // Materiais, imagens e sons
    for (const row of rows.campaign_materials) if (fresh(row._id)) put("campaign_materials", library.cleanMaterial(row, ctx))
    for (const row of rows.campaign_material_versions) {
        // Versão nova de um material que o destino já tem fica de fora: lá, quem decide é o mestre.
        if (!versions.has(row._id) || reused.has(row.material!)) continue
        const doc = put("campaign_material_versions", library.cleanMaterialVersion(row, ctx))
        if (doc) doc.key = file(row.key)
    }
    for (const row of rows.campaign_material_conflicts) if (versions.has(row.a.version) || versions.has(row.b.version)) put("campaign_material_conflicts", library.cleanConflict(row, ctx))
    for (const row of rows.campaign_media_assets) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_media_assets", library.cleanMedia(row, ctx))
        if (!doc) continue
        doc.key = file(row.key)
        if (row.thumbnail) doc.thumbnail = file(row.thumbnail)
    }
    for (const row of rows.campaign_sound_tracks) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_sound_tracks", library.cleanTrack(row, ctx))
        if (doc) doc.key = file(row.key)
    }

    // Plano
    const clean = cleanPlan(graph.content, ctx, choice.shells)
    const levelled = level === null ? clean : forLevel(clean, level)
    const origins = [...levelled.nodes, ...levelled.arcs].filter((row) => !reused.has(row.id))
    const plan = remap.doc({
        ...levelled,
        nodes: levelled.nodes.filter((node) => !reused.has(node.id)),
        arcs: levelled.arcs.filter((arc) => !reused.has(arc.id)),
        paths: levelled.paths.filter((path) => !(reused.has(path.from) && reused.has(path.to))),
    })
    if (leftovers(plan, forbidden).length) throw new DanglingError("campaign_plans")

    let lost = 0
    for (const [sceneId, count] of graph.lost) if (fresh(sceneId)) lost += count
    return {
        docs,
        files: [...files.values()],
        plan,
        pacing: source.plan?.pacing ?? null,
        houseRules: source.houseRules,
        planOrigins: origins.map((row) => ({ itemId: remap.docId(row.id), identity: identities.get(row.id) ?? row.id })),
        joined,
        ...countItems(graph, choice, reused),
        lost,
    }
}
