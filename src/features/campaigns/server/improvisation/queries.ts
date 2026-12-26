import { MonsterModel } from "@/features/monsters/models/monster"
import { getMonsterXp } from "@/features/monsters/utils/monster-calculations"
import { nameScore } from "../../analysis/matching"
import { partyBudget, rate } from "../../encounters/difficulty"
import { IMPROVISATION_LIMITS as L } from "../../improvisation/constants"
import { citedEntries, movedEntries, shownIn, withEntries } from "../../improvisation/rules"
import type { ImprovisationPlace, ImprovisedRecord } from "../../improvisation/schema"
import { fitOf, freshness, totalOf } from "../../improvisation/time"
import type { EncounterEstimate, ImprovisationDto, ImprovisationMatch, ImprovisationPreviewDto, ImprovisationsDto } from "../../improvisation/types"
import { MemberModel } from "../../models"
import { improvisations, type ImprovisationDoc } from "../../models/improvisations"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { plays } from "../../models/plays"
import { Characters, Npcs } from "../../models/preparation"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import type { PrepContentOf } from "../../session-prep/schema"
import { loadIdentities } from "../analysis/records"
import { planDocOf } from "../chapters/round"
import type { Master } from "../materials/access"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { hasHappened, type LivedEntries } from "../../plan/view"
import { isPlayed } from "../session-prep/access"
import { scenesOf } from "../session-prep/blocks"
import { citedIn } from "../session-prep/queries"
import { loadImprovisation } from "./drafts"
import { loadSituation, type Situation } from "./situation"

/** Leituras dos improvisos (DND-144), sempre do mestre. */

type Participants = PrepContentOf<"encounter">["participants"]
type Rated = { challengeRating?: unknown; experienceOverride?: unknown }
const xpOf = (block: Rated | null | undefined): number | null => {
    if (!block) return null
    if (typeof block.experienceOverride === "number") return block.experienceOverride
    const cr = block.challengeRating
    if (cr === undefined || cr === null || cr === "") return null
    // A tabela devolve 0 para o ND que não conhece: sem XP, a criatura fica fora da conta, como na tela do encontro.
    return getMonsterXp(String(cr) as Parameters<typeof getMonsterXp>[0]) || null
}

/** Níveis dos personagens em jogo; `null`, a ficha não diz. */
export async function partyLevels(campaignId: string): Promise<(number | null)[]> {
    const members = await MemberModel.find({ campaignId, status: "joined" }).select("_id").lean()
    const rows = await Characters.find({ campaignId, active: true, memberId: { $in: members.map((row) => String(row._id)) } }).select("sheet.level").lean()
    return rows.map((row) => row.sheet.level ?? null)
}

/** Dificuldade de um encontro que ainda não tem fichas: pelas criaturas do catálogo ou pela ficha de quem já está na campanha. */
export async function estimateEncounters(campaignId: string, encounters: readonly { blockId: string; participants: Participants }[]): Promise<EncounterEstimate[]> {
    if (!encounters.length) return []
    const refs = encounters.flatMap((row) => row.participants.flatMap((item) => item.ref ?? []))
    const entryIds = refs.flatMap((ref) => (ref.type === "entry" ? [ref.id] : []))
    const entries = entryIds.length ? await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: entryIds } }).select({ "draft.catalog": 1, "draft.subject": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>() : []
    const sheets = entries.flatMap(({ draft }) => (draft.subject?.kind === "npc" ? [String(draft.subject.id)] : []))
    const monsters = [...refs.flatMap((ref) => (ref.type === "catalog" && ref.kind === "monster" ? [ref.id] : [])), ...entries.flatMap(({ draft }) => (draft.catalog?.kind === "monster" ? [String(draft.catalog.id)] : []))]
    const [npcs, catalog, levels] = await Promise.all([
        sheets.length ? Npcs.find({ campaignId, active: true, _id: { $in: sheets } }).select("statBlock.challengeRating statBlock.experienceOverride").lean() : [],
        monsters.length ? MonsterModel.find({ _id: { $in: monsters } }).select("challengeRating experienceOverride").lean() : [],
        partyLevels(campaignId),
    ])
    const sheetXp = new Map(npcs.map((row) => [String(row._id), xpOf(row.statBlock as Rated)]))
    const monsterXp = new Map(catalog.map((row) => [String(row._id), xpOf(row as Rated)]))
    const entryXp = new Map(entries.map(({ _id, draft }) => [String(_id), sheetXp.get(String(draft.subject?.id)) ?? monsterXp.get(String(draft.catalog?.id)) ?? null]))
    const known = levels.flatMap((level) => level ?? [])
    const complete = known.length > 0 && known.length === levels.length
    return encounters.map(({ blockId, participants }) => {
        const rows = participants.map((row) => ({ ...row, xp: row.ref === null ? null : ((row.ref.type === "entry" ? entryXp : monsterXp).get(row.ref.id) ?? null) }))
        const unknown = rows.filter((row) => row.xp === null).map((row) => row.name)
        const xp = rows.reduce((sum, row) => sum + (row.xp ?? 0) * row.count, 0)
        return { blockId, rating: complete && !unknown.length && rows.length ? rate(xp, partyBudget(known)) : null, xp, enemies: rows.reduce((sum, row) => sum + row.count, 0), heroes: levels.length, unknown }
    })
}

/** Onde um improviso está no plano de agora. Nulo: a sessão saiu dele. */
function placeDto(content: PlanContent, lived: LivedEntries, place: ImprovisationPlace | null): ImprovisationDto["place"] {
    const session = place && content.nodes.find((node) => node.id === place.sessionId && node.kind === "session")
    if (!place || !session) return null
    const scene = place.sceneId ? scenesOf(content, session.id).find((node) => node.id === place.sceneId) : undefined
    return { sessionId: session.id, sceneId: scene?.id ?? null, sessionTitle: session.title, sceneTitle: scene?.title ?? null, open: !hasHappened(session, lived) && !!scene && !isPlayed(content, scene.id, lived) }
}

/** As opções de tempo conferidas com a partida de agora. Uma leitura por sessão, e nenhuma quando não há o que conferir. */
async function timeDtos(campaignId: string, content: PlanContent, docs: readonly ImprovisationDoc[]): Promise<Map<string, ImprovisationDto["time"]>> {
    const timed = docs.filter((doc) => doc.time && doc.content.time)
    if (!timed.length) return new Map()
    const situations = new Map<string | null, Promise<Situation>>()
    const situationIn = (sessionId: string | null) => situations.get(sessionId) ?? situations.set(sessionId, loadSituation(campaignId, sessionId, content)).get(sessionId)!
    const requests = await improvisations()
        .aggregate<{ _id: string; count: number }>([{ $match: { campaignId, status: "draft", "time.requestId": { $in: [...new Set(timed.map((doc) => doc.time!.requestId))] } } }, { $group: { _id: "$time.requestId", count: { $sum: 1 } } }])
        .toArray()
    const rows = await Promise.all(
        timed.map(async (doc) => {
            const { requestId, option, action, asked, told, limit, impasse } = doc.time!
            const plan = doc.content.time!
            const total = totalOf(plan.steps)
            const draft = doc.status === "draft"
            const now = draft ? freshness({ basis: doc.time!, playId: doc.playId, sceneId: doc.place?.sceneId ?? null, plan }, await situationIn(doc.place?.sessionId ?? null)) : null
            const drafts = requests.find((row) => row._id === requestId)?.count ?? 0
            return [doc._id, { requestId, option, action, asked, told, limit, left: now?.left ?? null, total, fit: fitOf(total, limit), impasse, stale: now?.reasons ?? [], notices: now?.notices ?? [], canRevalidate: now?.canRevalidate ?? false, siblings: Math.max(0, drafts - Number(draft)) }] as const
        }),
    )
    return new Map(rows)
}

export async function improvisationDtos(master: Master, rows: readonly ImprovisationDoc[]): Promise<ImprovisationDto[]> {
    if (!rows.length) return []
    // Depois de incorporado, o cartão aponta para a entrada em que cada registro ficou, não para a que deixou de nascer.
    const docs = rows.map((doc) => (doc.result ? { ...doc, content: withEntries(doc.content, movedEntries(doc.result.entries)) } : doc))
    const { campaignId } = master
    const content = contentOf(await planDocOf(campaignId))
    const shown = docs.map((doc) => ({ ...shownIn(doc.content), entries: [...citedEntries(doc.content), ...(doc.result?.entries.map((row) => row.entryId) ?? [])] }))
    const [lived, times, cited, estimates] = await Promise.all([
        livedEntries(campaignId, content),
        timeDtos(campaignId, content, docs),
        citedIn(
            master,
            shown.flatMap((row) => row.texts),
            shown.flatMap((row) => row.refs),
            shown.flatMap((row) => row.entries),
        ),
        estimateEncounters(campaignId, docs.flatMap((doc) => doc.content.blocks.flatMap((block) => (block.content.kind === "encounter" ? [{ blockId: block.id, participants: block.content.participants }] : [])))),
    ])
    return docs.map((doc, at) => {
        // Uma leitura só para a lista; cada cartão leva o que ele cita.
        const used = JSON.stringify([shown[at], doc.content])
        const only = (rows: Record<string, string>) => Object.fromEntries(Object.entries(rows).filter(([key]) => used.includes(key.slice(key.indexOf(":") + 1))))
        const place = placeDto(content, lived, doc.place)
        return {
            id: doc._id,
            campaignId,
            kind: doc.kind,
            status: doc.status,
            revision: doc.revision,
            canEdit: master.status === "active" && doc.status === "draft",
            place,
            content: doc.content,
            time: times.get(doc._id) ?? null,
            scenes: place ? scenesOf(content, place.sessionId).map(({ id, title }) => ({ id, title })) : [],
            entries: cited.entries.filter((entry) => used.includes(entry.id)),
            catalog: only(cited.catalog),
            images: cited.images.filter((image) => used.includes(image.id)),
            catalogImages: only(cited.catalogImages),
            estimates: estimates.filter((row) => doc.content.blocks.some((block) => block.id === row.blockId)),
            result: doc.result,
            createdAt: new Date(doc.createdAt).toISOString(),
            updatedAt: new Date(doc.updatedAt).toISOString(),
        }
    })
}
export const readImprovisation = async (master: Master, id: string): Promise<ImprovisationDto> => (await improvisationDtos(master, [await loadImprovisation(master.campaignId, id)]))[0]!

export async function readImprovisations(master: Master, filter: { session?: string | null; scene?: string | null; request?: string | null; status: "draft" | "all" }): Promise<ImprovisationsDto> {
    const { campaignId } = master
    const docs = await improvisations()
        .find({ campaignId, ...(filter.status === "draft" ? { status: "draft" as const } : {}), ...(filter.session ? { "place.sessionId": filter.session } : {}), ...(filter.scene ? { "place.sceneId": filter.scene === "none" ? null : filter.scene } : {}), ...(filter.request ? { "time.requestId": filter.request } : {}) })
        .sort(filter.request ? { "time.option": 1 } : { updatedAt: -1 })
        .limit(L.page)
        .toArray()
    return { campaignId, canEdit: master.status === "active", items: await improvisationDtos(master, docs) }
}

type Identity = Awaited<ReturnType<typeof loadIdentities>>[number]
/** A entrada pode receber o registro: mesmo tipo, ou um personagem no lugar de um NPC. */
export const fitsRecord = (record: Pick<ImprovisedRecord, "kind">, row: Identity) => row.kind === record.kind || (record.kind === "npc" && row.kind === "character")
/** Entradas que podem ser a mesma pessoa, lugar ou coisa. Só um nome igual e único vale sem o mestre escolher. */
export function matchesOf(records: readonly ImprovisedRecord[], known: readonly Identity[]): ImprovisationMatch[] {
    return records.map((record) => {
        const likely = known
            .flatMap((row) => (row.entry && fitsRecord(record, row) ? [{ row, entryId: row.entry.id, score: nameScore(record.title, row) }] : []))
            .filter((item) => item.score > 0)
            .sort((a, b) => b.score - a.score)
        const same = likely.filter((item) => item.score === 1)
        return { recordId: record.id, suggested: same.length === 1 ? same[0]!.entryId : null, options: likely.slice(0, 6).map(({ row, entryId }) => ({ entryId, title: row.title, kind: row.kind })) }
    })
}

export async function previewImprovisation(master: Master, id: string): Promise<ImprovisationPreviewDto> {
    const { campaignId } = master
    const doc = await loadImprovisation(campaignId, id)
    const content = contentOf(await planDocOf(campaignId))
    const [lived, known, play] = await Promise.all([livedEntries(campaignId, content), loadIdentities(campaignId), plays().findOne({ campaignId, status: "open" }, { projection: { sessionId: 1 } })])
    return {
        revision: doc.revision,
        matches: matchesOf(doc.content.records, known),
        sessions: planTree(content).sequence.flatMap((node) =>
            node.kind === "session" && !hasHappened(node, lived) ? [{ id: node.id, title: node.title, scenes: scenesOf(content, node.id).flatMap((scene) => (isPlayed(content, scene.id, lived) ? [] : [{ id: scene.id, title: scene.title }])) }] : [],
        ),
        playing: play?.sessionId ?? null,
    }
}
