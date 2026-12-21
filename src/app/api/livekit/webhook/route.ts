import { dbConnect } from "@/lib/db"
import { config } from "@/features/livekit/server/config"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { events, sessions } from "@/features/campaigns/models/recordings"
import { wake } from "@/features/campaigns/server/recordings/recovery"
import { admissions, authorized } from "@/features/livekit/server/recovery"
import { MemberModel } from "@/features/campaigns/models"
import { admissionKey } from "@/features/campaigns/server/call/access"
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
            const identity = event.participant?.identity,
                t = event.track
            const at = Number(event.createdAt) * 1000 || Date.now()
            let track
            if (
                identity &&
                t?.sid &&
                t.type === c.sdk.TrackType.AUDIO &&
                t.source === c.sdk.TrackSource.MICROPHONE &&
                ["track_published", "track_unpublished"].includes(event.event)
            ) {
                const interval = r.intervals.findIndex((i) => i.start < at + 1000 && (!i.end || at <= i.end))
                const a = await admissions().findOne({ instance: r.instance, campaign: r.campaignId, version, identity, closing: false })
                if (!a || interval < 0 || !(await authorized(a, c))) return new Response(null, { status: 204 })
                const m = await MemberModel.findOne({ campaignId: r.campaignId, userId: a.user, status: "joined" }).lean()
                if (!m || admissionKey(room, c.prefix, r.campaignId, String(m._id)) !== a._id) return new Response(null, { status: 204 })
                track = { room, identity, sid: t.sid, member: String(m._id), interval }
            }
            const saved = await events().updateOne(
                { _id: c.instance + ":webhook:" + event.id },
                {
                    $setOnInsert: {
                        session: r._id,
                        campaignId: r.campaignId,
                        kind: event.event,
                        at,
                        ...(track ? { track } : {}),
                    },
                },
                { upsert: true },
            )
            if (saved.upsertedCount) {
                await sessions().updateOne({ _id: r._id, open: true }, { $set: { next: 0 }, ...(track ? { $inc: { revision: 1 } } : {}) })
                wake()
            }
        }
    }
    return new Response(null, { status: 204 })
}
