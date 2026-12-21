import { dbConnect } from "@/lib/db"
import { config } from "@/features/livekit/server/config"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { events, sessions } from "@/features/campaigns/models/recordings"
import { wake } from "@/features/campaigns/server/recordings/recovery"
export async function POST(req: Request) {
    const auth = req.headers.get("authorization")
    if (!auth) return new Response(null, { status: 401 })
    await dbConnect()
    const c = await config()
    const event = await new c.sdk.WebhookReceiver(c.key, c.secret).receive(await req.text(), auth).catch(() => null)
    if (!event?.id) return new Response(null, { status: 403 })
    const room = event.room?.name ?? event.egressInfo?.roomName
    if (room?.startsWith(c.prefix + "campaign:")) {
        const version = Number(room.split(":").at(-1))
        const r = (await sessions().find({ instance: c.instance, open: true }).toArray()).find(
            (s) => campaignRoom(c.prefix, s.campaignId, version) === room,
        )
        if (r) {
            const saved = await events().updateOne(
                { _id: c.instance + ":webhook:" + event.id },
                {
                    $setOnInsert: {
                        session: r._id,
                        campaignId: r.campaignId,
                        kind: event.event,
                        at: Date.now(),
                    },
                },
                { upsert: true },
            )
            if (saved.upsertedCount) {
                await sessions().updateOne({ _id: r._id, open: true }, { $set: { next: 0 } })
                wake()
            }
        }
    }
    return new Response(null, { status: 204 })
}
