import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { ATLAS_COLORS, ATLAS_LIMITS as L } from "../../atlas/constants"
import { scalePoints } from "../../atlas/geometry"
import type { PlaceChanges, PlaceInput, PlaceLoss, PlacePerson, PlaceSceneInput } from "../../atlas/schema"
import { makesCycle } from "../../atlas/tree"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { relationKey, type JournalRelation } from "../../journal/relations"
import { journalEntryInputSchema } from "../../journal/schema"
import { Atlases, AtlasJourneys, AtlasMarks, AtlasNodes, type AtlasNodeDoc } from "../../models/atlas"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Maps } from "../../models/maps"
import { Scenes } from "../../models/scenes"
import { createEntryIn, entryCreated, entryUpdated, updateEntryIn } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { runSceneCommand } from "../scenes"
import { sameCoordinates } from "../scene-prep/link"
import { inputOf, readersInput } from "../structure/sheets"
import { changedByMaster, markedByMaster, placedByMaster, removedByMaster } from "./assembly/decisions"
import { placements, type PlacementField } from "../../models/atlas-assembly"
import { announceAtlas, auditAtlas, lockAtlas, trackAtlas } from "./realtime"
import { atlasConflict, atlasTransaction, badReference, checkVisibility, limited, requireEntries, requireImage, requireInside, requireNode, same, type Announced, type Written } from "./store"
import { placeMissing, versionImages } from "./view"

/** Lugares do atlas (DND-140): vincular, mover, classificar, trocar a imagem, ligar cenas e remover. Nada aqui publica uma cena. */

const masterOnly = { mode: "master" as const, memberIds: [] }

async function finish(viewer: Pick<JournalViewer, "campaignId" | "userId">, result: Written & Announced, acao: "CRIAR" | "ATUALIZAR" | "EXCLUIR", action: string, extra: Record<string, unknown> = {}) {
    if (result.changed) {
        await auditAtlas(viewer.userId, "LugarAtlas", result.id, acao, { campaignId: viewer.campaignId, action, revision: result.revision, ...extra })
        await result.announce()
    }
    return { id: result.id, revision: result.revision }
}

const nodesOf = (campaignId: string, session: ClientSession) => AtlasNodes.find({ campaignId }).sort({ order: 1, _id: 1 }).session(session).lean<AtlasNodeDoc[]>()

async function saveOrder(campaignId: string, ids: readonly string[], session: ClientSession) {
    if (ids.length) await AtlasNodes.bulkWrite(ids.map((_id, order) => ({ updateOne: { filter: { _id, campaignId }, update: { $set: { order } } } })), { session })
}

/** O que se apaga é o que o mestre confirmou. Marcar ou traçar não muda a revisão do lugar, então a contagem é conferida aqui. */
async function requireLoss(campaignId: string, nodeId: string, seen: PlaceLoss, session: ClientSession) {
    const marks = await AtlasMarks.countDocuments({ campaignId, nodeId }).session(session)
    const journeys = await AtlasJourneys.find({ campaignId, "traces.nodeId": nodeId }).select("traces").session(session).lean()
    const traces = journeys.flatMap((journey) => journey.traces).filter((trace) => trace.nodeId === nodeId).length
    if (marks !== seen.marks || traces !== seen.traces) throw new DomainError(409, "O que está desenhado neste mapa mudou. Confira de novo o que será apagado.", "PLACE_LOSS_CHANGED")
}

/** A versão existe, é deste mapa e o mapa está na campanha. */
async function requireVersion(campaignId: string, mapId: string, versionId: string, session: ClientSession, active = true) {
    const image = (await versionImages(campaignId, [versionId], session)).get(versionId)
    if (!image || image.mapId !== mapId || (active && !(await Maps.exists({ campaignId, _id: mapId, status: "active" }).session(session)))) throw badReference("Este mapa não está mais na campanha.")
    return { width: image.asset.width, height: image.asset.height }
}

export async function createPlace(master: Master, operation: string, input: PlaceInput) {
    const { viewer, entry, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        const done = await AtlasNodes.findOne({ campaignId, operation }).session(session).lean()
        if (done) return { viewer, entry: null, ...same(done) }
        if ((await AtlasNodes.countDocuments({ campaignId }).session(session)) >= L.places) throw limited(`O atlas aceita até ${L.places} lugares.`)
        const parent = input.parentId ? await requireNode(campaignId, input.parentId, session) : null
        if (input.map) await requireVersion(campaignId, input.map.mapId, input.map.versionId, session)
        if (input.entryId) {
            await requireEntries(campaignId, [input.entryId], session, "location")
            const placed = await AtlasNodes.findOne({ campaignId, entryId: input.entryId }).select("_id").session(session).lean()
            if (placed) throw new DomainError(409, "Este local já está no atlas. Mova-o ou marque-o em outro mapa.", "PLACE_EXISTS", { placeId: String(placed._id) })
        }
        const created = input.entryId ? null : await createEntryIn(viewer, session, operation, journalEntryInputSchema.parse({ kind: "location", title: input.title }))
        const entryId = input.entryId ?? created!.id
        const last = await AtlasNodes.findOne({ campaignId, parentId: input.parentId }).sort({ order: -1 }).select("order").session(session).lean()
        const common = { campaignId, visibility: masterOnly, createdBy: userId, updatedBy: userId, operation }
        const [node] = await AtlasNodes.create([{ ...common, entryId, parentId: input.parentId, order: (last?.order ?? -1) + 1, level: input.level, mapId: input.map?.mapId ?? null, masterVersionId: input.map?.versionId ?? null }], { session })
        // De volta ao atlas, quem o vê é decidido no próprio lugar, que nasce "Só mestre".
        await Atlases.updateOne({ campaignId }, { $pull: { withheld: { entryId } } }, { session })
        await placedByMaster(campaignId, entryId, session)
        if (parent && input.point) {
            await requireInside(parent, [input.point], session)
            if ((await AtlasMarks.countDocuments({ campaignId, nodeId: input.parentId }).session(session)) >= L.marks) throw limited(`Cada mapa aceita até ${L.marks} itens.`)
            await AtlasMarks.create([{ ...common, nodeId: input.parentId!, shape: "point", entryId, label: "", points: [input.point], color: ATLAS_COLORS[0] }], { session })
            await markedByMaster(campaignId, entryId, input.parentId!, false, session)
        }
        return { viewer, entry: created?.created ? created.id : null, id: String(node!._id), revision: 1, changed: true }
    })
    if (entry) await entryCreated(viewer, entry)
    return finish(viewer, result, "CRIAR", "criar-lugar", { newEntry: !!entry })
}

/** Leva o que está desenhado para a imagem nova. Sem as mesmas coordenadas, só com a conferência do mestre. */
async function replaceImage(node: AtlasNodeDoc, map: NonNullable<PlaceChanges["map"]>, session: ClientSession) {
    const { campaignId } = node
    const nodeId = String(node._id)
    const to = await requireVersion(campaignId, map.mapId, map.versionId, session, map.mapId !== node.mapId)
    const before = node.masterVersionId
    if (!before || before === map.versionId) return true
    if (await sameCoordinates(campaignId, before, map.versionId)) return true
    const [marks, journeys] = await Promise.all([
        AtlasMarks.find({ campaignId, nodeId }).select("points").session(session).lean(),
        AtlasJourneys.find({ campaignId, "traces.nodeId": nodeId }).select("traces").session(session).lean(),
    ])
    if (marks.length || journeys.length) {
        if (!map.adjust) throw new DomainError(409, "A imagem nova tem outras medidas ou outro enquadramento. Confira onde cada item vai ficar antes de salvar.", "MAP_RESIZED")
        const from = await requireImage(node, session).catch(() => to)
        if (marks.length) await AtlasMarks.bulkWrite(marks.map((mark) => ({ updateOne: { filter: { _id: mark._id }, update: { $set: { points: scalePoints(mark.points, from, to) }, $inc: { revision: 1 } } } })), { session })
        for (const journey of journeys)
            await AtlasJourneys.updateOne({ _id: journey._id }, { $set: { traces: journey.traces.map((trace) => (trace.nodeId === nodeId ? { ...trace, points: scalePoints(trace.points, from, to) } : trace)) }, $inc: { revision: 1 } }, { session })
    }
    return false
}

/** `reviewed`: o mestre aceitou o que a montagem perguntou; não é uma correção dela. */
export async function updatePlace(master: Master, id: string, revision: number, operation: string, changes: PlaceChanges, { reviewed = false }: { reviewed?: boolean } = {}) {
    const { viewer, entry, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        const node = await requireNode(campaignId, id, session)
        if (node.lastOperation === operation) return { viewer, entry: null, ...same(node) }
        if (node.revision !== revision) throw atlasConflict()
        const set: Partial<AtlasNodeDoc> = { updatedBy: userId, lastOperation: operation }

        if (changes.level !== undefined) set.level = changes.level
        if (changes.visibility) set.visibility = await checkVisibility(campaignId, changes.visibility, session)
        if (changes.sceneIds) set.sceneIds = node.sceneIds.filter((sceneId) => changes.sceneIds!.includes(sceneId))

        if (changes.map === null && node.mapId) {
            if (await AtlasMarks.exists({ campaignId, nodeId: id }).session(session)) throw new DomainError(409, "Apague o que está marcado neste mapa antes de tirar a imagem, ou troque a imagem por outra.", "MAP_HAS_MARKS")
            await requireLoss(campaignId, id, { marks: 0, traces: changes.traces ?? 0 }, session)
            Object.assign(set, { mapId: null, masterVersionId: null, playerVersionId: null })
            await AtlasJourneys.updateMany({ campaignId, "traces.nodeId": id }, { $pull: { traces: { nodeId: id } }, $inc: { revision: 1 } }, { session })
        } else if (changes.map) {
            const kept = await replaceImage(node, changes.map, session)
            // Outra imagem do mestre pede outra dos jogadores: a de antes mostraria os itens fora do lugar.
            Object.assign(set, { mapId: changes.map.mapId, masterVersionId: changes.map.versionId, ...(kept && changes.map.mapId === node.mapId ? {} : { playerVersionId: null }) })
        }
        if (changes.playerVersionId !== undefined) {
            const { mapId, masterVersionId } = { mapId: node.mapId, masterVersionId: node.masterVersionId, ...set }
            if (changes.playerVersionId) {
                if (!mapId || !masterVersionId) throw badReference("Escolha primeiro a imagem do mestre.")
                await requireVersion(campaignId, mapId, changes.playerVersionId, session, false)
                if (!(await sameCoordinates(campaignId, masterVersionId, changes.playerVersionId))) throw new DomainError(400, "A imagem dos jogadores precisa ter o mesmo enquadramento da do mestre.", "PLAYER_IMAGE_MISMATCH")
            }
            set.playerVersionId = changes.playerVersionId
        }

        if (changes.parentId !== undefined || changes.index !== undefined) {
            const nodes = await nodesOf(campaignId, session)
            const tree = new Map(nodes.map((row) => [String(row._id), { id: String(row._id), parentId: row.parentId }]))
            const parentId = changes.parentId === undefined ? node.parentId : changes.parentId
            if (parentId) await requireNode(campaignId, parentId, session)
            if (makesCycle(tree, id, parentId)) throw new DomainError(400, "Um lugar não pode ficar dentro dele mesmo.", "PLACE_CYCLE")
            set.parentId = parentId
            const held = nodes.filter((row) => row.parentId === parentId).map((row) => String(row._id))
            const siblings = held.filter((sibling) => sibling !== id)
            // Confirmar onde ele já está não o leva para o fim.
            siblings.splice(changes.index ?? (held.includes(id) ? held.indexOf(id) : siblings.length), 0, id)
            await saveOrder(campaignId, siblings, session)
        }

        let entry = null
        if (changes.title !== undefined) {
            const doc = await JournalEntries.findOne({ campaignId, _id: node.entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
            if (!doc) throw badReference("O registro deste lugar não está mais no diário.")
            if (doc.draft.title !== changes.title) entry = { id: node.entryId, change: await updateEntryIn(viewer, session, node.entryId, doc.revision, { ...inputOf(doc), title: changes.title }, { review: { ...readersInput(doc), title: changes.title } }) }
        }
        const decided = ([["parent", changes.parentId, node.parentId], ["level", changes.level, node.level], ["map", changes.map === undefined ? undefined : (changes.map?.versionId ?? null), node.masterVersionId]] as const).filter(([, next]) => next !== undefined)
        const moved = decided.flatMap(([field, next, before]): PlacementField[] => (next === before || reviewed ? [] : [field]))
        await changedByMaster(campaignId, node.entryId, decided.map(([field]) => field), moved, session)
        // Os pontos em dúvida eram da imagem de antes.
        if (changes.map !== undefined && set.masterVersionId !== node.masterVersionId) await placements().updateMany({ campaignId, "doubts.nodeId": id }, { $pull: { doubts: { nodeId: id } } as never }, { session })
        const saved = await AtlasNodes.updateOne({ _id: id, campaignId, revision }, { $set: set, $inc: { revision: 1 } }, { session })
        if (!saved.matchedCount) throw atlasConflict()
        return { viewer, entry, id, revision: revision + 1, changed: true }
    })
    if (entry) await entryUpdated(viewer, entry.id, entry.change)
    return finish(viewer, result, "ATUALIZAR", "mudar-lugar", { fields: Object.keys(changes) })
}

/**
 * Tira o lugar do atlas: quem estava nele sobe um nível, e só os itens daquele mapa são apagados. A entrada do diário continua. Os pontos
 * dele em outros mapas e as paradas ficam, e quem não via o lugar continua sem vê-los.
 */
export async function removePlace(master: Master, id: string, revision: number, seen: PlaceLoss) {
    const { viewer, children, marks, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId } = viewer
        const nodes = await nodesOf(campaignId, session)
        const node = nodes.find((row) => String(row._id) === id)
        // Repetir a remoção não é um erro.
        if (!node) return { viewer, children: 0, marks: 0, id, revision, changed: false }
        if (node.revision !== revision) throw atlasConflict()
        await requireLoss(campaignId, id, seen, session)
        const ids = (parentId: string | null) => nodes.filter((row) => row.parentId === parentId).map((row) => String(row._id))
        const children = ids(id)
        await AtlasNodes.updateMany({ campaignId, parentId: id }, { $set: { parentId: node.parentId }, $inc: { revision: 1 } }, { session })
        await saveOrder(campaignId, ids(node.parentId).flatMap((sibling) => (sibling === id ? children : [sibling])), session)
        await AtlasNodes.deleteOne({ _id: id, campaignId }, { session })
        const { deletedCount: marks } = await AtlasMarks.deleteMany({ campaignId, nodeId: id }, { session })
        await AtlasJourneys.updateMany({ campaignId, "traces.nodeId": id }, { $pull: { traces: { nodeId: id } }, $inc: { revision: 1 } }, { session })
        const { entryId, visibility } = node
        await removedByMaster(campaignId, entryId, id, session)
        if (visibility.mode !== "party" && ((await AtlasMarks.exists({ campaignId, entryId }).session(session)) || (await AtlasJourneys.exists({ campaignId, "stops.entryId": entryId }).session(session))))
            await Atlases.updateOne({ campaignId }, { $push: { withheld: { entryId, visibility } } }, { session })
        return { viewer, children: children.length, marks, id, revision, changed: true }
    })
    return finish(viewer, result, "EXCLUIR", "remover-lugar", { children, marks })
}

/** Liga uma cena da campanha, ou cria uma privada a partir de um mapa calibrado. A mesa publicada não muda. */
export async function addScene(master: Master, id: string, revision: number, operation: string, input: PlaceSceneInput) {
    const { campaignId, userId } = master
    const link = async (sceneId: string, session: ClientSession): Promise<Written> => {
        const node = await requireNode(campaignId, id, session)
        if (node.lastOperation === operation) return same(node)
        if (node.revision !== revision) throw atlasConflict()
        if (node.sceneIds.length >= L.scenes) throw limited(`Cada lugar aceita até ${L.scenes} cenas.`)
        await AtlasNodes.updateOne({ _id: id }, { $addToSet: { sceneIds: sceneId }, $set: { lastOperation: operation, updatedBy: userId }, $inc: { revision: 1 } }, { session })
        return { id, revision: revision + 1, changed: true }
    }
    if ("mapId" in input) {
        let readers: string[] = []
        // A cena e o vínculo são gravados juntos: ou os dois existem, ou nenhum.
        const scene = await runSceneCommand({
            campaignId,
            actor: userId,
            action: "create",
            revision: 0,
            expected: null,
            input: { name: input.name, mapId: input.mapId, mapVersionId: input.versionId },
            operation: `atlas:${id}:${operation}`,
            within: async (sceneId, session) => {
                await lockAtlas(campaignId, session)
                ;({ readers } = await trackAtlas(campaignId, session, () => link(sceneId, session)))
            },
        })
        const sceneId = scene.id
        if (scene.changed) return { ...(await finish(master, { id, revision: revision + 1, changed: true, announce: () => announceAtlas(campaignId, userId, readers) }, "ATUALIZAR", "ligar-cena", { sceneId })), sceneId }
        const node = await AtlasNodes.findOne({ campaignId, _id: id }).select("revision").lean()
        if (!node) throw placeMissing()
        return { id, revision: node.revision, sceneId }
    }
    const { sceneId } = input
    const { viewer, ...result } = await atlasTransaction(campaignId, userId, async (viewer, session) => {
        if (!(await Scenes.exists({ campaignId, _id: sceneId }).session(session))) throw badReference("Esta cena não está mais na campanha.")
        return { viewer, ...(await link(sceneId, session)) }
    })
    return { ...(await finish(viewer, result, "ATUALIZAR", "ligar-cena", { sceneId })), sceneId }
}

/** Liga um NPC ou personagem ao lugar, com o papel dele, na entrada do local. Se ele já estava lá, muda só o papel. */
export async function linkPerson(master: Master, entryId: string, { entryId: person, label }: PlacePerson) {
    const { viewer, change } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId } = viewer
        const doc = await JournalEntries.findOne({ campaignId, _id: entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
        if (!doc) throw badReference("O registro deste lugar não está mais no diário.")
        if (!(await JournalEntries.exists({ campaignId, _id: person, deletedAt: null, kind: { $in: ["npc", "character"] } }).session(session))) throw badReference("Escolha um NPC ou personagem do diário.")
        // Pode haver mais de uma relação com a mesma pessoa: o papel fica na primeira que ainda vale.
        const role = doc.draft.relations.find((relation) => relation.entryId === person && !relation.until)
        const taken = doc.draft.relations.some((relation) => relationKey(relation) === person)
        const next = <T extends { relations: JournalRelation[] }>(input: T): T => ({
            ...input,
            relations: role ? input.relations.map((relation) => (relationKey(relation) === relationKey(role) ? { ...relation, label } : relation)) : [...input.relations, { entryId: person, label, ...(taken ? { id: randomUUID() } : {}) }],
        })
        const input = next(inputOf(doc))
        if (role && (role.label ?? "") === label) return { viewer, change: null }
        if (input.relations.length > JOURNAL_LIMITS.relations) throw limited(`Cada registro aceita até ${JOURNAL_LIMITS.relations} relações.`)
        return { viewer, change: await updateEntryIn(viewer, session, entryId, doc.revision, input, { review: next(readersInput(doc)) }) }
    })
    if (change) await entryUpdated(viewer, entryId, change)
    return null
}
