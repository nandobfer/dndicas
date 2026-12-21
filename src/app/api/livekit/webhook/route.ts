import { dbConnect } from "@/lib/db"
import { config } from "@/features/livekit/server/config"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { events, sessions, people, type Recording } from "@/features/campaigns/models/recordings"
import mongoose from "mongoose"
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
        const at = Number(event.createdAt) * 1000 || Date.now()
        const joinedAt = Number(event.participant?.joinedAtMs ?? 0)
        const timed = !!event.createdAt && !!event.track?.sid && ["track_published", "track_unpublished"].includes(event.event)
        const candidates = await sessions()
            .find({
                instance: c.instance,
                ...(timed ? { startedAt: { $lt: at + 1000 }, $or: [{ open: true }, { endedAt: { $gte: at } }] } : { open: true }),
            })
            .toArray()
        const matches = candidates.filter(
            (s) =>
                campaignRoom(c.prefix, s.campaignId, version) === room &&
                (!timed || s.intervals.some((i) => i.start < at + 1000 && (i.cutoff ?? i.end ?? Infinity) >= at)),
        )
        const possible: { session: string; interval: number; member: string }[] = []
        let selected: Recording | undefined
        let track: { room: string; identity: string; sid: string; member: string; interval: number } | undefined
        for (const r of matches) {
            const identity = event.participant?.identity,
                t = event.track
            if (
                identity &&
                t?.sid &&
                t.type === c.sdk.TrackType.AUDIO &&
                t.source === c.sdk.TrackSource.MICROPHONE &&
                ["track_published", "track_unpublished"].includes(event.event)
            ) {
                for (const [interval, window] of r.intervals.entries()) {
                    const from = Math.max(window.start, at, joinedAt),
                        until = Math.min(window.cutoff ?? window.end ?? Infinity, at + 1000)
                    if (from >= until) continue
                    const a = await admissions().findOne({ instance: r.instance, campaign: r.campaignId, version, identity })
                    let member: string | undefined
                    if (a && (a.admittedAt ?? 0) < until && from < Math.min(a.expires, a.revokedAt ?? Infinity)) {
                        if (a.admittedAt && a.member && admissionKey(room, c.prefix, r.campaignId, a.member) === a._id) member = a.member
                        else if (await authorized(a, c)) {
                            const m = await MemberModel.findOne({ campaignId: r.campaignId, userId: a.user, status: "joined" }).lean()
                            if (m && admissionKey(room, c.prefix, r.campaignId, String(m._id)) === a._id) member = String(m._id)
                        }
                    }
                    if (!member) {
                        const past = await events().findOne({
                            session: r._id,
                            kind: "admission",
                            at: { $lt: until },
                            "admission.room": room,
                            "admission.identity": identity,
                            "admission.expires": { $gt: from },
                        })
                        member =
                            past?.admission?.member ??
                            (
                                await people().findOne({
                                    session: r._id,
                                    periods: { $elemMatch: { identity, room, start: { $lt: until }, end: { $gt: from } } },
                                })
                            )?.member
                    }
                    if (!member) continue
                    possible.push({ session: r._id, interval, member })
                    track = { room, identity, sid: t.sid, member, interval }
                    selected = r
                }
            } else if (!timed && r.open) selected = r
        }
        if (selected) {
            const r = selected
            const ambiguous = possible.length > 1
            const affected = ambiguous ? possible.map((p) => p.session) : [r._id]
            const savedNew = await mongoose.connection.transaction(async (session) => {
                const saved = await events().updateOne(
                    { _id: c.instance + ":webhook:" + event.id },
                    {
                        $setOnInsert: {
                            session: ambiguous ? "" : r._id,
                            ...(ambiguous ? { candidates: possible } : {}),
                            campaignId: r.campaignId,
                            kind: event.event,
                            at,
                            ...(track ? { track, joinedAt } : {}),
                        },
                    },
                    { upsert: true, session },
                )
                if (
                    saved.upsertedCount ||
                    (ambiguous &&
                        (await events().findOne({ _id: c.instance + ":webhook:" + event.id, candidates: { $exists: true } }, { session })))
                ) {
                    await sessions().updateMany(
                        { _id: { $in: affected } },
                        { $set: { next: 0, ...(track ? { lateTracks: true } : {}) }, ...(track ? { $inc: { revision: 1 } } : {}) },
                        { session },
                    )
                    return true
                }
                return false
            })
            if (savedNew) wake()
        }
    }
    return new Response(null, { status: 204 })
}
