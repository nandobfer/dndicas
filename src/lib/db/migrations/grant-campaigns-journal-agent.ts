import mongoose from "mongoose"
import { AccessAudit, AccessRole } from "@/features/perfix/server/models"
import { CAMPAIGNS_PLAY_PERMISSION } from "@/features/campaigns/constants"
import { CAMPAIGNS_JOURNAL_AGENT_PERMISSION as permission } from "@/features/campaigns/journal/constants"

const mark = { _id: "grant-campaigns-journal-agent" }

/** Concede o agente de consulta do diário (DND-102) uma única vez a quem já cria e participa de campanhas. */
export async function grantCampaignsJournalAgent() {
    const marks = mongoose.connection.collection<{ _id: string; at: Date }>("migration_marks")
    await mongoose.connection.transaction(async (session) => {
        if (await marks.findOne(mark, { session })) return
        const filter = { permissoes: { $all: [CAMPAIGNS_PLAY_PERMISSION], $nin: ["*", permission] } }
        const roles = await AccessRole.find(filter).select("_id").session(session).lean()
        if (roles.length) {
            await AccessRole.updateMany(filter, { $addToSet: { permissoes: permission }, $inc: { version: 1 } }, { session })
            await AccessAudit.create([{ actorId: "system:migration", userId: "system", action: "migration.grant-campaigns-journal-agent", targetId: "roles", after: { roles: roles.map((role) => String(role._id)), permission } }], { session })
        }
        await marks.insertOne({ ...mark, at: new Date() }, { session })
    })
}
