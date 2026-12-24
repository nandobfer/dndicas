import { DomainError } from "@/lib/api/route"
import { ATLAS_LIMITS as L, MARK_MIN_POINTS } from "../../atlas/constants"
import type { MarkChanges, MarkInput } from "../../atlas/schema"
import { AtlasMarks, type AtlasMarkDoc } from "../../models/atlas"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { byAi, markedByMaster, unmarkedByMaster } from "./assembly/decisions"
import { auditAtlas } from "./realtime"
import { atlasConflict, atlasTransaction, checkVisibility, limited, requireEntries, requireInside, requireNode, same, type Announced, type Written } from "./store"

/** O que está sobre um mapa do atlas (DND-140): pontos, áreas, caminhos e rótulos. */

const missingMark = () => new DomainError(404, "Este item não está mais no mapa.", "MARK_NOT_FOUND")

async function finish(viewer: JournalViewer, result: Written & Announced, acao: "CRIAR" | "ATUALIZAR" | "EXCLUIR", action: string, nodeId: string) {
    if (result.changed) {
        await auditAtlas(viewer.userId, "MarcaAtlas", result.id, acao, { campaignId: viewer.campaignId, action, nodeId, revision: result.revision })
        await result.announce()
    }
    return { id: result.id, revision: result.revision }
}

export async function createMark(master: Master, nodeId: string, operation: string, input: MarkInput) {
    const { viewer, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        const done = await AtlasMarks.findOne({ campaignId, operation }).session(session).lean()
        if (done) return { viewer, ...same(done) }
        const node = await requireNode(campaignId, nodeId, session)
        if ((await AtlasMarks.countDocuments({ campaignId, nodeId }).session(session)) >= L.marks) throw limited(`Cada mapa aceita até ${L.marks} itens.`)
        await requireInside(node, input.points, session)
        if (input.entryId) await requireEntries(campaignId, [input.entryId], session)
        const visibility = await checkVisibility(campaignId, input.visibility, session)
        // Com uma entrada, o nome é sempre o dela.
        const [mark] = await AtlasMarks.create([{ ...input, label: input.entryId ? "" : input.label, visibility, campaignId, nodeId, createdBy: userId, updatedBy: userId, operation }], { session })
        if (input.shape === "point" && input.entryId) await markedByMaster(campaignId, input.entryId, nodeId, false, session)
        return { viewer, id: String(mark!._id), revision: 1, changed: true }
    })
    return finish(viewer, result, "CRIAR", "marcar", nodeId)
}

export async function updateMark(master: Master, id: string, revision: number, operation: string, changes: MarkChanges) {
    const { viewer, nodeId, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const { campaignId, userId } = viewer
        const mark = await AtlasMarks.findOne({ campaignId, _id: id }).session(session).lean<AtlasMarkDoc>()
        if (!mark) throw missingMark()
        if (mark.lastOperation === operation) return { viewer, nodeId: mark.nodeId, ...same(mark) }
        if (mark.revision !== revision) throw atlasConflict()
        const next = { ...mark, ...changes }
        if (changes.points) {
            const exact = mark.shape === "point" || mark.shape === "label"
            if (changes.points.length < MARK_MIN_POINTS[mark.shape] || (exact && changes.points.length !== 1)) throw new DomainError(400, "O desenho ainda não tem pontos suficientes.")
            await requireInside(await requireNode(campaignId, mark.nodeId, session), changes.points, session)
        }
        if (changes.entryId && changes.entryId !== mark.entryId) await requireEntries(campaignId, [changes.entryId], session)
        if ((mark.shape === "point" || mark.shape === "label") && !next.entryId && !next.label) throw new DomainError(400, "Dê um nome ou escolha um registro.")
        const visibility = changes.visibility ? await checkVisibility(campaignId, changes.visibility, session) : mark.visibility
        const { entryId, points, color } = next
        if (mark.shape === "point" && (changes.points || entryId !== mark.entryId)) {
            if (mark.entryId && mark.entryId !== entryId) await unmarkedByMaster(campaignId, mark.entryId, mark.nodeId, byAi(mark), session)
            if (entryId) await markedByMaster(campaignId, entryId, mark.nodeId, byAi(mark), session)
        }
        await AtlasMarks.updateOne({ _id: id }, { $set: { entryId, points, color, visibility, label: entryId ? "" : next.label, updatedBy: userId, lastOperation: operation }, $inc: { revision: 1 } }, { session })
        return { viewer, nodeId: mark.nodeId, id, revision: revision + 1, changed: true }
    })
    return finish(viewer, result, "ATUALIZAR", "mudar-marca", nodeId)
}

export async function removeMark(master: Master, id: string, revision: number) {
    const { viewer, nodeId, ...result } = await atlasTransaction(master.campaignId, master.userId, async (viewer, session) => {
        const mark = await AtlasMarks.findOne({ campaignId: viewer.campaignId, _id: id }).session(session).lean<AtlasMarkDoc>()
        if (!mark) return { viewer, nodeId: "", id, revision, changed: false }
        if (mark.revision !== revision) throw atlasConflict()
        await AtlasMarks.deleteOne({ _id: id }, { session })
        if (mark.shape === "point" && mark.entryId) await unmarkedByMaster(viewer.campaignId, mark.entryId, mark.nodeId, byAi(mark), session)
        return { viewer, nodeId: mark.nodeId, id, revision, changed: true }
    })
    return finish(viewer, result, "EXCLUIR", "apagar-marca", nodeId)
}
