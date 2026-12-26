import { randomUUID } from "node:crypto"
import type { MissingKind } from "../../adventures/constants"
import { forLevel } from "../../adventures/levels"
import { leftovers } from "../../adventures/refs"
import type { CopiedCollection } from "../../adventures/registry"
import type { CopyChoice } from "../../adventures/selection"
import type { PlanFill, PlanOrigin } from "../../models/adventures"
import type { CastMemberDoc } from "../../models/cast"
import { impossibleNodes } from "../../plan/reachability"
import { planTree } from "../../plan/tree"
import type { PlanContent, PlanNode } from "../../plan/types"
import type { SessionBlockDoc } from "../../models/session-prep"
import { scenePrint } from "../../session-routes/effective"
import * as board from "./clean/board"
import { cleanMember, cleanNpc, cleanOccurrence } from "./clean/cast"
import type { CleanContext } from "./clean/common"
import { cleanEntry } from "./clean/journal"
import * as library from "./clean/library"
import { cleanPlan } from "./clean/plan"
import { cleanPregen } from "./clean/pregens"
import { cleanRoutes } from "./clean/routes"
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
    /** O que o arquivo é, para dizer ao mestre o que faltou. */
    kind: MissingKind
    title: string
}
export interface Assembled {
    docs: AssembledDoc[]
    files: AssembledFile[]
    /** Já com os ids do destino e só o que é novo nele. */
    plan: PlanContent
    pacing: unknown
    houseRules: string
    /** Item do plano no destino → identidade. */
    planOrigins: PlanOrigin[]
    /** O que falta em itens do plano que o destino só tinha como lugar de outros. */
    fills: PlanFill[]
    /** Do que entra ou é completado, o que já nunca acontecia no plano inteiro da origem, antes de separar o que foi escolhido. */
    impossible: string[]
    /** Quem do elenco do destino passa a aparecer também nos trechos trazidos. */
    joined: { memberId: string; places: CastMemberDoc["places"] }[]
    counts: Record<string, number>
    bytes: number
    /** Tokens cuja posição de antes do jogo não existe mais. */
    lost: number
    /** Escolhidos que não entram: falta algo sem o qual não existem, como o mapa de uma cena da mesa. */
    dropped: ReadonlySet<string>
    /** Cenas do plano e encontros que entram sem a cena da mesa ou o mapa que tinham. */
    unplaced: string[]
}

export interface AssembleInput {
    source: Source
    graph: Graph
    choice: CopyChoice
    remap: Remap
    /** Id na origem → id no destino, do que já está lá. */
    reused: ReadonlyMap<string, string>
    identities: ReadonlyMap<string, string>
    /** Itens do plano que a própria origem só tem como lugar de outros. */
    partial: ReadonlySet<string>
    /** Itens que o destino só tem como lugar de outros e que agora vão inteiros. */
    filling: ReadonlySet<string>
    /** Nível em que o segundo grupo começa. Nulo: os capítulos ficam como estão. */
    level: number | null
    target: TargetState
    instance: string
    now: number
    /** Arquivos da origem que não existem mais e sem os quais o mestre mandou seguir. */
    absent?: ReadonlySet<string>
    /** Impressão de cada cena do plano na versão escolhida, antes da revisão de texto (`scenePrints`). */
    prints?: ReadonlyMap<string, string>
}

/** O que cada tipo de item conta para o mestre. Imagens de tokens, versões e afins só existem por causa dos outros. */
const COUNTED: Record<string, string> = { encounter: "encounters", entry: "entries", npc: "npcs", scene: "scenes", map: "maps", material: "materials", media: "media", sound: "sounds", pregen: "pregens" }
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

/** Sem identidade própria, mas outros documentos apontam para eles. */
const HELD: ReadonlySet<CopiedCollection> = new Set(["campaign_cast_members", "campaign_atlas_nodes"])

/** De quais itens do plano este depende. */
export const requiredBy = (node: Pick<PlanNode, "requires">) => [...new Set(node.requires.flatMap((group) => group.nodeIds))]

export class DanglingError extends Error {}

type PrintBlock = Pick<SessionBlockDoc, "_id" | "sceneId" | "order" | "content" | "locked" | "removed">
/** A impressão das cenas, na mesma conta da tela dos caminhos. */
export const scenePrints = (nodes: readonly PlanNode[], blocks: readonly PrintBlock[]): Map<string, string> => {
    const rows = blocks.map(({ _id: id, ...block }) => ({ id, ...block }))
    return new Map(nodes.flatMap((node) => (node.kind === "scene" ? [[node.id, scenePrint(node, rows)] as const] : [])))
}

/** Sem o arquivo principal, o item não existe. Miniatura, retrato e vídeo são acessórios: o item vai sem eles. */
function lostWith(absent: ReadonlySet<string>, { rows }: Source): string[] {
    if (!absent.size) return []
    const versions = rows.campaign_material_versions.filter((row) => absent.has(row.key))
    const current = new Set(versions.map((row) => `${row.material}:${row.version}`))
    return [
        ...versions.map((row) => row._id),
        // Uma versão antiga pode faltar; sem a de agora, não há material.
        ...rows.campaign_materials.flatMap((row) => (current.has(`${row._id}:${row.current}`) ? [row._id] : [])),
        ...[...rows.campaign_map_assets.map((row) => [row._id, row.storageKey]), ...rows.campaign_media_assets.map((row) => [row._id, row.key]), ...rows.campaign_token_assets.map((row) => [row._id, row.key]), ...rows.campaign_sound_tracks.map((row) => [row._id, row.key])].flatMap(([id, key]) => (absent.has(String(key)) ? [String(id)] : [])),
    ]
}

/**
 * Um item escolhido pode não ter como existir: uma cena da mesa sem o mapa. Quem apontava para ele é montado de novo sem o vínculo, até que
 * só sobrem ligações com o que entra de verdade ou já está no destino.
 */
export function assemble(input: AssembleInput): Assembled {
    const dropped = new Set(lostWith(input.absent ?? new Set(), input.source))
    for (;;) {
        const { size } = dropped
        const assembled = assembleOnce(input, dropped)
        if (dropped.size === size) return assembled
    }
}

function assembleOnce({ source, graph, choice, remap, reused, identities, partial, filling, level, target, instance, now, absent = new Set(), prints = new Map() }: AssembleInput, dropped: Set<string>): Assembled {
    const { rows } = source
    /** Entra agora: escolhido e ainda não está no destino. */
    const fresh = (id: string) => choice.going.has(id) && !reused.has(id) && !dropped.has(id)
    /** O que está escrito no item do plano entra: ele é novo ou só o lugar dele tinha vindo. */
    const opened = (id: string) => (fresh(id) || filling.has(id)) && !choice.shells.has(id)

    // Um trecho que já veio fica como está no destino, com o que aquele grupo mudou.
    const blocks = graph.blocks.filter((block) => !reused.has(block._id) && !dropped.has(block._id) && (block.content.kind === "encounter" ? choice.going.has(block._id) : opened(containerOf(block))))
    const staged = new Set(blocks.map((block) => block._id))
    const members = rows.campaign_cast_members.filter((row) => !reused.has(row._id) && !dropped.has(row._id) && (row.places.length ? row.places.some((place) => staged.has(place.blockId)) : opened(row.sessionId)))
    const cast = new Set(members.map((row) => row._id))
    const nodes = new Set(rows.campaign_atlas_nodes.flatMap((row) => (fresh(row.entryId) && !reused.has(String(row._id)) && !dropped.has(String(row._id)) ? [String(row._id)] : [])))
    // Versão nova de um material que o destino já tem fica de fora: lá, quem decide é o mestre.
    const versions = new Set(rows.campaign_material_versions.flatMap((row) => (row.material && fresh(row.material) && !reused.has(row._id) && !dropped.has(row._id) && library.versionGoes(row) ? [row._id] : [])))
    const titles = new Map(rows.campaign_materials.map((row) => [row._id, row.title]))
    const maps = new Map(rows.campaign_maps.map((row) => [String(row._id), row.name]))
    /** Imagem → nome do mapa dela. */
    const mapNames = new Map(rows.campaign_map_versions.map((row) => [row.assetId, maps.get(row.mapId) ?? ""]))
    const mapOf = new Map(rows.campaign_map_versions.map((row) => [String(row._id), row.mapId]))
    const known = [staged, cast, nodes, versions]

    const has = (id: string | null | undefined) => Boolean(id) && !dropped.has(id!) && (choice.going.has(id!) || reused.has(id!) || known.some((ids) => ids.has(id!)))
    const ctx: CleanContext = { ownerId: source.ownerId, masterId: source.masterId, instance, now, has, foreign: (id) => source.own.has(id) && !has(id) }

    const docs: AssembledDoc[] = []
    const files = new Map<string, AssembledFile>()
    const forbidden = new Set([...source.own, source.campaignId])
    const put = (collection: CopiedCollection, before: object, row: object | null) => {
        if (!row) {
            if (isLasting(collection) || HELD.has(collection)) dropped.add(lastingId(collection, before as { _id: unknown }))
            return null
        }
        const doc = row as { _id: unknown; id?: unknown }
        const moved = remap.doc(doc as Record<string, unknown>) as AssembledDoc["doc"]
        moved._id = remap.docId(doc._id)
        if (leftovers(moved, forbidden).length) throw new DanglingError(collection)
        const from = isLasting(collection) ? lastingId(collection, doc) : String(doc._id)
        docs.push({ collection, doc: moved, from, identity: isLasting(collection) ? (identities.get(from) ?? from) : null })
        return moved
    }
    /** O arquivo ganha chave própria no destino: apagar de um lado não toca no outro. */
    const file = (key: string | null | undefined, kind: MissingKind, title = "") => {
        if (!key || absent.has(key)) return undefined
        const to = remap.key(key)
        files.set(to, { from: key, to, kind, title })
        return to
    }

    // Diário e atlas
    for (const entry of rows.campaign_journal_entries) {
        const id = String(entry._id)
        const text = graph.texts.get(id)
        if (fresh(id) && text) put("campaign_journal_entries", entry, cleanEntry(entry, text, ctx, source.holders.get(id)))
    }
    for (const row of rows.campaign_atlas_nodes) if (nodes.has(String(row._id))) put("campaign_atlas_nodes", row, board.cleanAtlasNode(row, ctx))
    for (const row of rows.campaign_atlas_marks) if (nodes.has(row.nodeId)) put("campaign_atlas_marks", row, board.cleanAtlasMark(row, ctx))

    // Roteiro, encontros e elenco
    const sessions = new Set(blocks.flatMap((block) => block.sessionId ?? []))
    for (const row of rows.campaign_session_preps) if ((sessions.has(row._id) || opened(row._id)) && !target.prepared.has(`campaign_session_preps:${row._id}`)) put("campaign_session_preps", row, script.cleanPrep(row, ctx))
    for (const row of blocks) put("campaign_session_blocks", row, script.cleanBlock(row, ctx, source.lived))
    for (const row of rows.campaign_encounters) if (staged.has(row._id)) put("campaign_encounters", row, script.cleanEncounter(row, ctx))
    const joined = rows.campaign_cast_members.flatMap((row) => {
        const places = reused.has(row._id) ? row.places.filter((place) => staged.has(place.blockId)) : []
        return places.length ? [{ memberId: reused.get(row._id)!, places: remap.doc(places.map((place) => ({ ...place, sceneId: has(place.sceneId) ? place.sceneId : null }))) }] : []
    })
    for (const row of members) put("campaign_cast_members", row, cleanMember({ ...row, places: row.places.filter((place) => !reused.has(place.blockId)) }, ctx))
    for (const row of rows.campaign_scene_preps) if (opened(row._id) && !target.prepared.has(`campaign_scene_preps:${row._id}`)) put("campaign_scene_preps", row, script.cleanScenePrep(row, ctx))
    for (const row of rows.campaign_scene_descriptions) if (opened(row._id) && !target.prepared.has(`campaign_scene_descriptions:${row._id}`)) put("campaign_scene_descriptions", row, script.cleanDescription(row, ctx))
    for (const row of rows.campaign_npcs) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_npcs", row, cleanNpc(row, ctx))
        if (!doc) continue
        doc.instanceNumber = row.instanceNumber + (target.creatures.get(creatureOf(row)) ?? 0)
        const portrait = file(row.portraitKey, "npc-portrait", graph.items.get(String(row._id))?.title)
        if (portrait) doc.portraitKey = portrait
        else for (const field of ["portraitKey", "portraitAsset", "portraitFrame"]) delete doc[field]
    }
    for (const row of rows.campaign_pregens) {
        if (!fresh(String(row._id))) continue
        const pictured = row.portraitKey && absent.has(row.portraitKey) ? { ...row, portraitKey: undefined } : row
        const doc = put("campaign_pregens", row, cleanPregen(pictured, ctx))
        if (doc?.portraitKey) doc.portraitKey = file(row.portraitKey, "pregen-portrait", row.sheet.name)
    }

    // Mapas e mesa
    const tokens = new Set<string>()
    for (const row of rows.campaign_maps) if (fresh(String(row._id))) put("campaign_maps", row, board.cleanMap(row, ctx))
    const numbers = new Map(target.mapVersions)
    for (const row of [...rows.campaign_map_versions].sort((a, b) => a.version - b.version)) {
        if (!fresh(String(row._id))) continue
        const next = numbers.get(row.mapId)
        if (next !== undefined) numbers.set(row.mapId, next + 1)
        put("campaign_map_versions", row, board.cleanMapVersion(next === undefined ? row : { ...row, version: next }, ctx))
    }
    for (const row of rows.campaign_map_assets) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_map_assets", row, board.cleanMapAsset(row, ctx, (id) => mapOf.get(id)))
        if (!doc) continue
        const title = mapNames.get(String(row._id))
        doc.storageKey = file(row.storageKey, "map", title)
        doc.thumbnailKey = file(row.thumbnailKey, "map-thumbnail", title) ?? doc.storageKey
        const video = file(row.video?.key, "map-video", title)
        if (row.video && video) doc.video = { ...(doc.video as object), key: video, upload: remap.key(row.video.upload) }
        else delete doc.video
    }
    for (const row of rows.campaign_battlemap_versions) if (fresh(row.id)) put("campaign_battlemap_versions", row, board.cleanBattlemap(row, ctx))
    for (const row of rows.campaign_scenes) if (fresh(String(row._id))) put("campaign_scenes", row, board.cleanScene(row, ctx))
    for (const row of rows.campaign_scene_barriers) if (fresh(row.sceneId)) put("campaign_scene_barriers", row, board.cleanBarriers(row, ctx, { played: source.touched.has(row.sceneId), stamp: row.stamp || randomUUID() }))
    for (const { row, token } of graph.tokens) if (fresh(row.sceneId) && put("campaign_scene_tokens", row, board.cleanToken(row, token, ctx))) tokens.add(row.id)
    for (const row of rows.campaign_cast_occurrences) if (cast.has(row._id.split(":")[0]!)) put("campaign_cast_occurrences", row, cleanOccurrence(row, ctx, (id) => tokens.has(id)))
    for (const row of rows.campaign_token_assets) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_token_assets", row, board.cleanTokenAsset(row, ctx))
        if (doc) doc.key = file(row.key, "token")
    }
    // Uma cena que já está noutro lugar do destino não muda de lugar.
    const places = new Set(rows.campaign_places.flatMap((row) => (fresh(String(row._id)) && !row.floors.some((floor) => reused.has(floor.sceneId)) ? [String(row._id)] : [])))
    for (const row of rows.campaign_places) if (places.has(String(row._id))) put("campaign_places", row, board.cleanPlace(row, ctx))
    for (const row of rows.campaign_passages) if (places.has(row.placeId)) put("campaign_passages", row, board.cleanPassage(row, ctx))

    // Materiais, imagens e sons
    for (const row of rows.campaign_materials) if (fresh(row._id)) put("campaign_materials", row, library.cleanMaterial(row, ctx))
    for (const row of rows.campaign_material_versions) {
        if (!versions.has(row._id)) continue
        const doc = put("campaign_material_versions", row, library.cleanMaterialVersion(row, ctx))
        if (doc) doc.key = file(row.key, "material", titles.get(row.material ?? ""))
    }
    for (const row of rows.campaign_material_conflicts) if (versions.has(row.a.version) || versions.has(row.b.version)) put("campaign_material_conflicts", row, library.cleanConflict(row, ctx))
    for (const row of rows.campaign_media_assets) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_media_assets", row, library.cleanMedia(row, ctx))
        if (!doc) continue
        doc.key = file(row.key, "image", row.name)
        const thumbnail = file(row.thumbnail, "image-thumbnail", row.name)
        if (thumbnail) doc.thumbnail = thumbnail
        else delete doc.thumbnail
    }
    for (const row of rows.campaign_sound_tracks) {
        if (!fresh(String(row._id))) continue
        const doc = put("campaign_sound_tracks", row, library.cleanTrack(row, ctx))
        if (doc) doc.key = file(row.key, "sound", row.title)
    }

    // Plano
    /** Fica no destino como está: nada do que está escrito nele na origem entra. */
    const settled = (id: string) => reused.has(id) && !filling.has(id)
    const clean = cleanPlan(graph.content, ctx, new Set([...choice.shells, ...graph.content.nodes.flatMap((node) => (settled(node.id) ? [node.id] : []))]))
    const levelled = level === null ? clean : forLevel(clean, level)
    const origins = [...levelled.nodes, ...levelled.arcs].filter((row) => !reused.has(row.id))
    const plan = remap.doc({
        ...levelled,
        nodes: levelled.nodes.filter((node) => !reused.has(node.id)),
        arcs: levelled.arcs.filter((arc) => !reused.has(arc.id)),
        paths: levelled.paths.filter((path) => !(reused.has(path.from) && reused.has(path.to))),
    })
    const fills = remap.doc(levelled.nodes.filter((node) => filling.has(node.id)).map((node) => ({ node, whole: !partial.has(node.id) })))
    const arriving = new Set([...plan.nodes, ...fills.map(({ node }) => node)].map((node) => node.id))
    const impossible = remap.doc([...impossibleNodes(graph.content)]).filter((id) => arriving.has(id))
    if (leftovers([plan, fills], forbidden).length) throw new DanglingError("campaign_plans")

    // Caminhos de duração, por último: a impressão das cenas é a do que ficou montado aqui.
    const stagedNodes = [...plan.nodes, ...fills.map(({ node }) => node)]
    const arrived = scenePrints(stagedNodes, docs.flatMap((row) => (row.collection === "campaign_session_blocks" ? [row.doc as unknown as SessionBlockDoc] : [])))
    // Num destino que já tem parte da cena, não se sabe daqui como ela ficou: o aviso de que o roteiro mudou aparece, e o mestre confere.
    const mixed = new Set(graph.blocks.flatMap((block) => (block.sceneId && reused.has(block._id) ? [block.sceneId] : [])))
    const tree = planTree(graph.content)
    const planned = new Set(graph.content.nodes.map((node) => node.id))
    const current = new Set(source.plan?.nodes.map((node) => node.id))
    let routes = 0
    for (const row of rows.campaign_session_routes) {
        if (!opened(row._id) || target.prepared.has(`campaign_session_routes:${row._id}`)) continue
        const scenes = tree.childrenOf(row._id).flatMap((node) => (node.kind === "scene" ? [node.id] : []))
        const print = (id: string, before: string) => (prints.get(id) === before && !mixed.has(id) ? (arrived.get(remap.docId(id)) ?? before) : before)
        if (put("campaign_session_routes", row, cleanRoutes(row, ctx, { scenes, planned: (id) => planned.has(id), current: (id) => current.has(id), print }))) routes++
    }
    const total = countItems(graph, choice, { has: (id) => reused.has(id) || dropped.has(id) })

    const without = (id: string | null | undefined) => Boolean(id) && graph.items.has(id!) && !has(id)
    const unplaced = new Set([
        ...graph.content.nodes.flatMap((node) => (opened(node.id) && without(node.sceneId) ? [node.id] : [])),
        ...rows.campaign_scene_preps.flatMap((row) => (opened(row._id) && (without(row.image.mapId) || without(row.scene.sceneId)) ? [row._id] : [])),
        ...rows.campaign_encounters.flatMap((row) => (staged.has(row._id) && without(row.sceneId) ? [row._id] : [])),
    ])

    let lost = 0
    for (const [sceneId, count] of graph.lost) if (fresh(sceneId)) lost += count
    return {
        docs,
        files: [...files.values()],
        plan,
        pacing: source.plan?.pacing ?? null,
        houseRules: source.houseRules,
        planOrigins: origins.map((row) => ({
            itemId: remap.docId(row.id),
            identity: identities.get(row.id) ?? row.id,
            ...(choice.shells.has(row.id) || partial.has(row.id) ? { partial: true as const, requires: remap.doc("requires" in row ? requiredBy(row) : []) } : {}),
        })),
        fills,
        impossible,
        joined,
        counts: { ...total.counts, ...(routes ? { routes } : {}) },
        bytes: total.bytes,
        lost,
        dropped,
        unplaced: [...unplaced],
    }
}
