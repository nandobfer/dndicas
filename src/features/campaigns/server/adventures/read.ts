import mongoose, { type ClientSession, type Document } from "mongoose"
import { idsOf } from "../../adventures/refs"
import type { CopiedCollection } from "../../adventures/registry"
import { MemberModel } from "../../models"
import type { AtlasMarkDoc, AtlasNodeDoc } from "../../models/atlas"
import type { CopyGroupDoc, GroupTrail } from "../../models/adventures"
import type { BarrierRow } from "../../models/barriers"
import type { CastMemberDoc } from "../../models/cast"
import type { OccurrenceDoc } from "../../models/cast-distribution"
import { conclusionEntryIds } from "../../models/conclusion"
import type { EncounterDoc } from "../../models/encounters"
import type { PassageRow, PlaceRow, TransitionRow } from "../../models/floors"
import type { JournalEntryDoc, JournalVersionDoc } from "../../models/journal"
import type { ConflictDoc, MaterialDoc, VersionDoc } from "../../models/materials"
import type { CampaignPlanDoc, CampaignPlanVersionDoc } from "../../models/plan"
import type { PlayDoc } from "../../models/plays"
import type { SessionRoutesDoc } from "../../models/session-routes"
import type { RewardDoc } from "../../models/rewards"
import type { SceneDescriptionDoc } from "../../models/scene-description"
import type { ScenePrepDoc } from "../../models/scene-prep"
import type { SessionBlockDoc, SessionPrepDoc, SessionVersionDoc } from "../../models/session-prep"
import type { Change, Operation, Row } from "../../models/tokens"
import { missing } from "../access"
import { tokenFields } from "../table-history"
import { houseRulesOf } from "../plan/house-rules"
import type { BattlemapRow, MapAssetRow, MapRow, MapVersionRow, SceneRow, TokenAssetRow, TokenPast, TokenStep } from "./clean/board"
import type { NpcRow } from "./clean/cast"
import type { HolderBefore } from "./clean/journal"
import type { MediaRow, TrackRow } from "./clean/library"
import { sheetIds, type PregenRow } from "./clean/pregens"

/**
 * Leitura de uma preparação inteira (DND-146), num retrato consistente do banco. Do que o grupo viveu, só entra o necessário para tirar o
 * que veio dele: os ids, quando a primeira partida começou e como tokens e itens estavam antes.
 */

type WithId<T> = T & { _id: unknown }
/** As páginas lidas dos materiais ficam para a etapa própria: são o que pesa. */
type Light = Exclude<CopiedCollection, "campaign_plans" | "campaign_material_parts" | "campaign_material_marks">
interface Rows extends Record<Light, readonly { _id: unknown }[]> {
    campaign_journal_entries: JournalEntryDoc[]
    campaign_session_preps: SessionPrepDoc[]
    campaign_session_blocks: SessionBlockDoc[]
    campaign_encounters: EncounterDoc[]
    campaign_session_routes: SessionRoutesDoc[]
    campaign_cast_members: CastMemberDoc[]
    campaign_cast_occurrences: OccurrenceDoc[]
    campaign_npcs: NpcRow[]
    campaign_pregens: PregenRow[]
    campaign_scene_descriptions: SceneDescriptionDoc[]
    campaign_scene_preps: ScenePrepDoc[]
    campaign_maps: MapRow[]
    campaign_map_versions: MapVersionRow[]
    campaign_map_assets: MapAssetRow[]
    campaign_battlemap_versions: BattlemapRow[]
    campaign_scenes: SceneRow[]
    campaign_scene_barriers: WithId<BarrierRow>[]
    campaign_scene_tokens: WithId<Row>[]
    campaign_token_assets: TokenAssetRow[]
    campaign_places: WithId<PlaceRow>[]
    campaign_passages: WithId<PassageRow>[]
    campaign_atlas_nodes: AtlasNodeDoc[]
    campaign_atlas_marks: AtlasMarkDoc[]
    campaign_materials: MaterialDoc[]
    campaign_material_versions: VersionDoc[]
    campaign_material_conflicts: ConflictDoc[]
    campaign_media_assets: MediaRow[]
    campaign_sound_tracks: TrackRow[]
}
const LIGHT = [
    "campaign_journal_entries",
    "campaign_session_preps",
    "campaign_session_blocks",
    "campaign_encounters",
    "campaign_session_routes",
    "campaign_cast_members",
    "campaign_cast_occurrences",
    "campaign_npcs",
    "campaign_pregens",
    "campaign_scene_descriptions",
    "campaign_scene_preps",
    "campaign_maps",
    "campaign_map_versions",
    "campaign_map_assets",
    "campaign_battlemap_versions",
    "campaign_scenes",
    "campaign_scene_barriers",
    "campaign_scene_tokens",
    "campaign_token_assets",
    "campaign_places",
    "campaign_passages",
    "campaign_atlas_nodes",
    "campaign_atlas_marks",
    "campaign_materials",
    "campaign_material_versions",
    "campaign_material_conflicts",
    "campaign_media_assets",
    "campaign_sound_tracks",
] as const satisfies readonly Light[]

export type PlayFact = Pick<PlayDoc, "_id" | "sessionId" | "startedAt" | "versions" | "origin" | "when">
export interface Source {
    campaignId: string
    ownerId: string
    /** O mestre como participante da origem: o dono das imagens. */
    masterId: string
    houseRules: string
    plan: CampaignPlanDoc | null
    original: CampaignPlanVersionDoc | null
    rows: Rows
    /** Todo id que é desta campanha, inclusive o do que nunca vai. */
    own: ReadonlySet<string>
    plays: PlayFact[]
    /** Já tem personagem de jogador ou partida. */
    lived: boolean
    /** Personagens de jogadores: para apontar as entradas que ainda falam deles. */
    characters: ReadonlySet<string>
    /** Os nomes deles, para achar os textos que os citam. O de um personagem preparado é do modelo, e não do grupo. */
    heroes: readonly string[]
    /** Textos já apontados quando esta preparação foi copiada de outra: aqui não há mais a partida nem as fichas que os explicariam. */
    marks: ReadonlyMap<string, GroupTrail["marks"][number]["reason"]>
    entryVersions: ReadonlyMap<string, JournalVersionDoc[]>
    /** O roteiro que cada sessão tinha quando a primeira partida dela começou. */
    scripts: ReadonlyMap<string, SessionVersionDoc>
    holders: ReadonlyMap<string, HolderBefore>
    /** O que aconteceu na mesa com cada token, pelo id dele: um token leva o histórico quando troca de andar. */
    tokens: ReadonlyMap<string, TokenPast["steps"]>
    /** Mudanças sem dono conhecido. */
    blanks: TokenPast["blanks"]
    /** Cenas em que algo mudou na mesa. */
    touched: ReadonlySet<string>
}

const collection = (name: string) => mongoose.connection.collection<Document & { _id: string }>(name)
const hexOf = (id: unknown) => String(id).toLowerCase()

/** De quem são os ids que não podem aparecer no destino, além dos que estão nos próprios documentos copiados. */
const LIVED = ["campaign_characters", "campaign_plays", "campaign_recording_sessions", "campaign_journal_notes", "campaign_journal_moments", "campaign_journal_knowledge", "campaign_rewards", "campaign_atlas_journeys"]

export async function readSource(campaignId: string): Promise<Source> {
    let source: Source | undefined
    await mongoose.connection.transaction(
        async (session) => {
            source = await readAll(campaignId, session)
        },
        { readConcern: { level: "snapshot" } },
    )
    return source!
}

/** O mestre como participante da origem. */
export async function readSourceMaster(campaignId: string): Promise<string | null> {
    const row = await MemberModel.findOne({ campaignId, role: "owner" }).select({ _id: 1 }).lean()
    return row ? hexOf(row._id) : null
}

async function readAll(campaignId: string, session: ClientSession): Promise<Source> {
    const all = <T>(name: string, filter: object = {}, projection?: object) => collection(name).find({ campaignId, ...filter }, { session, projection }).toArray() as unknown as Promise<T[]>
    const rows: Record<string, unknown[]> = {}
    for (const name of LIGHT)
        rows[name] =
            name === "campaign_battlemap_versions"
                ? // Só a última revisão de cada rascunho.
                  (await collection(name).aggregate([{ $match: { campaignId } }, { $sort: { id: 1, revision: -1 } }, { $group: { _id: "$id", doc: { $first: "$$ROOT" } } }], { session, allowDiskUse: true }).toArray()).map((row) => row.doc)
                : await all(name)
    const read = rows as unknown as Rows

    const [plan = null] = await all<CampaignPlanDoc>("campaign_plans")
    const [original = null] = plan?.originalVersion ? await all<CampaignPlanVersionDoc>("campaign_plan_versions", { version: plan.originalVersion }) : []
    const plays = (await all<PlayFact>("campaign_plays", {}, { sessionId: 1, startedAt: 1, versions: 1, origin: 1, when: 1 })).sort((a, b) => a.startedAt - b.startedAt)

    const own = new Set<string>()
    for (const name of LIGHT) for (const row of read[name]) for (const id of idsOf(row._id)) own.add(id)
    for (const map of read.campaign_battlemap_versions) for (const id of idsOf(map.id)) own.add(id)
    for (const token of read.campaign_scene_tokens) for (const id of idsOf(token.id)) own.add(id)
    for (const id of idsOf([plan?.nodes, original?.content.nodes].map((nodes) => nodes?.map((node) => node.id)))) own.add(id)
    for (const pregen of read.campaign_pregens) for (const id of sheetIds(pregen)) own.add(id)
    for (const name of LIVED) for (const row of await all<{ _id: unknown }>(name, {}, { _id: 1 })) for (const id of idsOf(row._id)) own.add(id)
    const members = await MemberModel.find({ campaignId }).select({ role: 1, userId: 1 }).session(session).lean()
    for (const member of members) own.add(hexOf(member._id))
    const master = members.find((member) => member.role === "owner")
    if (!master) throw missing()
    // O final é deste grupo, mesmo sem partida nem personagem ligados a ele.
    const ending = new Set(await conclusionEntryIds(campaignId, session))
    read.campaign_journal_entries = read.campaign_journal_entries.filter((row) => !ending.has(String(row._id)))
    const sheets = await all<{ _id: unknown; pregenId?: string; sheet?: { name?: string } }>("campaign_characters", {}, { pregenId: 1, "sheet.name": 1 })
    const characters = new Set(sheets.map((row) => hexOf(row._id)))
    const [group = null] = await all<CopyGroupDoc>("campaign_copy_groups", { _id: campaignId })
    const templates = new Map(read.campaign_pregens.map((row) => [hexOf(row._id), row.sheet.name]))

    return {
        campaignId,
        ownerId: master.userId,
        masterId: hexOf(master._id),
        houseRules: await houseRulesOf(campaignId, session),
        plan,
        original,
        rows: read,
        own,
        plays,
        lived: plays.length > 0 || characters.size > 0,
        characters,
        heroes: [...new Set([...sheets.flatMap(({ pregenId, sheet }) => (sheet?.name?.trim() && templates.get(pregenId ?? "") !== sheet.name ? [sheet.name.trim()] : [])), ...(group?.names ?? [])])],
        marks: new Map(group?.marks.map(({ key, reason }) => [key, reason])),
        entryVersions: groupBy(await all<JournalVersionDoc>("campaign_journal_entry_versions"), (row) => row.entryId),
        scripts: await readScripts(campaignId, plays, session),
        holders: holdersOf(await all<Pick<RewardDoc, "lines">>("campaign_rewards", {}, { lines: 1 })),
        ...(await readTable(all)),
    }
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>()
    for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row])
    return groups
}

async function readScripts(campaignId: string, plays: readonly PlayFact[], session: ClientSession) {
    const scripts = new Map<string, SessionVersionDoc>()
    const seen = new Set<string>()
    for (const { sessionId, versions } of plays) {
        const version = versions[0]?.version
        if (!sessionId || seen.has(sessionId)) continue
        seen.add(sessionId)
        const doc = version ? await mongoose.connection.collection<SessionVersionDoc>("campaign_session_versions").findOne({ campaignId, sessionId, version }, { session }) : null
        if (doc) scripts.set(sessionId, doc)
    }
    return scripts
}

function holdersOf(rows: readonly Pick<RewardDoc, "lines">[]) {
    const holders = new Map<string, HolderBefore>()
    for (const { lines } of rows) for (const { ref, holder } of Object.values(lines ?? {})) if (ref?.type === "entry" && holder) holders.set(ref.id, holder)
    return holders
}

type ReadAll = <T>(name: string, filter?: object, projection?: object) => Promise<T[]>
/** O histórico da mesa: o de agora, numa coleção de mudanças, o de antes da T19, dentro das próprias operações, e as trocas de andar. */
async function readTable(all: ReadAll) {
    type Header = { _id: unknown; sceneId: string; operation: string; sequence: number; tokenFields?: string[]; created?: { type: string; id: string }[] }
    const operations = await all<Header>("campaign_table_operations", {}, { sceneId: 1, operation: 1, sequence: 1, tokenFields: 1, created: 1 })
    const legacy = await all<Pick<Operation, "sceneId" | "sequence" | "changes"> & { _id: unknown }>("campaign_token_operations", { draft: { $ne: true } }, { sceneId: 1, sequence: 1, changes: 1 })
    const changes = await all<{ operation: string; token: Change }>("campaign_table_operation_changes", { token: { $exists: true } }, { operation: 1, token: 1 })
    const crossings = await all<Pick<TransitionRow, "from" | "to" | "status" | "moved" | "departure" | "returnDeparture">>("campaign_floor_transitions", { "moved.0": { $exists: true } }, { from: 1, to: 1, status: 1, moved: 1, departure: 1, returnDeparture: 1 })
    const kept = new Map(changes.map(({ operation, token }) => [`${operation}:${token.id}`, token]))

    const steps = new Map<string, TokenStep[]>()
    const push = (id: string, step: TokenStep) => steps.set(id, [...(steps.get(id) ?? []), step])
    const fieldsOf = (change: Change) => new Set(tokenFields([change]).map((field) => field.slice(change.id.length + 1)))
    for (const { sceneId, operation, sequence, tokenFields: named = [], created = [] } of operations) {
        const touched = new Map<string, Set<string>>()
        for (const field of named) {
            const cut = field.indexOf(":")
            const id = field.slice(0, cut)
            if (!touched.has(id)) touched.set(id, new Set())
            touched.get(id)!.add(field.slice(cut + 1))
        }
        const born = new Set(created.flatMap((ref) => (ref.type === "token" ? [ref.id] : [])))
        for (const [id, fields] of touched) push(id, { sceneId, sequence, fields, born: born.has(id), before: kept.get(`${operation}:${id}`)?.before })
    }
    const blanks: { sceneId: string; sequence: number }[] = []
    for (const { sceneId, sequence, changes: own = [] } of legacy) {
        if (!own.length) blanks.push({ sceneId, sequence })
        for (const change of own) push(change.id, { sceneId, sequence, fields: fieldsOf(change), before: change.before })
    }
    const place = new Set(["position", "groupId"])
    for (const { from, to, status, moved, departure, returnDeparture } of crossings)
        for (const { id, before } of moved) {
            // Troca antiga: a revisão do token naquele instante diz depois de que mudanças ela aconteceu.
            push(id, { sceneId: from, to, sequence: departure ?? before.revision + 1, fields: place, before })
            if (status === "returned") push(id, { sceneId: to, to: from, sequence: returnDeparture ?? Infinity, fields: place })
        }
    return {
        tokens: steps,
        blanks,
        touched: new Set([...operations, ...legacy].map((row) => row.sceneId)),
    }
}
