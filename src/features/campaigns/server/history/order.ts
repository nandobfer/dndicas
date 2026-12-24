import type { ClientSession } from "mongoose"
import { historyItems } from "../../models/history"
import { plays } from "../../models/plays"

/** Entradas que o histórico pôs na cronologia, com o instante da sessão de cada uma (DND-145). Fica à parte: a análise também a consulta. */
export async function historyTimeline(campaignId: string, session?: ClientSession): Promise<{ entryId: string; at: number; order: number }[]> {
    const rows = await historyItems().find({ campaignId, kind: "event", "applied.entry.made.timeline": { $exists: true } }, { session }).toArray()
    if (!rows.length) return []
    const items = new Map((await historyItems().find({ campaignId, kind: "session" }, { session }).toArray()).map((row) => [row._id, row.applied?.play?.id ?? row.machine.play]))
    const played = new Map((await plays().find({ campaignId }, { session, projection: { startedAt: 1 } }).toArray()).map((play) => [play._id, play.startedAt]))
    return rows.flatMap(({ machine, edit, applied }) => {
        const { session: item, order } = { ...machine, ...edit }
        const at = played.get(items.get(item ?? "") ?? "")
        return at === undefined ? [] : [{ entryId: applied!.entry!.id, at, order }]
    })
}
