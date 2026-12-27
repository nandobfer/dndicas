import { createHash } from "node:crypto"
import { isDeepStrictEqual as same } from "node:util"
import type { Draft } from "../../battlemaps/schema"
import { Versions } from "../../models/battlemaps"
import { encounters } from "../../models/encounters"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { markIdOf, markOf, readyMarks, readyRuns, type HeldDraft, type ReadyRunDoc } from "../../models/ready"
import { readyItems, unmarked, type DocumentState, type DraftState, type Mark, type ReadySources } from "../../ready/rules"
import type { SessionPrepDto } from "../../session-prep/dto"
import { readCast } from "../cast/queries"
import { usableScenes } from "../encounters/load"
import type { Master } from "../materials/access"
import { placeSource, stampOf } from "../scene-prep/describe"
import { readPlaces } from "../scene-prep/queries"
import { readPrep } from "../session-prep/queries"

/** Junta, uma vez por leitura, o que as telas da preparação já sabem da sessão (DND-138). */

export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24)

async function documentStates(campaignId: string, prep: SessionPrepDto): Promise<Map<string, DocumentState>> {
    const ids = prep.blocks.flatMap(({ content }) => (content.kind === "reward" ? content.items.flatMap((row) => (row.type === "document" && row.ref?.type === "entry" ? [row.ref.id] : [])) : []))
    if (!ids.length) return new Map()
    const rows = await JournalEntries.find({ campaignId, _id: { $in: ids }, deletedAt: null }).select({ "draft.body": 1, "draft.attachments": 1 }).lean<Pick<JournalEntryDoc, "_id" | "draft">[]>()
    return new Map(rows.map(({ _id, draft }) => [String(_id), { empty: !draft.body.trim() && !draft.attachments.length }]))
}

export function draftState(draft: Draft): DraftState {
    const { id, current, accepted, job, error, failure, running, repairing, verifying } = draft
    if (job) return { id, phase: "working", note: verifying ? "Conferindo a arte guardada do mapa." : running === "image" ? "Gerando a arte do mapa." : repairing ? "Corrigindo a planta do mapa." : "Gerando a planta do mapa." }
    if (draft.saved && draft.mapId && draft.versionId) return { id, phase: "saved", note: "" }
    if (error) {
        // Rascunhos antigos não dizem a etapa: com a planta feita, foi a arte.
        const charged = failure ? failure.stage === "image" && failure.code !== "provider-limit" && failure.code !== "unavailable" : Boolean(current.plan)
        return { id, phase: "failed", note: error, ...(charged ? { charged } : {}) }
    }
    if (current.asset) return { id, phase: "art", note: "" }
    if (!current.plan) return { id, phase: "failed", note: "A planta do mapa não chegou a ser gerada." }
    return { id, phase: accepted?.plan && same(accepted, current) ? "approved" : "plan", note: "" }
}
export async function readDraft({ campaignId, userId }: Master, id: string): Promise<Draft | null> {
    return (await Versions.findOne({ campaignId, owner: userId, id }).sort({ revision: -1 }).lean<{ data: Draft } | null>())?.data ?? null
}
/** O rascunho de mapa de cada cena: o de rodadas anteriores e, por cima, o desta. */
export const draftsOf = (run: Pick<ReadyRunDoc, "drafts" | "steps"> | null) =>
    new Map<string, HeldDraft>([...Object.entries(run?.drafts ?? {}), ...(run?.steps ?? []).flatMap(({ key, draft, phase, ground }) => (draft ? [[key.slice("place:".length), { draft, phase, ground }] as const] : []))])
async function draftStates(master: Master, run: ReadyRunDoc | null): Promise<Map<string, DraftState>> {
    const rows = await Promise.all([...draftsOf(run)].map(([sceneId, held]) => readDraft(master, held.draft).then((draft) => (draft ? ([sceneId, draftState(draft)] as const) : null))))
    return new Map(rows.flatMap((row) => (row ? [row] : [])))
}

/** `save`: o elenco acompanha o roteiro também no banco. Sem ele, só é calculado. */
export async function loadReady(master: Master, sessionId: string, save = true) {
    const { campaignId } = master
    // O elenco se acerta com o roteiro ao ser lido: uma leitura só serve a todos os encontros.
    const [prep, run] = await Promise.all([readPrep(master, sessionId), readyRuns().findOne({ _id: sessionId, campaignId })])
    const papers = prep.blocks.flatMap(({ id, content }) => (content.kind === "reward" ? content.items.flatMap((row) => (row.type === "document" ? [`document:${id}:${row.id}`] : [])) : []))
    const [cast, places, plans, marks, documents, drafts] = await Promise.all([
        readCast(master, sessionId, save),
        readPlaces(master, sessionId),
        encounters().find({ campaignId, sessionId }, { projection: { sceneId: 1, sceneChosen: 1, started: 1, outcome: 1 } }).toArray(),
        readyMarks().find({ campaignId, $or: [{ sessionId }, { key: { $in: [...prep.scenes.map((scene) => `place:${scene.id}`), ...papers] } }] }).toArray(),
        documentStates(campaignId, prep),
        draftStates(master, run),
    ])
    const planned = new Map(plans.map((doc) => [doc._id, doc]))
    const scenes = await usableScenes(campaignId, [...plans, ...places.places].flatMap((row) => row.sceneId ?? []))
    const grounds = new Map(places.places.map((place) => [place.id, stampOf(placeSource(place, prep.blocks.flatMap((block) => (block.sceneId === place.id ? [block.content] : []))))]))
    const sources: ReadySources = { prep, cast, places, scenes, grounds, documents, drafts, hash, encounters: planned }
    /** O que está ligado a cada lugar agora. A marca de outro mapa não vale para este. */
    const linked = new Map([
        ...places.places.map((place) => [`place:${place.id}`, place.sceneId ?? place.imageId ?? "none"] as const),
        // As marcas de antes da DND-181 misturavam o texto do documento, que o mestre muda à vontade: não dizem se o roteiro mudou.
        ...papers.map((key) => [key, "script"] as const),
    ])
    const known = new Map<string, Mark>(marks.flatMap((doc) => (doc.of === linked.get(doc.key) ? [[doc.key, doc]] : [])))
    return { sources, run, linked, marks: known, items: readyItems(sources, known) }
}
export type ReadyState = Awaited<ReturnType<typeof loadReady>>

/** Guarda de que roteiro cada recurso pronto saiu, para reconhecer uma mudança depois. Não é um aceite do mestre. */
export async function rememberReady({ campaignId }: Master, sessionId: string, { sources, items, marks, linked }: ReadyState) {
    const fresh = sources.prep.canEdit ? unmarked(items, marks) : []
    if (fresh.length)
        await readyMarks().bulkWrite(fresh.map(({ key, stamp }) => ({ updateOne: { filter: { _id: markIdOf(sessionId, key, linked.get(key)) }, update: { $setOnInsert: { ...markOf(campaignId, sessionId, key, linked.get(key)), stamp, auto: true } }, upsert: true } })), { ordered: false })
}
