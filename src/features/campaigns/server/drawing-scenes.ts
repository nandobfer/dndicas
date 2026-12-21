import type { ClientSession } from "mongoose"
import { Drawings, DrawingOps } from "../models/drawings"
export async function sceneDrawings(campaignId: string, sceneId: string, action: string, id: string, session: ClientSession) {
    const filter = { campaignId, sceneId }
    if (action === "delete") {
        await Drawings.deleteMany(filter, { session })
        await DrawingOps.deleteMany(filter, { session })
    } else if (action === "duplicate") {
        const items = await Drawings.find(filter).sort({ _id: 1 }).session(session).lean()
        if (items.length)
            await Drawings.insertMany(
                items.map(({ author, authorName, shape }) => ({
                    campaignId,
                    sceneId: id,
                    author,
                    ...(authorName ? { authorName } : {}),
                    shape,
                    revision: 1,
                })),
                { session, ordered: true },
            )
    }
}
