import type { AnyBulkWriteOperation, ClientSession } from "mongoose"
import { Types } from "mongoose"
import { decideParents, foundIn, matchLabels, placedParent, toImage } from "../../../atlas/assembly"
import { ASSEMBLY_LIMITS } from "../../../atlas/assembly-schema"
import { ATLAS_COLORS, ATLAS_LIMITS as L, type AtlasLevel } from "../../../atlas/constants"
import { ancestorsOf, makesCycle } from "../../../atlas/tree"
import { nameKey } from "../../../journal/aliases"
import { journalEntryInputSchema } from "../../../journal/schema"
import { Atlases, AtlasJourneys, AtlasMarks, AtlasNodes, type AtlasNodeDoc } from "../../../models/atlas"
import { atlasPages, blankPlacement, placements, type AtlasPageDoc, type PageState, type PlacementDoc, type PlacementDoubt } from "../../../models/atlas-assembly"
import type { ImageEdit } from "../../../scene-prep/schema"
import { createEntryIn, entryCreated } from "../../journal/entries"
import type { JournalViewer } from "../../journal/visibility"
import { auditAtlas } from "../realtime"
import { versionImages } from "../view"
import { loadPlaces } from "./context"
import { aiOperation } from "./decisions"
import { assemblyWrite, type AssemblyJob } from "./job"

/** O que a montagem grava no atlas (DND-155). Tudo nasce "Só mestre", e o que o mestre decidiu ou já liberou nunca muda aqui. */

const masterOnly = { mode: "master" as const, memberIds: [] }
const nodesOf = (campaignId: string, session: ClientSession) => AtlasNodes.find({ campaignId }).sort({ order: 1, _id: 1 }).session(session).lean<AtlasNodeDoc[]>()
const treeOf = (nodes: readonly AtlasNodeDoc[]) => new Map(nodes.map((node) => [String(node._id), { id: String(node._id), parentId: node.parentId, entryId: node.entryId }]))
const loadRows = async (campaignId: string, session: ClientSession) => new Map((await placements().find({ campaignId }, { session }).toArray()).map((row) => [row.entryId, row]))

/** Locais que os jogadores já veem num ponto ou numa parada, sem estarem no atlas: entrar como "Só mestre" os esconderia. */
async function shownOutside(campaignId: string, session: ClientSession) {
    const marks = await AtlasMarks.find({ campaignId, "visibility.mode": { $ne: "master" }, entryId: { $ne: null } }).select("entryId").session(session).lean()
    const journeys = await AtlasJourneys.find({ campaignId, "visibility.mode": { $ne: "master" } }).select("stops").session(session).lean()
    return new Set([...marks.map((mark) => mark.entryId!), ...journeys.flatMap((journey) => journey.stops.map((stop) => stop.entryId))])
}

const common = ({ campaignId, userId }: JournalViewer) => ({ campaignId, visibility: masterOnly, createdBy: userId, updatedBy: userId })
const parentKey = (options: readonly string[]) => `parent:${[...options].sort().join(",")}`

/** Põe no atlas os locais já lidos, cada um dentro de quem o contém. Uma transação para todos. */
export async function placePlaces(job: AssemblyJob): Promise<void> {
    const { _id: campaignId, ownerId } = job.doc
    const { created, left } = await assemblyWrite(job, async (viewer, session) => {
        const [places, rows, nodes] = [await loadPlaces(campaignId, session), await loadRows(campaignId, session), await nodesOf(campaignId, session)]
        const shown = await shownOutside(campaignId, session)
        // Tirados antes de a montagem existir: também foi o mestre quem decidiu.
        const withheld = new Set(((await Atlases.findOne({ campaignId }).select("withheld").session(session).lean())?.withheld ?? []).map((row) => row.entryId))
        const read = places.filter((place) => rows.get(place.id)?.digest)
        /** O texto mudou e ainda não foi lido: o que a IA disse do anterior não muda a posição de agora. */
        const stale = new Set(read.filter((place) => rows.get(place.id)!.digest !== place.digest).map((place) => place.id))
        const texts = new Map(places.map((place) => [place.id, `${place.title} ${place.text}`]))
        const tops = new Set(read.filter(({ id }) => foundIn(texts.get(id)!, rows.get(id)!.top)).map(({ id }) => id))
        const decisions = decideParents(new Map(read.map((place) => [place.id, rows.get(place.id)!.claims])), texts, tops)

        const byEntry = new Map(nodes.map((node) => [node.entryId, node]))
        const absent = read.filter(({ id }) => !byEntry.has(id) && !rows.get(id)!.removed && !withheld.has(id))
        const wanted = absent.filter(({ id }) => !shown.has(id) && !stale.has(id))
        const fresh = wanted.slice(0, Math.max(0, L.places - nodes.length))
        const ids = new Map([...nodes.map((node) => [node.entryId, String(node._id)] as const), ...fresh.map(({ id }) => [id, String(new Types.ObjectId())] as const)])
        const entryOf = new Map([...ids].map(([entryId, id]) => [id, entryId]))
        const tree = treeOf(nodes)
        const released = new Set(nodes.filter((node) => node.visibility.mode !== "master").flatMap((node) => [String(node._id), ...ancestorsOf(tree, String(node._id)).map((place) => place.id)]))
        const last = new Map<string | null, number>()
        for (const node of nodes) last.set(node.parentId, Math.max(last.get(node.parentId) ?? -1, node.order))
        const nextOrder = (parentId: string | null) => {
            const order = (last.get(parentId) ?? -1) + 1
            last.set(parentId, order)
            return order
        }
        const desired = (entryId: string) => ids.get(placedParent(entryId, decisions, (id) => ids.has(id)) ?? "") ?? null

        if (fresh.length)
            await AtlasNodes.insertMany(
                fresh.map(({ id }) => {
                    const parentId = desired(id)
                    tree.set(ids.get(id)!, { id: ids.get(id)!, parentId, entryId: id })
                    return { ...common(viewer), _id: new Types.ObjectId(ids.get(id)!), operation: aiOperation(ids.get(id)!), entryId: id, parentId, order: nextOrder(parentId), level: rows.get(id)!.level }
                }),
                { session },
            )

        const moves: AnyBulkWriteOperation<AtlasNodeDoc>[] = []
        const doubts = new Map<string, PlacementDoubt[]>()
        const flag = (entryId: string, doubt: PlacementDoubt) => doubts.set(entryId, [...(doubts.get(entryId) ?? []), doubt])
        for (const { id } of absent) if (shown.has(id)) flag(id, { key: "hidden", kind: "hidden" })
        for (const place of read) {
            const row = rows.get(place.id)!
            const nodeId = ids.get(place.id)
            if (!nodeId || row.by.parent) continue
            // Nem quem está dentro dele: o vínculo pode ter saído daquele texto.
            if (stale.has(place.id) || stale.has(entryOf.get(byEntry.get(place.id)?.parentId ?? "") ?? "")) {
                for (const doubt of row.doubts) if (doubt.kind === "parent") flag(place.id, doubt)
                continue
            }
            const node = byEntry.get(place.id)
            const doubt = decisions.get(place.id)!.doubt
            const unplaced = doubt?.reason === "unplaced"
            // Quem o mestre já situou à mão não gera dúvida.
            if (node && !row.placed && (node.parentId || unplaced)) continue
            // Quem nasceu de um mapa já é conferido por isso.
            const told = unplaced && (row.dismissed.includes("new") || row.doubts.some(({ kind }) => kind === "new"))
            if (doubt && !told) {
                const options = doubt.options.slice(0, ASSEMBLY_LIMITS.options)
                flag(place.id, { key: parentKey(options), kind: "parent", reason: doubt.reason, options })
            }
            if (!node) continue
            const parentId = desired(place.id)
            if (parentId === node.parentId) continue
            const suggest = (reason: "manual" | "released" | "cycle") => parentId && flag(place.id, { key: parentKey([entryOf.get(parentId)!]), kind: "parent", reason, options: [entryOf.get(parentId)!] })
            if (!row.placed) suggest("manual")
            else if (released.has(nodeId)) suggest("released")
            else if (makesCycle(tree, nodeId, parentId)) suggest("cycle")
            else {
                tree.set(nodeId, { ...tree.get(nodeId)!, parentId })
                moves.push({ updateOne: { filter: { _id: node._id }, update: { $set: { parentId, order: nextOrder(parentId) }, $inc: { revision: 1 } } } })
            }
        }
        for (const node of nodes) {
            const row = rows.get(node.entryId)
            if (row?.placed && row.level && row.level !== node.level && !row.by.level && node.visibility.mode === "master") moves.push({ updateOne: { filter: { _id: node._id }, update: { $set: { level: row.level }, $inc: { revision: 1 } } } })
        }
        if (moves.length) await AtlasNodes.bulkWrite(moves, { session })

        const added = new Set(fresh.map(({ id }) => id))
        const saves = [...rows.values()].flatMap((row) => {
            const next = [...row.doubts.filter((doubt) => doubt.kind !== "parent" && doubt.kind !== "hidden"), ...(doubts.get(row.entryId) ?? []).filter((doubt) => !row.dismissed.includes(doubt.key))]
            if (!added.has(row.entryId) && JSON.stringify(next) === JSON.stringify(row.doubts)) return []
            return [{ updateOne: { filter: { _id: row._id }, update: { $set: { doubts: next, updatedAt: Date.now(), ...(added.has(row.entryId) ? { placed: true } : {}) } } } }]
        })
        if (saves.length) await placements().bulkWrite(saves, { session })
        return { created: fresh.length, left: wanted.length - fresh.length }
    })
    job.doc.left = { ...job.doc.left, places: left }
    if (created) await auditAtlas(ownerId, "LugarAtlas", campaignId, "CRIAR", { campaignId, action: "montar-ia", places: created })
}

/** De quem o mapa é: o lugar que a página já tem ou o que nasce dela, só quando o mapa mostra ao menos dois lugares conhecidos. */
export async function placeOfPage(job: AssemblyJob, page: AtlasPageDoc): Promise<string | null> {
    if (page.entryId || !page.name) return page.entryId
    const { _id: campaignId } = job.doc
    const result = await assemblyWrite(job, async (viewer, session) => {
        const places = await loadPlaces(campaignId, session)
        const known = places.find((place) => place.names.some((name) => nameKey(name) === nameKey(page.name)))
        const link = (entryId: string) => atlasPages().updateOne({ _id: page._id }, { $set: { entryId, updatedAt: Date.now() } }, { session })
        if (known) {
            await link(known.id)
            return { entryId: known.id, viewer: null }
        }
        const shows = [...matchLabels(page.reading!.labels, places.map((place) => ({ id: place.id, names: place.names, number: "", inside: false }))).values()].filter((match) => match.certain)
        if (shows.length < 2 || (await AtlasNodes.countDocuments({ campaignId }).session(session)) >= L.places) return null
        const { id: entryId } = await createEntryIn(viewer, session, aiOperation(page._id), journalEntryInputSchema.parse({ kind: "location", title: page.name }))
        const last = await AtlasNodes.findOne({ campaignId, parentId: null }).sort({ order: -1 }).select("order").session(session).lean()
        await AtlasNodes.create([{ ...common(viewer), operation: aiOperation(page._id), entryId, parentId: null, order: (last?.order ?? -1) + 1, level: page.level }], { session })
        const digest = (await loadPlaces(campaignId, session)).find((place) => place.id === entryId)!.digest
        const row = { ...blankPlacement(campaignId, entryId), digest, level: page.level, placed: true, doubts: [{ key: "new", kind: "new" as const }] }
        await placements().insertOne(row, { session })
        await link(entryId)
        return { entryId, viewer }
    })
    if (result?.viewer) await entryCreated(result.viewer, result.entryId)
    return result?.entryId ?? null
}

const WIDE: readonly (AtlasLevel | null)[] = ["world", "continent", "region"]

/** Liga o mapa ao lugar e marca nele quem foi lido com clareza; o resto vira dúvida, nunca um ponto. Refazer só acrescenta o que falta. */
export async function attachMap(job: AssemblyJob, page: AtlasPageDoc, edit: Pick<ImageEdit, "rotation" | "area">): Promise<PageState> {
    const { _id: campaignId, ownerId } = job.doc
    const { mapId, versionId } = page.map!
    const result = await assemblyWrite(job, async (viewer, session): Promise<{ state: PageState; points: number }> => {
        const nodes = await nodesOf(campaignId, session)
        const node = nodes.find((row) => row.entryId === page.entryId)
        const rows = await loadRows(campaignId, session)
        const own = rows.get(page.entryId!)
        if (!node) return { state: "none", points: 0 }
        const nodeId = String(node._id)
        if (node.masterVersionId !== versionId) {
            // A decisão pode ter mudado enquanto o mapa era lido.
            const confirmed = !!(await atlasPages().findOne({ _id: page._id }, { projection: { confirmed: 1 }, session }))?.confirmed
            if (node.mapId || (own?.by.map && !confirmed)) return { state: "none", points: 0 }
            if (node.visibility.mode !== "master" && !confirmed) {
                await atlasPages().updateOne({ _id: page._id }, { $set: { options: [page.entryId!] } }, { session })
                return { state: "doubt", points: 0 }
            }
            await AtlasNodes.updateOne({ _id: node._id }, { $set: { mapId, masterVersionId: versionId }, $inc: { revision: 1 } }, { session })
        }
        const image = (await versionImages(campaignId, [versionId], session)).get(versionId)
        if (!image) return { state: "none", points: 0 }

        const tree = treeOf(nodes)
        const above = new Set([nodeId, ...ancestorsOf(tree, nodeId).map((place) => place.id)])
        const idOf = new Map(nodes.map((row) => [row.entryId, String(row._id)]))
        const within = (entryId: string) => !!idOf.get(entryId) && ancestorsOf(tree, idOf.get(entryId)!).some((place) => place.id === nodeId)
        const targets = (await loadPlaces(campaignId, session))
            .filter(({ id }) => !above.has(idOf.get(id) ?? "") && !rows.get(id)?.removed)
            .map(({ id, names }) => ({ id, names, number: rows.get(id)?.number ?? "", inside: within(id) }))
        const marks = await AtlasMarks.find({ campaignId, nodeId }).select("entryId").session(session).lean()
        const marked = new Set(marks.map((mark) => mark.entryId))
        const matches = matchLabels(page.reading!.labels, targets)
        const wide = WIDE.includes(node.level ?? page.level)
        const { width, height } = image.asset
        let free = L.marks - marks.length
        const points: Record<string, unknown>[] = []
        const saves = new Map<string, PlacementDoc>()
        for (const { id } of targets) {
            const row = rows.get(id) ?? blankPlacement(campaignId, id)
            const match = matches.get(id)
            const direct = tree.get(idOf.get(id) ?? "")?.parentId === nodeId
            let next = row
            // Aparecer no mapa de uma região é estar nela, se o texto não disser outra coisa.
            if (match?.certain && wide && !row.claims.some((claim) => claim.map && claim.to === page.entryId)) next = { ...next, claims: [...next.claims, { to: page.entryId!, type: "inside", quote: "", map: true }] }
            const key = `point:${nodeId}`
            const rest = next.doubts.filter((doubt) => doubt.key !== key)
            if (marked.has(id) || row.unmarked.includes(nodeId) || !(match || direct)) {
                if (rest.length < next.doubts.length) next = { ...next, doubts: rest }
            } else {
                const point = match ? toImage(match.label, edit, { width, height }) : null
                if (match?.certain && match.label.exact && point && free > 0) {
                    free--
                    points.push({ ...common(viewer), operation: aiOperation(nodeId, id), nodeId, shape: "point", entryId: id, label: "", points: [point], color: ATLAS_COLORS[0] })
                    next = { ...next, doubts: rest }
                } else if (!row.dismissed.includes(key)) next = { ...next, doubts: [...rest, { key, kind: "point", nodeId, name: match?.label.text ?? "", point }] }
            }
            if (next !== row) saves.set(id, next)
        }
        if (points.length) await AtlasMarks.insertMany(points, { session })
        if (saves.size) await placements().bulkWrite([...saves.values()].map(({ _id, ...row }) => ({ replaceOne: { filter: { _id }, replacement: { ...row, updatedAt: Date.now() }, upsert: true } })), { session })
        return { state: "done", points: points.length }
    })
    if (result.points) await auditAtlas(ownerId, "MarcaAtlas", campaignId, "CRIAR", { campaignId, action: "montar-ia", points: result.points })
    return result.state
}
