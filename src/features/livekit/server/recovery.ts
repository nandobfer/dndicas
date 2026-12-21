import mongoose from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { config, type Config } from "./config"
import { campaignRoom } from "./tokens"
import { randomUUID } from "node:crypto"
import { withGate } from "./rotation"

// Registrado antes de entregar o JWT. Permanece até confirmar a revogação no SFU.
export interface Admission {
    _id: string
    instance: string
    campaign: string
    member?: string
    admittedAt?: number
    revokedAt?: number
    user: string
    identity: string
    version: number
    sessionVersion: number
    expires: number
    revision: string
    viewAs: string
    nonce: string
    closing: boolean
    claim?: string
    claimUntil?: number
}
export const admissions = () => mongoose.connection.collection<Admission>("livekit_admissions")
export async function rotate(save: () => Promise<void>) {
    await withGate(true, async (assertHeld) => {
        const { runs } = await import("@/features/livekit/server/egress")
        const instance = deployment("livekit").instance
        if (await runs().findOne({ _id: instance })) throw Error("Diagnóstico em andamento.")
        if (await (await import("@/features/campaigns/models/recordings")).sessions().findOne({ instance, open: true }))
            throw Error("Gravação em andamento.")
        await review(undefined, true)
        // Uma revisão concorrente pode já ter reivindicado uma das expulsões.
        if (await admissions().findOne({ instance })) throw Error("Revogação pendente.")
        await assertHeld()
        await save()
    })
}
export async function authorized(a: Admission, c: Config) {
    if (a.closing || a.expires <= Date.now() || a.revision !== c.version) return false
    const { resolveAccess, requirePermissions } = await import("@/features/perfix/server/access")
    const { isActiveCampaignMember } = await import("@/features/campaigns/server/access")
    const { User } = await import("@/features/users/models/user")
    try {
        const access = await resolveAccess(a.user, a.viewAs)
        requirePermissions(access, "campaigns.play")
        const user = await User.findById(a.user).select("sessionVersion").lean()
        return (
            !!user &&
            (user.sessionVersion ?? 0) === a.sessionVersion &&
            access.userId === a.user &&
            (await isActiveCampaignMember(a.campaign, a.user, a.version, true))
        )
    } catch {
        return false
    }
}
export async function revoke(a: Admission, c: Config) {
    if (a.instance !== c.instance) throw Error("Ambiente inválido.")
    const match = { _id: a._id, nonce: a.nonce }
    const claim = randomUUID()
    const now = Date.now()
    // O timeout do RoomService é de 5 s. Após uma queda, outra passagem pode assumir o trabalho.
    const result = await admissions().updateOne(
        { ...match, $or: [{ claimUntil: { $exists: false } }, { claimUntil: { $lte: now } }] },
        { $set: { closing: true, claim, claimUntil: now + 60_000 }, $min: { revokedAt: now } },
    )
    if (!result.matchedCount) return
    void import("./events").then((m) => m.scheduleRecordings(a.campaign)).catch(() => logger.warn("Revisão de gravação pendente."))
    const room = campaignRoom(c.prefix, a.campaign, a.version)
    try {
        await c.rooms.removeParticipant(room, a.identity, { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 1) })
        if (a.member && a.admittedAt) {
            const { sessions, events } = await import("@/features/campaigns/models/recordings")
            const expires = Math.min(a.revokedAt ?? now, a.expires)
            const recordings = await sessions()
                .find({
                    instance: a.instance,
                    campaignId: a.campaign,
                    startedAt: { $lt: expires },
                    $or: [{ open: true }, { endedAt: { $gte: a.admittedAt } }],
                })
                .toArray()
            for (const r of recordings)
                await events().updateOne(
                    { _id: `admission:${r._id}:${a.identity}` },
                    {
                        $setOnInsert: {
                            campaignId: a.campaign,
                            session: r._id,
                            kind: "admission",
                            at: a.admittedAt,
                            admission: { room, identity: a.identity, member: a.member, expires },
                        },
                    },
                    { upsert: true },
                )
        }
        await admissions().deleteOne({ ...match, claim })
    } catch (error) {
        await admissions().updateOne({ ...match, claim }, { $unset: { claim: 1, claimUntil: 1 } })
        throw error
    }
}
export async function review(campaign?: string, drain = false) {
    if (mongoose.connection.readyState !== 1) return
    const { instance } = deployment("livekit")
    const rows = await admissions()
        .find({ instance, ...(campaign ? { campaign } : {}) })
        .toArray()
    if (!rows.length) return
    const c = await config()
    let failed = 0
    for (const row of rows) {
        try {
            if (drain || !(await authorized(row, c))) await revoke(row, c)
        } catch {
            failed++
        }
    }
    if (failed) throw Error("Revogações LiveKit pendentes.")
}
export async function recover() {
    await admissions().createIndex({ instance: 1, campaign: 1 })
    const results = await Promise.allSettled([
        review(),
        import("@/features/livekit/server/egress").then((m) => m.recoverRuns()),
        import("@/features/campaigns/server/recordings/recovery").then((m) => m.recoverRecordings()),
    ])
    if (results.some((r) => r.status === "rejected")) {
        logger.warn("Operações LiveKit pendentes.")
        throw Error("Confira o LiveKit e o storage.")
    }
    return "Chamadas e diagnósticos verificados."
}
