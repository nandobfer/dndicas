import type { ClientSession } from "mongoose"
import { atlasPages, blankPlacement, placementId, placements, type PlacementDoc, type PlacementField } from "../../../models/atlas-assembly"

/**
 * O que o mestre decide à mão no atlas (DND-155), gravado na transação da própria edição: a montagem seguinte nunca desfaz, ressuscita nem
 * duplica. `corrected` conta o que ele mudou no que a IA fez.
 */
const AI_OPERATION = "atlas-ai:"
export const aiOperation = (...parts: string[]) => `${AI_OPERATION}${parts.join(":")}`
export const byAi = (row: { operation: string }) => row.operation.startsWith(AI_OPERATION)

async function change(campaignId: string, entryId: string, session: ClientSession, edit: (row: PlacementDoc) => Partial<PlacementDoc>) {
    const row = (await placements().findOne({ _id: placementId(campaignId, entryId) }, { session })) ?? blankPlacement(campaignId, entryId)
    const { _id, ...next } = { ...row, ...edit(row), updatedAt: Date.now() }
    await placements().replaceOne({ _id }, next, { upsert: true, session })
}
const plus = (list: readonly string[], ...items: string[]) => [...new Set([...list, ...items])]

/** Posto à mão: deixa de ser da IA, mesmo que ela já o tenha posto antes. */
export const placedByMaster = (campaignId: string, entryId: string, session: ClientSession) =>
    change(campaignId, entryId, session, (row) => ({ placed: false, removed: false, by: {}, doubts: row.doubts.filter((doubt) => doubt.kind === "point") }))

/** "Este mapa é daqui" vale até a próxima decisão à mão sobre a imagem: depois dela, a montagem não a põe de volta. */
const unconfirm = (campaignId: string, entryId: string, session: ClientSession) => atlasPages().updateMany({ campaignId, entryId, confirmed: true }, { $unset: { confirmed: 1 } }, { session })

export async function changedByMaster(campaignId: string, entryId: string, fields: readonly PlacementField[], moved: readonly PlacementField[], session: ClientSession) {
    if (!fields.length) return
    if (fields.includes("map")) await unconfirm(campaignId, entryId, session)
    await change(campaignId, entryId, session, (row) => ({
        by: { ...row.by, ...Object.fromEntries(fields.map((field) => [field, true])) },
        doubts: fields.includes("parent") ? row.doubts.filter((doubt) => doubt.kind !== "parent") : row.doubts,
        corrected: row.placed ? plus(row.corrected, ...moved) : row.corrected,
    }))
}

export const removedByMaster = (campaignId: string, entryId: string, nodeId: string, session: ClientSession) =>
    Promise.all([
        unconfirm(campaignId, entryId, session),
        change(campaignId, entryId, session, (row) => ({ removed: true, placed: false, doubts: [], corrected: row.placed ? plus(row.corrected, "removed") : row.corrected })),
        // O mapa dele saiu junto: ninguém mais espera um ponto ali.
        placements().updateMany({ campaignId, entryId: { $ne: entryId }, "doubts.nodeId": nodeId }, { $pull: { doubts: { nodeId } } as never }, { session }),
    ])

/** Um ponto marcado, movido ou trocado de registro à mão encerra a dúvida daquele mapa. */
export const markedByMaster = (campaignId: string, entryId: string, nodeId: string, corrected: boolean, session: ClientSession) =>
    change(campaignId, entryId, session, (row) => ({ unmarked: row.unmarked.filter((id) => id !== nodeId), doubts: row.doubts.filter((doubt) => doubt.kind !== "point" || doubt.nodeId !== nodeId), corrected: corrected ? plus(row.corrected, "point") : row.corrected }))
export const unmarkedByMaster = (campaignId: string, entryId: string, nodeId: string, corrected: boolean, session: ClientSession) =>
    change(campaignId, entryId, session, (row) => ({ unmarked: plus(row.unmarked, nodeId), corrected: corrected ? plus(row.corrected, "point") : row.corrected }))
