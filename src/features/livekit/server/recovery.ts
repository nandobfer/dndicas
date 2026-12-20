import mongoose from "mongoose"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { config, type Config } from "./config"
import { campaignRoom } from "./tokens"

// Registrado antes de entregar o JWT. Permanece até confirmar a revogação no SFU.
export interface Admission {
    _id: string
    instance: string
    campaign: string
    user: string
    identity: string
    version: number
    sessionVersion: number
    expires: number
    revision: string
    viewAs: string
    nonce: string
    closing: boolean
}
export const admissions = () => mongoose.connection.collection<Admission>("livekit_admissions")
export async function prepareRotation() {
    const { runs } = await import("@/features/livekit/server/egress")
    if (await runs().findOne({ _id: deployment("livekit").instance })) throw Error("Diagnóstico em andamento.")
    // Usar a credencial vigente antes que uma remoção a torne indisponível.
    await review(undefined, true)
}
async function authorized(a: Admission, c: Config) {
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
    if (!(await admissions().updateOne(match, { $set: { closing: true } })).matchedCount) return
    const room = campaignRoom(c.prefix, a.campaign, a.version)
    await c.rooms.removeParticipant(room, a.identity, { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 1) })
    await admissions().deleteOne(match)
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
    const results = await Promise.allSettled([review(), import("@/features/livekit/server/egress").then((m) => m.recoverRuns())])
    if (results.some((r) => r.status === "rejected")) {
        logger.warn("Operações LiveKit pendentes.")
        throw Error("Confira o LiveKit e o storage.")
    }
    return "Chamadas e diagnósticos verificados."
}
