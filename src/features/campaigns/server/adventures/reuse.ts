import mongoose, { Types, type ClientSession } from "mongoose"
import type { CopiedCollection } from "../../adventures/registry"
import { swapText } from "../../adventures/refs"
import { copyOrigins, type CopyOriginDoc } from "../../models/adventures"
import { castMembers } from "../../models/cast"
import { MapVersions } from "../../models/maps"
import { materials, versions } from "../../models/materials"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { Npcs } from "../../models/preparation"
import type { Source } from "./read"

/**
 * O que a campanha de destino já tem (DND-146): o item que veio antes, por outra cópia, é o mesmo e não entra de novo. Só a identidade
 * decide; nome igual nunca junta nada. O que já está lá fica como está, com o que aquele grupo mudou.
 */

/** Itens com identidade própria. A de um encontro é a do trecho dele; o elenco é o da sessão, casado por `reuseCast`. */
const LASTING = {
    campaign_journal_entries: { deletedAt: null },
    campaign_npcs: { active: true },
    campaign_pregens: { active: true },
    campaign_session_blocks: { removed: { $ne: true } },
    campaign_scenes: {},
    campaign_places: {},
    campaign_passages: {},
    campaign_maps: {},
    campaign_map_versions: {},
    campaign_map_assets: { state: "ready" },
    campaign_battlemap_versions: {},
    campaign_token_assets: { state: "ready" },
    campaign_atlas_nodes: {},
    campaign_media_assets: { status: "ready" },
    campaign_materials: {},
    campaign_material_versions: { state: { $in: ["waiting", "ready", "partial"] } },
    campaign_sound_tracks: { status: "ready" },
} as const satisfies Partial<Record<CopiedCollection, object>>
type Lasting = keyof typeof LASTING
export const isLasting = (name: string): name is Lasting => name in LASTING
/** O rascunho do Battlemaps guarda uma linha por revisão: quem o identifica é `id`. */
export const lastingId = (name: string, doc: { _id: unknown; id?: unknown }) => String(name === "campaign_battlemap_versions" ? doc.id : doc._id)

const CHUNK = 1000
async function inChunks<T, R>(rows: readonly T[], read: (part: T[]) => Promise<R[]>): Promise<R[]> {
    const found: R[] = []
    for (let i = 0; i < rows.length; i += CHUNK) found.push(...(await read(rows.slice(i, i + CHUNK))))
    return found
}

/** Id de cada item na primeira campanha em que ele existiu; o que nasceu na origem é a própria identidade. */
export async function identities(sourceId: string, session?: ClientSession): Promise<ReadonlyMap<string, string>> {
    const rows = await copyOrigins().find({ campaignId: sourceId }, { session, projection: { itemId: 1, origin: 1 } }).toArray()
    return new Map(rows.map((row) => [row.itemId, row.origin]))
}

/** Itens do plano desta campanha que só vieram para dar lugar a outros. */
export async function partialItems(campaignId: string): Promise<ReadonlySet<string>> {
    return new Set((await copyOrigins().find({ campaignId, partial: true }, { projection: { itemId: 1 } }).toArray()).map((row) => row.itemId))
}

/** Tudo o que pode ter par no destino, com a coleção de onde é. */
export function lastingItems(source: Source): { id: string; collection: CopiedCollection }[] {
    const items = (Object.keys(LASTING) as Lasting[]).flatMap((collection) => source.rows[collection].map((row) => ({ id: lastingId(collection, row), collection: collection as CopiedCollection })))
    // Na versão original, um trecho pode já ter saído do roteiro de agora.
    const listed = new Set(source.rows.campaign_session_blocks.map((row) => row._id))
    for (const { blocks } of source.scripts.values()) for (const { id } of blocks) if (!listed.has(id)) items.push({ id, collection: "campaign_session_blocks" })
    const plan = [source.plan, source.original?.content].flatMap((content) => [...(content?.nodes ?? []), ...(content?.arcs ?? [])].map((row) => row.id))
    return [...items, ...[...new Set(plan)].map((id) => ({ id, collection: "campaign_plans" as const }))]
}

async function livingIn(targetId: string, collection: CopiedCollection, ids: readonly string[], plan: CampaignPlanDoc | null, session?: ClientSession): Promise<string[]> {
    if (collection === "campaign_plans") {
        const known = new Set([...(plan?.nodes ?? []), ...(plan?.arcs ?? [])].map((row) => row.id))
        return ids.filter((id) => known.has(id))
    }
    if (!isLasting(collection)) return []
    const field = collection === "campaign_battlemap_versions" ? "id" : "_id"
    const script = collection === "campaign_session_blocks"
    const nodes = new Set(plan?.nodes?.map((node) => node.id))
    const model = mongoose.connection.collection(collection)
    return inChunks(ids, async (part) => {
        const values: unknown[] = field === "id" ? part : part.map((id) => (id.length === 24 ? new Types.ObjectId(id) : id))
        const rows = await model.find({ campaignId: targetId, [field]: { $in: values }, ...LASTING[collection] } as object, { session, projection: { [field]: 1, ...(script ? { sessionId: 1, sceneId: 1 } : {}) } }).toArray()
        // O trecho de uma sessão que saiu do plano ficou guardado, mas não está mais em lugar nenhum.
        return rows.filter((row) => !script || nodes.has(row.sceneId ?? row.sessionId)).map((row) => String(row[field]))
    })
}

export type Reused = ReadonlyMap<string, string>
/** Id na origem → id no destino, do que continua vivo lá. */
export async function findReused(source: Source, targetId: string, known: ReadonlyMap<string, string>, session?: ClientSession): Promise<Reused> {
    const items = lastingItems(source)
    const identityOf = (id: string) => known.get(id) ?? id
    const wanted = [...new Set(items.map((item) => identityOf(item.id)))]
    const rows = await inChunks(wanted, (part) => copyOrigins().find({ campaignId: targetId, origin: { $in: part } }, { session }).toArray())
    const came = new Map(rows.map((row) => [row.origin, row.itemId]))
    const plan = await CampaignPlans.findOne({ campaignId: targetId }).session(session ?? null).lean<CampaignPlanDoc>()

    const groups = new Map<CopiedCollection, { id: string; target: string }[]>()
    for (const { id, collection } of items) {
        // Sem registro de cópia, a identidade pode ser o próprio item do destino: a aventura que nasceu dele.
        const target = came.get(identityOf(id)) ?? identityOf(id)
        groups.set(collection, [...(groups.get(collection) ?? []), { id, target }])
    }
    const reused = new Map<string, string>()
    for (const [collection, pairs] of groups) {
        const living = new Set(await livingIn(targetId, collection, [...new Set(pairs.map((pair) => pair.target))], plan, session))
        for (const { id, target } of pairs) if (living.has(target)) reused.set(id, target)
    }
    await sameFiles(source, targetId, reused, session)
    return reused
}

/** O mesmo livro enviado nas duas campanhas é um material só: o destino não aceita dois arquivos iguais. */
async function sameFiles(source: Source, targetId: string, reused: Map<string, string>, session?: ClientSession) {
    const mine = source.rows.campaign_material_versions.filter((row) => row.hash && row.material && !reused.has(row._id))
    const theirs = new Map((await inChunks(mine, (part) => versions().find({ campaignId: targetId, hash: { $in: part.map((row) => row.hash!) }, material: { $exists: true } }, { session, projection: { hash: 1, material: 1 } }).toArray())).map((row) => [row.hash, row]))
    const alive = new Set((await materials().find({ _id: { $in: [...theirs.values()].map((row) => row.material!) }, campaignId: targetId }, { session, projection: { _id: 1 } }).toArray()).map((row) => row._id))
    const current = new Map(source.rows.campaign_materials.map((row) => [row._id, row.current]))
    for (const row of mine) {
        const twin = theirs.get(row.hash)
        if (!twin || !alive.has(twin.material!)) continue
        reused.set(row._id, twin._id)
        if (!reused.has(row.material!) && current.get(row.material!) === row.version) reused.set(row.material!, twin.material!)
    }
}

export interface ReusedItem {
    collection: CopiedCollection
    id: string
}
/** O que esta cópia usa do destino, para conferir de novo na conclusão. */
export const reusedItems = (source: Source, reused: Reused): ReusedItem[] => lastingItems(source).flatMap(({ id, collection }) => (reused.has(id) ? [{ collection, id: reused.get(id)! }] : []))

/** Entre a separação e a conclusão, o destino perdeu algo que a cópia usa ou ganhou, por outra cópia, algo que ela traz? */
export async function reuseChanged(targetId: string, used: readonly ReusedItem[], arriving: readonly { collection: CopiedCollection; identity: string }[], session: ClientSession): Promise<boolean> {
    const plan = await CampaignPlans.findOne({ campaignId: targetId }).session(session).lean<CampaignPlanDoc>()
    const came = new Map((await inChunks(arriving, (part) => copyOrigins().find({ campaignId: targetId, origin: { $in: part.map((row) => row.identity) } }, { session }).toArray())).map((row) => [row.origin, row.itemId]))
    const groups = new Map<CopiedCollection, { used: Set<string>; arriving: Set<string> }>()
    const of = (name: CopiedCollection) => {
        if (!groups.has(name)) groups.set(name, { used: new Set(), arriving: new Set() })
        return groups.get(name)!
    }
    for (const { collection, id } of used) of(collection).used.add(id)
    for (const { collection, identity } of arriving) of(collection).arriving.add(came.get(identity) ?? identity)
    for (const [collection, ids] of groups) {
        if ((await livingIn(targetId, collection, [...ids.used], plan, session)).length < ids.used.size) return true
        if ((await livingIn(targetId, collection, [...ids.arriving], plan, session)).length) return true
    }
    return false
}

export interface TargetState {
    /** O que o destino já guarda dos itens do plano que tem, por `<coleção>:<id na origem>`. */
    prepared: ReadonlySet<string>
    /** Próximo número livre nos mapas que o destino já tem, pelo id na origem. */
    mapVersions: ReadonlyMap<string, number>
    /** Quantas fichas de cada criatura o destino já tem, pela chave de `creatureOf`. */
    creatures: ReadonlyMap<string, number>
}
export const EMPTY_TARGET: TargetState = { prepared: new Set(), mapVersions: new Map(), creatures: new Map() }
export const creatureOf = (row: { sourceKind?: unknown; sourceId?: unknown }) => `${String(row.sourceKind)}:${String(row.sourceId ?? "")}`

/** Documentos que usam o próprio id do item do plano: num item que o destino já tinha, podem já existir lá, com o que o mestre escreveu. */
const SIDECARS = ["campaign_session_preps", "campaign_session_routes", "campaign_scene_preps", "campaign_scene_descriptions"] as const
export const isSidecar = (name: string): name is (typeof SIDECARS)[number] => (SIDECARS as readonly string[]).includes(name)
export async function presentSidecars(targetId: string, wanted: readonly { collection: string; ids: readonly string[] }[], session?: ClientSession) {
    const found: { collection: string; id: string }[] = []
    for (const { collection, ids } of wanted) {
        const rows = await inChunks(ids, (part) => mongoose.connection.collection<{ _id: string }>(collection).find({ campaignId: targetId, _id: { $in: part } } as object, { session, projection: { _id: 1 } }).toArray())
        found.push(...rows.map((row) => ({ collection, id: row._id })))
    }
    return found
}

/** O que muda a forma de montar os documentos numa campanha que já tem conteúdo. */
export async function readTarget(source: Source, targetId: string, reused: Reused): Promise<TargetState> {
    const back = new Map([source.plan, source.original?.content].flatMap((content) => (content?.nodes ?? []).flatMap((node) => (reused.has(node.id) ? [[reused.get(node.id)!, node.id] as const] : []))))
    const prepared = (await presentSidecars(targetId, SIDECARS.map((collection) => ({ collection, ids: [...back.keys()] })))).map(({ collection, id }) => `${collection}:${back.get(id)!}`)
    const maps = new Map(source.rows.campaign_maps.flatMap((row) => (reused.has(String(row._id)) ? [[reused.get(String(row._id))!, String(row._id)] as const] : [])))
    const versionsOf = await MapVersions.aggregate<{ _id: string; last: number }>([{ $match: { campaignId: targetId, mapId: { $in: [...maps.keys()] } } }, { $group: { _id: "$mapId", last: { $max: "$version" } } }])
    const npcs = await Npcs.aggregate<{ _id: { sourceKind: string; sourceId?: string }; count: number }>([{ $match: { campaignId: targetId } }, { $group: { _id: { sourceKind: "$sourceKind", sourceId: "$sourceId" }, count: { $sum: 1 } } }])
    return {
        prepared: new Set(prepared),
        mapVersions: new Map(versionsOf.map((row) => [maps.get(row._id)!, row.last + 1])),
        creatures: new Map(npcs.map((row) => [creatureOf(row._id), row.count])),
    }
}

/** Um encontro trazido para uma sessão que já está no destino usa o elenco que ela tem lá: cada participante é uma linha só por sessão. */
export async function reuseCast(source: Source, targetId: string, reused: Reused): Promise<Reused> {
    const rows = source.rows.campaign_cast_members.filter((row) => reused.has(row.sessionId))
    if (!rows.length) return new Map()
    const theirs = await castMembers()
        .find({ campaignId: targetId, sessionId: { $in: [...new Set(rows.map((row) => reused.get(row.sessionId)!))] } }, { projection: { sessionId: 1, key: 1 } })
        .toArray()
    const at = new Map(theirs.map((row) => [`${row.sessionId}/${row.key}`, row._id]))
    return new Map(rows.flatMap((row) => {
        const twin = at.get(`${reused.get(row.sessionId)}/${swapText(row.key, reused)}`)
        return twin ? [[row._id, twin] as const] : []
    }))
}

/** Registra a identidade do que entrou. Quem já tinha par vivo no destino continua sendo o original. */
export async function recordOrigins(rows: readonly CopyOriginDoc[], session?: ClientSession) {
    await inChunks(rows, async (part) => {
        if (!part.length) return []
        await copyOrigins().bulkWrite(
            part.map((row) => ({ replaceOne: { filter: { _id: row._id }, replacement: row, upsert: true } })),
            { session, ordered: false },
        )
        return []
    })
}
