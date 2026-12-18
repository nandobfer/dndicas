import mongoose from "mongoose"
import { AccessAudit, AccessRole } from "@/features/perfix/server/models"
import { CAMPAIGNS_PLAY_PERMISSION as permission } from "@/features/campaigns/constants"

const mark = { _id: "grant-campaigns-play" }

/** Copia a concessão uma vez, sem criar dependência entre as permissões. */
export async function grantCampaignsPlay() {
    const marks = mongoose.connection.collection<{ _id: string; at: Date }>("migration_marks")
    await mongoose.connection.transaction(async session => {
        if (await marks.findOne(mark, { session })) return
        const filter = { permissoes: { $all: ["maddox.play"], $nin: ["*", permission] } }
        const roles = await AccessRole.find(filter).select("_id").session(session).lean()
        if (roles.length) {
            await AccessRole.updateMany(filter, { $addToSet: { permissoes: permission }, $inc: { version: 1 } }, { session })
            await AccessAudit.create([{ actorId: "system:migration", userId: "system", action: "migration.grant-campaigns-play", targetId: "roles", after: { roles: roles.map(role => String(role._id)), permission } }], { session })
        }
        await marks.insertOne({ ...mark, at: new Date() }, { session })
    })
}
