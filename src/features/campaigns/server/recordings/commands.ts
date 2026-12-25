import mongoose from "mongoose"
import { randomUUID } from "node:crypto"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { deployment } from "@/lib/integrations/deployment"
import { getIntegration } from "@/lib/integrations/config"
import { recordingStorage, storageTarget } from "@/lib/storage/s3"
import { config } from "@/features/livekit/server/config"
import { withGate } from "@/features/livekit/server/rotation"
import { sessions, events, indexes, type Recording } from "../../models/recordings"
import { duration } from "../../recordings/types"
import { requireCampaignOwner, requireReadingOwner, missing } from "../access"
import { notify } from "./realtime"
import { wake } from "./recovery"
import { interrupt } from "./reconciliation"
import { linkToOpenPlay } from "../plays/recordings"
import { notifyPlay } from "../plays/realtime"
import { requirePlayable } from "../adventures/playable"
import { measureCampaign } from "../telemetry"
export const base = z.strictObject({
    operation: z.uuid(),
    revision: z.int().nonnegative(),
})
export const command = base.extend({
    title: z.string().trim().max(100).optional(),
    at: z.int().optional(),
    visibility: z.enum(["owner", "campaign"]).optional(),
})
export type Action = "start" | "pause" | "resume" | "markers" | "end" | "visibility" | "delete"
const conflict = () => new DomainError(409, "A sessão mudou. Atualize e tente novamente.")
export async function retention() {
    return (await getIntegration("livekit")).values.recordingRetentionDays ?? 30
}
export async function execute(id: string, user: string, action: Action, input: z.infer<typeof command>, rid?: string) {
    const privacy = action === "delete" || (action === "visibility" && input.visibility === "owner"),
        guard = privacy ? requireReadingOwner : requireCampaignOwner
    const campaign = await guard(id, user)
    if (action === "start") requirePlayable(campaign)
    const campaignId = String(campaign._id),
        instance = deployment("livekit").instance,
        scope = { instance, campaignId }
    const key = instance + ":" + campaignId + ":" + input.operation
    const days = action === "end" ? await retention() : 30
    async function save(storage = "") {
        return mongoose.connection.transaction(async (session) => {
            const c = await guard(campaignId, user, session)
            const previous = await events().findOne({ _id: key }, { session })
            if (previous) {
                if (previous.kind !== action || previous.actor !== user || (rid && previous.session !== rid)) throw conflict()
                return {
                    result: { id: previous.session, revision: previous.revision },
                }
            }
            const now = Date.now()
            let r: Recording,
                linked = false
            if (action === "start") {
                if (input.revision || (await sessions().findOne({ ...scope, open: true }, { session }))) throw conflict()
                r = {
                    ...scope,
                    _id: randomUUID(),
                    createdBy: user,
                    visibility: "owner",
                    startedAt: now,
                    endedAt: 0,
                    expiresAt: 0,
                    days,
                    open: true,
                    storage,
                    revision: 1,
                    status: "starting",
                    audioStatus: "pending",
                    intervals: [{ start: now }],
                    duration: 0,
                    next: 0,
                    waiting: true,
                    warning: false,
                    count: 0,
                }
                await sessions().insertOne(r, { session })
                linked = await linkToOpenPlay(campaignId, r._id, session)
            } else {
                const row = await sessions().findOne({ ...scope, _id: rid }, { session })
                if (!row) throw missing()
                r = row
                if (r.revision !== input.revision) throw conflict()
                const last = r.intervals.at(-1)!,
                    running = ["recording", "starting", "resuming"].includes(r.status)
                if (action === "pause" && running) {
                    last.cutoff = now
                    r.status = "pausing"
                } else if (action === "resume" && r.status === "paused") {
                    r.intervals.push({ start: now })
                    r.status = "resuming"
                } else if (action === "end" && (running || r.status === "paused" || r.status === "pausing")) {
                    last.cutoff ??= last.end ?? now
                    r.status = "finalizing"
                    r.endRequestedAt = now
                    r.days = days
                } else if (action === "markers" && r.status === "recording") {
                    if (!input.at || input.at < last.start || input.at > now + 1000) throw conflict()
                    input.at = Math.min(input.at, now)
                    input.title ||= "Momento " + (1 + (await events().countDocuments({ session: r._id, kind: action }, { session })))
                } else if (action === "visibility" && !r.open && input.visibility) r.visibility = input.visibility
                else if (action === "delete" && (!r.open || r.status === "finalizing") && ["available", "pending"].includes(r.audioStatus))
                    r.audioStatus = "deleting"
                else throw conflict()
                r.duration = duration(r.intervals, now)
                r.next = 0
                r.revision++
                await sessions().replaceOne({ _id: r._id }, r, { session })
            }
            c.revision++
            await c.save({ session })
            await events().insertOne(
                {
                    _id: key,
                    actor: user,
                    session: r._id,
                    campaignId,
                    kind: action,
                    revision: r.revision,
                    at: action === "markers" ? input.at! : now,
                    title: action === "markers" ? input.title : undefined,
                },
                { session },
            )
            return { result: { id: r._id, revision: r.revision }, r, linked }
        })
    }
    const commit = async () =>
        action === "start"
            ? withGate(false, async (held) =>
                  withGate(
                      false,
                      async (storageHeld) => {
                          await indexes()
                          const cfg = await config(),
                              s = await getIntegration("storage_s3"),
                              target = storageTarget(s.values)
                          if (!s.values.endpoint || !s.values.bucket || !s.values.accessKey || !s.values.secretKey)
                              throw new DomainError(503, "O armazenamento das gravações está indisponível.")
                          await Promise.all([cfg.rooms.listRooms([cfg.prefix + "health"]), recordingStorage(target)])
                          await held()
                          await storageHeld()
                          return save(target)
                      },
                      true,
                  ),
              )
            : save()
    const data = await measureCampaign("recording.command", commit, { skip: (value) => !value.r })
    if (data.r) {
        wake()
        if (action === "pause" || action === "end") await interrupt(data.r).catch(() => wake())
        await notify(
            data.r,
            action,
            (action === "visibility" && input.visibility === "owner") || (action === "delete" && data.r.visibility === "campaign"),
        )
        if (data.linked) await notifyPlay(campaignId, user)
    }
    return data.result
}
