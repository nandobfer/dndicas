import { randomUUID } from "node:crypto"
import { admissions, authorized } from "@/features/livekit/server/recovery"
import { client, outputFor } from "@/features/livekit/server/egress"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { config, type Config } from "@/features/livekit/server/config"
import { getIntegration } from "@/lib/integrations/config"
import { storageTarget } from "@/lib/storage/s3"
import { sessions, events, segments, people, type Recording, type Segment } from "../../models/recordings"
import { CampaignModel, MemberModel } from "../../models"
import { admissionKey } from "../call/access"
import { userLabels } from "../dto"
async function observed(r: Recording, id: string, kind: string, at: number) {
    await events().updateOne(
        { _id: r._id + ":" + id + ":" + kind },
        { $setOnInsert: { campaignId: r.campaignId, session: r._id, kind, at } },
        { upsert: true },
    )
}

export const pathFor = (r: Recording, s: Segment, raw = false) =>
    `campaigns/recordings/${r.instance}/${r.campaignId}/${r._id}/${raw ? "staging/" + s._id + ".ogg" : "audio/" + s._id + ".m4a"}`
type Mic = { member: string; room: string; identity: string; sid: string }
/** Nanossegundos do Egress em ms com aritmética inteira: em Number, a ordem de 1e18 perde precisão e desloca o arredondamento em 1 ms. */
const NS_PER_MS = BigInt(1_000_000)
export function nanosToMs(ns: bigint | number | undefined, ceil: boolean) {
    const value = BigInt(ns ?? 0),
        ms = value / NS_PER_MS
    return Number(ceil && value % NS_PER_MS > BigInt(0) ? ms + BigInt(1) : ms)
}
export async function interrupt(r: Recording) {
    const c = await config(),
        api = client(c)
    const live = await segments().find({ session: r._id, state: "live" }).toArray()
    await Promise.allSettled(
        live
            .filter((s) => s.egress && s.room.startsWith(c.prefix + "campaign:") && r.intervals[s.interval]?.cutoff)
            .map(async (s) => api.stopEgress(s.egress!)),
    )
}
async function microphones(c: Config, r: Recording) {
    const result = new Map<string, Mic>(),
        present = new Set<string>(),
        now = Date.now()
    const campaign = await CampaignModel.findById(r.campaignId).lean()
    if (!campaign || campaign.status !== "active") return result
    const room = campaignRoom(c.prefix, r.campaignId, campaign.accessVersion)
    const peers = (await c.rooms.listRooms([room])).some((x) => x.name === room) ? await c.rooms.listParticipants(room) : []
    const members = await MemberModel.find({
        campaignId: r.campaignId,
        status: "joined",
    }).lean()
    const rows = await admissions()
        .find({
            instance: r.instance,
            campaign: r.campaignId,
            version: campaign.accessVersion,
            closing: false,
        })
        .toArray()
    const registered = await people().find({ session: r._id }).toArray()
    for (const peer of peers) {
        const a = rows.find((x) => x.identity === peer.identity),
            m = members.find((x) => x.userId === a?.user),
            member = String(m?._id)
        if (!a || !m || a._id !== admissionKey(room, c.prefix, r.campaignId, member) || !(await authorized(a, c))) continue
        present.add(member)
        const old = registered.find((x) => x.member === member),
            period = old?.periods.at(-1)
        if (!period || period.end || period.identity !== a.identity || period.room !== room) {
            if (period && !period.end) period.end = now
            const row = old ?? {
                _id: randomUUID(),
                session: r._id,
                member,
                user: m.userId,
                name: (await userLabels([m.userId])).get(m.userId)?.name ?? "Participante",
                role: m.role,
                color: m.primaryColor,
                periods: [],
            }
            row.periods.push({ start: now, identity: a.identity, room })
            await people().replaceOne({ _id: row._id }, row, { upsert: true })
            await observed(r, row._id + ":" + row.periods.length, "joined", now)
        }
        for (const t of peer.tracks)
            if (t.type === c.sdk.TrackType.AUDIO && t.source === c.sdk.TrackSource.MICROPHONE)
                result.set(t.sid, { member, room, identity: a.identity, sid: t.sid })
    }
    for (const row of registered) {
        const p = row.periods.at(-1)
        if (p && !p.end && !present.has(row.member)) {
            p.end = now
            await people().replaceOne({ _id: row._id }, row)
            await observed(r, row._id + ":" + row.periods.length, "left", now)
        }
    }
    return result
}
// O SFU pode perder uma publicação inteira entre duas consultas. Nunca iniciar
// Egress por webhook: só a presença atual autoriza a captura.
export async function missedTracks(r: Recording, wanted: Map<string, Mic>) {
    const session = r._id
    // createdAt tem resolução de um segundo. Só vincule um evento ambíguo
    // quando a publicação observada puder ser atribuída a um único intervalo.
    for (const event of await events().find({ "candidates.session": session }).toArray()) {
        if (!event.track || !event.candidates) continue
        const { room, identity, sid } = event.track
        const evidence = await segments()
            .find({ room, identity, sid, $or: event.candidates, state: { $ne: "gap" } })
            .toArray()
        const supported = event.candidates.filter((c) => evidence.some((s) => s.session === c.session && s.interval === c.interval))
        if (supported.length !== 1 || supported[0].session !== session) continue
        const { member, interval } = supported[0]
        await events().updateOne(
            { _id: event._id, session: "" },
            { $set: { session, track: { room, identity, sid, member, interval } }, $unset: { candidates: 1 } },
        )
    }
    const rows = await events()
        .find({ session, track: { $exists: true } })
        .sort({ at: 1 })
        .toArray()
    let gap = false
    for (const row of rows) {
        if (row.kind !== "track_published" || !row.track) continue
        const { sid, room, identity, interval, member } = row.track
        const window = r.intervals[interval]
        if (!window || wanted.get(sid)?.room === room) continue
        const stop = rows.find(
            (e) =>
                e.kind === "track_unpublished" &&
                e.track?.sid === sid &&
                e.track.room === room &&
                e.track.identity === identity &&
                e.at >= row.at,
        )
        const boundary = window.cutoff ?? window.end
        if (!stop && !boundary) continue
        const key = { session, sid, identity, interval, room }
        const existing = await segments().findOne(key)
        if (existing && existing.state !== "gap") continue
        gap = true
        const requested = Math.max(window.start, row.at, row.joinedAt ?? 0)
        const end = Math.min(boundary ?? Date.now(), (stop?.at ?? boundary!) + 1000)
        if (!existing) await segments().insertOne({ ...key, member, requested, end, state: "gap", _id: randomUUID(), clean: true })
        else if (stop && existing.requested === requested && existing.end! > end)
            await segments().updateOne({ _id: existing._id }, { $set: { end } })
        if (!(await people().findOne({ session, member }))) {
            const m = await MemberModel.findById(member).lean()
            if (m)
                await people().insertOne({
                    _id: randomUUID(),
                    session,
                    member,
                    user: m.userId,
                    role: m.role,
                    color: m.primaryColor,
                    name: (await userLabels([m.userId])).get(m.userId)?.name ?? "Participante",
                    periods: [{ start: requested, end, identity, room }],
                })
        }
    }
    return gap
}
export async function reconcile(r: Recording) {
    const c = await config(),
        api = client(c),
        last = r.intervals.at(-1)!,
        running = !last.end && !last.cutoff
    const wanted = running || r.status === "paused" ? await microphones(c, r) : new Map<string, Mic>()
    if (!running) wanted.clear()
    const live = await segments().find({ session: r._id, state: "live" }).toArray()
    const rooms = new Map<string, Awaited<ReturnType<typeof api.listEgress>>>()
    let active = 0,
        warning = await missedTracks(r, wanted),
        pending = false
    for (const s of live) {
        if (!s.room.startsWith(c.prefix + "campaign:")) throw Error("Sala inválida")
        const list = rooms.get(s.room) ?? (await api.listEgress({ roomName: s.room }))
        rooms.set(s.room, list)
        const mic = wanted.get(s.sid),
            keep = mic?.identity === s.identity && mic.room === s.room && s.interval === r.intervals.length - 1 && !s.cut
        if (mic?.room === s.room) wanted.delete(s.sid)
        if (!keep && !s.cut) {
            s.cut = r.intervals[s.interval].cutoff ?? r.intervals[s.interval].end ?? Date.now()
            await segments().updateOne({ _id: s._id }, { $set: { cut: s.cut } })
        }
        const matches = list.filter(
            (e) =>
                e.roomName === s.room &&
                (e.egressId === s.egress ||
                    (e.request?.case === "track" &&
                        e.request.value.trackId === s.sid &&
                        e.request.value.output.case === "file" &&
                        e.request.value.output.value.filepath === pathFor(r, s, true))),
        )
        const e = matches.find((e) => e.egressId === s.egress) ?? matches[0],
            st = c.sdk.EgressStatus
        if (matches.length > 1) {
            // Dois escritores no mesmo destino invalidam a origem temporal do arquivo.
            const writers = matches.filter((x) => x.status <= st.EGRESS_ENDING)
            for (const writer of writers) if (writer.status !== st.EGRESS_ENDING) await api.stopEgress(writer.egressId)
            if (writers.length) pending = true
            else await segments().updateOne({ _id: s._id }, { $set: { state: "gap", end: s.cut ?? Date.now() } })
            warning = true
            continue
        }
        if (!e) {
            if (Date.now() - s.requested < 30000) {
                pending = true
                warning = true
                continue
            }
            // Após expirar o histórico do provedor, confirme a ausência na lista ativa antes de descartar.
            if (
                (await api.listEgress({ roomName: s.room, active: true })).some(
                    (x) => x.egressId === s.egress || (x.request?.case === "track" && x.request.value.trackId === s.sid),
                )
            ) {
                pending = true
                warning = true
                continue
            }
            await segments().updateOne({ _id: s._id }, { $set: { state: "gap", end: s.cut ?? Date.now() } })
            warning = true
            continue
        }
        if (!s.egress) {
            await segments().updateOne({ _id: s._id }, { $set: { egress: e.egressId } })
            await observed(r, s._id, "recovered", Date.now())
        }
        if ([st.EGRESS_STARTING, st.EGRESS_ACTIVE, st.EGRESS_ENDING].includes(e.status)) {
            pending = true
            if (!keep && e.status !== st.EGRESS_ENDING) {
                try {
                    await api.stopEgress(e.egressId)
                } catch {
                    warning = true
                }
            }
            if (e.status === st.EGRESS_ACTIVE) active++
            continue
        }
        const file = e.fileResults[0],
            start = nanosToMs(file?.startedAt || e.startedAt, true),
            stoppedAt = nanosToMs(file?.endedAt || e.endedAt, true) || Date.now(),
            end = Math.min(s.cut ?? Infinity, nanosToMs(file?.endedAt || e.endedAt, false))
        const usable =
            file?.filename === pathFor(r, s, true) && start >= Math.max(s.requested, r.intervals[s.interval].start) && end > start
        await segments().updateOne(
            { _id: s._id },
            {
                $set: usable ? { state: "process", start, end, stoppedAt } : { state: "gap", end: s.cut ?? Date.now(), stoppedAt },
            },
        )
        warning ||= !usable || keep
    }
    if (wanted.size) {
        const { values } = await getIntegration("storage_s3")
        if (storageTarget(values) !== r.storage) throw Error("Destino alterado")
        const attempts = await Promise.allSettled(
            [...wanted.values()].slice(0, 8).map(async (mic) => {
                const s: Segment = {
                    ...mic,
                    _id: randomUUID(),
                    session: r._id,
                    interval: r.intervals.length - 1,
                    requested: Date.now(),
                    state: "live",
                }
                await segments().insertOne(s)
                await observed(r, s._id, "published", s.requested)
                const valid = await sessions().findOne({
                    _id: r._id,
                    revision: r.revision,
                    claim: r.claim,
                    until: { $gt: Date.now() },
                })
                if (!valid) {
                    await segments().deleteOne({ _id: s._id })
                    return
                }
                try {
                    const e = await api.startTrackEgress(s.room, outputFor(c, values, pathFor(r, s, true)), s.sid)
                    await segments().updateOne({ _id: s._id }, { $set: { egress: e.egressId } })
                    if (
                        !(await sessions().findOne({
                            _id: r._id,
                            intervals: {
                                $elemMatch: { start: last.start, end: { $exists: false }, cutoff: { $exists: false } },
                            },
                        }))
                    )
                        await api.stopEgress(e.egressId)
                } catch {
                    warning = true
                }
            }),
        )
        warning ||= attempts.some((a) => a.status === "rejected")
    }
    return { pending, waiting: !active, warning }
}
