import mongoose from "mongoose"
import { dbConnect } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { CAMPAIGN_COLORS } from "../constants"
import { CampaignModel, MemberModel } from "../models"
import type { CampaignEdit, CampaignInput } from "../schemas"
import { sameDefaults } from "../format/view"
import { requireCampaignOwner } from "./access"
import { getCampaignDetail } from "./dto"
import { planningOf } from "./defaults"
import { changed } from "./realtime"
import { countFormat, measureCampaign } from "./telemetry"
import { clearTokenGestures } from "./token-realtime"
import { clearTools } from "./tool-realtime"

export async function createCampaign(input: CampaignInput, userId: string) {
    await dbConnect()
    const { format = "campaign", defaults } = input
    const id = await measureCampaign("format.save", () => mongoose.connection.transaction(async (session) => {
        const campaign = new CampaignModel({
            name: input.name,
            description: input.description,
            ownerId: userId,
            format,
            ...(defaults ? { defaults } : {}),
        })
        await campaign.save({ session })
        await new MemberModel({
            campaignId: campaign._id,
            userId,
            role: "owner",
            primaryColor: CAMPAIGN_COLORS[0],
        }).save({ session })
        return String(campaign._id)
    }))
    countFormat(format, "created")
    await changed(id, userId, "CRIAR", { name: input.name, format, ...(defaults ? { defaults } : {}) })
    return getCampaignDetail(id, userId)
}

/** Muda o formato e o previsto para o jogo no documento aberto na transação, sem gravar. Virar campanha (DND-173) usa a mesma regra. */
export function setPlanning(campaign: InstanceType<typeof CampaignModel>, input: Pick<CampaignEdit, "format" | "defaults">) {
    if (campaign.kind === "adventure") throw new DomainError(400, "O formato de uma aventura da biblioteca vem da campanha guardada. Para usar outro, escolha-o ao criar a mesa nova.", "ADVENTURE_FORMAT")
    const before = planningOf(campaign)
    if (input.format !== undefined) campaign.format = input.format
    if (input.defaults !== undefined) campaign.defaults = { ...before.defaults, ...input.defaults }
    const { format, defaults } = planningOf(campaign)
    const moved = format !== before.format
    return { format, moved, same: !moved && sameDefaults(defaults, before.defaults) }
}

export async function updateCampaign(id: string, userId: string, input: CampaignEdit) {
    await dbConnect()
    const planning = input.format !== undefined || input.defaults !== undefined
    const save = () => mongoose.connection.transaction(async (session) => {
        const c = await requireCampaignOwner(id, userId, session)
        const { format, moved, same } = planning ? setPlanning(c, input) : { format: planningOf(c).format, moved: false, same: true }
        if (input.name !== undefined) c.name = input.name
        if (input.description !== undefined) c.description = input.description
        for (const [option, on] of Object.entries(input.characterOptions ?? {})) c.set(`characterOptions.${option}`, on)
        const done = { format, moved, repeated: same, shown: c.isModified("name") || c.isModified("description") }
        await c.save({ session })
        return done
    })
    // Reenviar o que já está salvo não é uso.
    const { format, moved, repeated, shown } = await (planning ? measureCampaign("format.save", save, { skip: (done) => done.repeated }) : save())
    if (planning && !repeated) countFormat(format, moved ? "changed" : "kept")
    // A sala não usa o formato, o previsto nem as opções de personagem: a mesa continua aberta quando só eles mudam.
    await changed(id, userId, "ATUALIZAR", input, "changed", undefined, shown)
    return getCampaignDetail(id, userId)
}

export async function archiveCampaign(id: string, userId: string) {
    await dbConnect()
    const { interruptConclusion, conclusionArchived } = await import("./conclusion/queue")
    const interrupted = await mongoose.connection.transaction(async (session) => {
        const c = await requireCampaignOwner(id, userId, session)
        const {sessions}=await import('../models/recordings')
        const {deployment}=await import('@/lib/integrations/deployment')
        if(await sessions().findOne({campaignId:String(c._id),instance:deployment('livekit').instance,open:true},{session})){
            const {DomainError}=await import('@/lib/api/route')
            throw new DomainError(409,'Encerre a gravação e aguarde a finalização antes de arquivar.')
        }
        c.status = "archived"
        c.archivedAt = new Date()
        await c.save({ session })
        return interruptConclusion(String(c._id), session)
    })
    if (interrupted) await conclusionArchived(id.toLowerCase(), userId)
    clearTokenGestures(id.toLowerCase())
    clearTools(id.toLowerCase())
    ;(await import('@/features/livekit/server/events')).scheduleReview(id.toLowerCase())
    await changed(id, userId, "ATUALIZAR", { status: "archived" })
    return { archived: true }
}
