import { deployment } from "@/lib/integrations/deployment"
import { getFileObject, headFile } from "@/lib/storage/s3"
import { sessions, segments, people, events, type Recording } from "../../models/recordings"
import { duration, type Summary, type Detail, type Current } from "../../recordings/types"
import { requireCampaignMember, missing } from "../access"
import { wake } from "./recovery"
import { retention } from "./commands"
import { pathFor } from "./reconciliation"
import { ok } from "@/lib/api/responses"
import { requireAccess } from "@/features/perfix/server/access"
const headers = { "Cache-Control": "private, no-store" }
// Só sinalize incerteza nas sessões já autorizadas. Não exponha as demais
// candidatas, a identidade da publicação ou a quantidade de eventos recebidos.
async function uncertainGaps(ids: string[]) {
    if (!ids.length) return new Set<string>()
    return new Set(
        await events().distinct("candidates.session", {
            session: "",
            kind: "track_published",
            "candidates.session": { $in: ids },
        }),
    )
}
function summary(r: Recording): Summary {
    const { _id: id, startedAt, endedAt, status, revision, visibility, expiresAt, count, duration } = r
    return {
        id,
        startedAt,
        endedAt,
        status,
        revision,
        visibility,
        expiresAt,
        count,
        duration,
        audioStatus: ["available", "pending"].includes(r.audioStatus) && expiresAt <= Date.now() ? "expired" : r.audioStatus,
    }
}
export async function read(req: Request, id: string, user: string, parts: string[]) {
    const { campaign, member } = await requireCampaignMember(id, user),
        owner = campaign.ownerId === user && member.role === "owner"
    const scope = {
        instance: deployment("livekit").instance,
        campaignId: String(campaign._id),
    }
    const [rid, folder, sid, file] = parts
    if (rid === "current" && parts.length === 1) {
        const r = await sessions().findOne({ ...scope, open: true }),
            now = Date.now(),
            last = r?.intervals.at(-1)
        if (r && r.next <= now) wake()
        const current: Current = {
            now,
            days: owner ? await retention() : 30,
            owner,
            revision: r?.revision ?? 0,
            id: owner ? r?._id : undefined,
            status: r?.status,
            elapsed: r ? duration(r.intervals, now) : 0,
            since: last && !last.end && !last.cutoff ? last.start : undefined,
            waiting: r?.waiting,
            warning: r?.warning,
        }
        return ok(current, { headers })
    }
    const allowed = {
        ...scope,
        open: false,
        ...(owner ? {} : { visibility: "campaign" as const }),
    }
    if (!rid) {
        const cursor = Number(new URL(req.url).searchParams.get("before")) || Number.MAX_SAFE_INTEGER
        const rows = await sessions()
            .find({ ...allowed, startedAt: { $lt: cursor } })
            .sort({ startedAt: -1 })
            .limit(21)
            .toArray()
        const items = rows.slice(0, 20).map(summary)
        const uncertain = await uncertainGaps(items.map((item) => item.id))
        for (const item of items) if (uncertain.has(item.id)) item.uncertainGap = true
        return ok(
            {
                items,
                next: rows.length > 20 ? rows[19].startedAt : null,
            },
            { headers },
        )
    }
    const r = await sessions().findOne({ ...allowed, _id: rid })
    if (!r) throw missing()
    const dto = summary(r)
    if (parts.length === 4 && folder === "segments" && file === "audio" && dto.audioStatus === "available") {
        const s = await segments().findOne({
            session: rid,
            _id: sid,
            state: "ready",
        })
        if (!s) throw missing()
        const key = pathFor(r, s),
            size = (await headFile(key, r.storage)).contentLength
        if (!size || size !== s.bytes) throw missing()
        async function revalidate() {
            const actor = await requireAccess("campaigns.play")
            if (actor.userId !== user || actor.realUserId !== user) throw missing()
            const current = await requireCampaignMember(id, user)
            if (owner && (current.campaign.ownerId !== user || current.member.role !== "owner")) throw missing()
            const fresh = await sessions().findOne({
                ...allowed,
                _id: rid,
                revision: dto.revision,
                audioStatus: "available",
                expiresAt: { $gt: Date.now() },
            })
            if (!fresh || fresh.expiresAt <= Date.now()) throw missing()
        }
        await revalidate()
        const range = req.headers.get("range"),
            h = new Headers({
                ...headers,
                "Accept-Ranges": "bytes",
                "Content-Length": String(size),
                "Content-Type": "audio/mp4",
                "X-Content-Type-Options": "nosniff",
            })
        let start = 0,
            end = size - 1
        if (range !== null) {
            const m = /^bytes=(\d*)-(\d*)$/.exec(range)
            if (m) {
                start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]))
                if (m[1] && m[2]) end = Math.min(end, Number(m[2]))
            }
            if (!m || start > end)
                return new Response(null, {
                    status: 416,
                    headers: { ...headers, "Content-Range": `bytes */${size}` },
                })
            h.set("Content-Range", `bytes ${start}-${end}/${size}`)
            h.set("Content-Length", String(end - start + 1))
        }
        const body =
            req.method === "HEAD"
                ? null
                : (
                      await getFileObject(key, {
                          target: r.storage,
                          range: range ? `bytes=${start}-${end}` : undefined,
                          signal: req.signal,
                      })
                  ).body
        if (req.method !== "HEAD") {
            try {
                await revalidate()
            } catch (error) {
                await body?.cancel().catch(() => {})
                throw error
            }
        }
        return new Response(body, { status: range ? 206 : 200, headers: h })
    }
    if (parts.length !== 1) throw missing()
    const [members, tracks, marks, uncertain] = await Promise.all([
        people().find({ session: rid }).toArray(),
        segments().find({ session: rid }).sort({ requested: 1 }).toArray(),
        events().find({ session: rid, kind: "markers" }).sort({ at: 1 }).toArray(),
        uncertainGaps([rid]),
    ])
    const detail: Detail = {
        ...dto,
        ...(uncertain.has(rid) ? { uncertainGap: true } : {}),
        owner,
        intervals: r.intervals.map(({ start, cutoff, end }) => ({ start, end: cutoff ?? end })),
        people: members.map(({ member: id, name, color, role, periods }) => ({
            id,
            name,
            color,
            role,
            periods: periods.map(({ start, end }) => ({ start, end })),
        })),
        segments: tracks.map((s) => ({
            id: s._id,
            member: s.member,
            start: s.start ?? s.requested,
            end: s.end ?? s.requested,
            gap: s.state !== "ready",
        })),
        markers: marks.map((m) => ({
            id: m._id.split(":").at(-1)!,
            at: m.at,
            title: m.title!,
        })),
    }
    if (!(await sessions().findOne({ ...allowed, _id: rid, revision: r.revision }))) throw missing()
    return ok(detail, { headers })
}
