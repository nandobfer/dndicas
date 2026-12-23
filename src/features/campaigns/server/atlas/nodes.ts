import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { ATLAS_COLORS, ATLAS_LIMITS as L } from "../../atlas/constants"
import { scalePoints } from "../../atlas/geometry"
import type { PlaceChanges, PlaceInput, PlacePerson, PlaceSceneInput } from "../../atlas/schema"
import { makesCycle, outline } from "../../atlas/tree"
import { JOURNAL_LIMITS } from "../../journal/constants"
import { journalEntryInputSchema } from "../../journal/schema"
import { AtlasJourneys, AtlasMarks, AtlasNodes, type AtlasNodeDoc } from "../../models/atlas"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { Maps } from "../../models/maps"
import { Scenes } from "../../models/scenes"
import { createEntryIn, entryCreated, entryUpdated, updateEntryIn } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { runSceneCommand } from "../scenes"
import { sameCoordinates } from "../scene-prep/link"
import { inputOf, readersInput } from "../structure/sheets"
import { auditAtlas, notifyAtlas, type AtlasAudience } from "./realtime"
import { atlasConflict, atlasTransaction, badReference, checkVisibility, limited, requireEntries, requireImage, requireInside, requireNode, same, type Written } from "./store"
import { versionImages } from "./view"

/** Lugares do atlas (DND-140): vincular, mover, classificar, trocar a imagem, ligar cenas e remover. Nada aqui publica uma cena. */

const audienceOf = ({ visibility, entryId }: Pick<AtlasNodeDoc, "visibility" | "entryId">): AtlasAudience => ({ visibility, entryId })
const masterOnly = { mode: "master" as const, memberIds: [] }

async function finish(viewer: Pick<JournalViewer, "campaignId" | "userId" | "ownerId">, result: Written, acao: "CRIAR" | "ATUALIZAR" | "EXCLUIR", action: string, extra: Record<string, unknown> = {}) {
    if (result.changed) {
        await auditAtlas(viewer.userId, "LugarAtlas", result.id, acao, { campaignId: viewer.campaignId, action, revision: result.revision, ...extra })
        await notifyAtlas(viewer.campaignId, viewer.ownerId, result.audience)
    }
    return { id: result.id, revision: result.revision }
}

const nodesOf = (campaignId: string, session: ClientSession) => AtlasNodes.find({ campaignId }).sort({ order: 1, _id: 1 }).session(session).lean<AtlasNodeDoc[]>()
const treeOf = (nodes: readonly AtlasNodeDoc[]) => nodes.map((node) => ({ id: String(node._id), parentId: node.parentId, node }))

async function saveOrder(campaignId: string, ids: readonly string[], session: ClientSession) {
    if (ids.length) await AtlasNodes.bulkWrite(ids.map((_id, order) => ({ updateOne: { filter: { _id, campaignId }, update: { $set: { order } } } })), { session })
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
        if (parent && input.point) {
            await requireInside(parent, [input.point], session)
            if ((await AtlasMarks.countDocuments({ campaignId, nodeId: input.parentId }).session(session)) >= L.marks) throw limited(`Cada mapa aceita até ${L.marks} itens.`)
            await AtlasMarks.create([{ ...common, nodeId: input.parentId!, shape: "point", entryId, label: "", points: [input.point], color: ATLAS_COLORS[0] }], { session })
        }
        return { viewer, entry: created?.created ? created.id : null, id: String(node!._id), revision: 1, changed: true, audience: [] as AtlasAudience[] }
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

export async function updatePlace(master: Master, id: string, revision: number, operation: string, changes: PlaceChanges) {
    const { viewer, entry, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        const node = await requireNode(campaignId, id, session)
        if (node.lastOperation === operation) return { viewer, entry: null, ...same(node) }
        if (node.revision !== revision) throw atlasConflict()
        const set: Partial<AtlasNodeDoc> = { updatedBy: userId, lastOperation: operation }
        const audience = [audienceOf(node)]

        if (changes.level !== undefined) set.level = changes.level
        if (changes.visibility) {
            set.visibility = await checkVisibility(campaignId, changes.visibility, session)
            audience.push({ visibility: set.visibility, entryId: node.entryId })
        }
        if (changes.sceneIds) set.sceneIds = node.sceneIds.filter((sceneId) => changes.sceneIds!.includes(sceneId))

        if (changes.map === null && node.mapId) {
            if (await AtlasMarks.exists({ campaignId, nodeId: id }).session(session)) throw new DomainError(409, "Apague o que está marcado neste mapa antes de tirar a imagem, ou troque a imagem por outra.", "MAP_HAS_MARKS")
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
            const tree = new Map(treeOf(nodes).map((row) => [row.id, row]))
            const parentId = changes.parentId === undefined ? node.parentId : changes.parentId
            if (parentId) await requireNode(campaignId, parentId, session)
            if (makesCycle(tree, id, parentId)) throw new DomainError(400, "Um lugar não pode ficar dentro dele mesmo.", "PLACE_CYCLE")
            set.parentId = parentId
            const siblings = nodes.filter((row) => row.parentId === parentId && String(row._id) !== id).map((row) => String(row._id))
            siblings.splice(changes.index ?? siblings.length, 0, id)
            await saveOrder(campaignId, siblings, session)
            // Quem vê um lugar de dentro também o vê mudar de posição, mesmo que este esteja oculto.
            const rows = outline(treeOf(nodes))
            const start = rows.findIndex((row) => row.id === id)
            const inside = rows.slice(start + 1)
            const end = inside.findIndex((row) => row.depth <= rows[start]!.depth)
            audience.push(...(end < 0 ? inside : inside.slice(0, end)).map((row) => audienceOf(row.node)))
        }

        let entry = null
        if (changes.title !== undefined) {
            const doc = await JournalEntries.findOne({ campaignId, _id: node.entryId, deletedAt: null }).session(session).lean<JournalEntryDoc>()
            if (!doc) throw badReference("O registro deste lugar não está mais no diário.")
            if (doc.draft.title !== changes.title) entry = { id: node.entryId, change: await updateEntryIn(viewer, session, node.entryId, doc.revision, { ...inputOf(doc), title: changes.title }, { review: { ...readersInput(doc), title: changes.title } }) }
        }
        const saved = await AtlasNodes.updateOne({ _id: id, campaignId, revision }, { $set: set, $inc: { revision: 1 } }, { session })
        if (!saved.matchedCount) throw atlasConflict()
        return { viewer, entry, id, revision: revision + 1, changed: true, audience }
    })
    if (entry) await entryUpdated(viewer, entry.id, entry.change)
    return finish(viewer, result, "ATUALIZAR", "mudar-lugar", { fields: Object.keys(changes) })
}

/** Tira o lugar do atlas: quem estava nele sobe um nível, e só os itens daquele mapa são apagados. A entrada do diário continua. */
export async function removePlace(master: Master, id: string, revision: number) {
    const { viewer, children, marks, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId } = viewer
        const nodes = await nodesOf(campaignId, session)
        const node = nodes.find((row) => String(row._id) === id)
        // Repetir a remoção não é um erro.
        if (!node) return { viewer, children: 0, marks: 0, id, revision, changed: false, audience: [] as AtlasAudience[] }
        if (node.revision !== revision) throw atlasConflict()
        const ids = (parentId: string | null) => nodes.filter((row) => row.parentId === parentId).map((row) => String(row._id))
        const children = ids(id)
        await AtlasNodes.updateMany({ campaignId, parentId: id }, { $set: { parentId: node.parentId }, $inc: { revision: 1 } }, { session })
        await saveOrder(campaignId, ids(node.parentId).flatMap((sibling) => (sibling === id ? children : [sibling])), session)
        await AtlasNodes.deleteOne({ _id: id, campaignId }, { session })
        const { deletedCount: marks } = await AtlasMarks.deleteMany({ campaignId, nodeId: id }, { session })
        await AtlasJourneys.updateMany({ campaignId, "traces.nodeId": id }, { $pull: { traces: { nodeId: id } }, $inc: { revision: 1 } }, { session })
        return { viewer, children: children.length, marks, id, revision, changed: true, audience: [audienceOf(node)] }
    })
    return finish(viewer, result, "EXCLUIR", "remover-lugar", { children, marks })
}

/** Liga uma cena da campanha, ou cria uma privada a partir de um mapa calibrado. A mesa publicada não muda. */
export async function addScene(master: Master, id: string, revision: number, operation: string, input: PlaceSceneInput) {
    const check = async (viewer: JournalViewer, session: ClientSession) => {
        const node = await requireNode(viewer.campaignId, id, session)
        if (node.lastOperation === operation) return { node, done: true }
        if (node.revision !== revision) throw atlasConflict()
        if (node.sceneIds.length >= L.scenes) throw limited(`Cada lugar aceita até ${L.scenes} cenas.`)
        return { node, done: false }
    }
    let sceneId = "sceneId" in input ? input.sceneId : null
    if ("mapId" in input) {
        const first = await atlasTransaction(master.campaignId, master.userId, check)
        if (first.done) return { id, revision: first.node.revision }
        sceneId = (await runSceneCommand({ campaignId: master.campaignId, actor: master.userId, action: "create", revision: 0, expected: null, input: { name: input.name, mapId: input.mapId, mapVersionId: input.versionId }, operation })).id
    }
    const { viewer, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { node, done } = await check(viewer, session)
        if (done) return { viewer, ...same(node) }
        if (!(await Scenes.exists({ campaignId: viewer.campaignId, _id: sceneId }).session(session))) throw badReference("Esta cena não está mais na campanha.")
        await AtlasNodes.updateOne({ _id: id }, { $addToSet: { sceneIds: sceneId }, $set: { lastOperation: operation, updatedBy: viewer.userId }, $inc: { revision: 1 } }, { session })
        return { viewer, id, revision: node.revision + 1, changed: true, audience: [] as AtlasAudience[] }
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
        const next = <T extends { relations: { entryId: string; label: string }[] }>(input: T): T => ({
            ...input,
            relations: input.relations.some((relation) => relation.entryId === person) ? input.relations.map((relation) => (relation.entryId === person ? { ...relation, label } : relation)) : [...input.relations, { entryId: person, label }],
        })
        const input = next(inputOf(doc))
        if (doc.draft.relations.some((relation) => relation.entryId === person && (relation.label ?? "") === label)) return { viewer, change: null }
        if (input.relations.length > JOURNAL_LIMITS.relations) throw limited(`Cada registro aceita até ${JOURNAL_LIMITS.relations} relações.`)
        return { viewer, change: await updateEntryIn(viewer, session, entryId, doc.revision, input, { review: next(readersInput(doc)) }) }
    })
    if (change) await entryUpdated(viewer, entryId, change)
    return null
}
