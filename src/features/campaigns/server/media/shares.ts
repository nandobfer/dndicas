import { randomUUID } from "node:crypto"
import { DomainError } from "@/lib/api/route"
import { logger } from "@/lib/logger"
import { Shares } from "../../models/media"
import { MemberModel } from "../../models"
import { asset, mutate, conflict, denied, type Actor } from "./access"
import { grant } from "../../media/schema"
import { notice, presentations } from "./realtime"
import { missing } from "../access"
export async function share(
    a: Actor,
    key: string,
    action: "create" | "present" | "edit" | "remove",
    body: unknown,
    revision: number,
    operation: string,
    confirmed = false,
) {
    if (!a.owner) throw denied()
    const { campaignId } = a
    const result = await mutate(a, async (session) => {
        const create = action === "create"
        let row = await Shares.findOne({ campaignId, ...(create ? { assetId: key } : { _id: key }) }).session(session)
        if (row?.operation === operation) return
        if (!create && (!row || row.revokedAt)) throw missing()
        if ((create && row && !row.revokedAt) || (!create && row?.revision !== revision)) throw conflict()
        const file = await asset(a, create ? key : row!.assetId, session)
        if (action !== "remove" && file.exposure === "master" && !confirmed)
            throw new DomainError(409, `“${file.name}” está marcada como “Só mestre”. Confirme para mostrar aos jogadores.`, "MASTER_ONLY")
        const previous = row?.recipients.slice() ?? []
        row ??= new Shares({ campaignId, assetId: key, memberId: a.memberId, createdBy: a.userId, revision: 0 })
        if (action === "remove") {
            row.recipients = []
            row.revokedAt = new Date()
        } else if (action !== "present") {
            const input = grant.parse(body),
                all = await MemberModel.find({ campaignId, status: "joined", role: "player" }).select("_id").session(session)
            const ids = all.map((m) => String(m._id)),
                selected = input.recipients === "all" ? ids : [...new Set(input.recipients)]
            if (!selected.length || selected.some((v) => !ids.includes(v))) throw missing()
            row.mode = input.recipients === "all" ? "all" : "selected"
            row.recipients = selected
            row.title = input.title
            row.revokedAt = null
        }
        row.revision++
        row.operation = operation
        if (action !== "edit") row.presentationId = randomUUID()
        await row.save({ session })
        return { row, removed: previous.filter((v) => !row!.recipients.includes(v)) }
    })
    if (!result) return
    const { row, removed } = result,
        shareId = String(row._id)
    if (action === "create" || action === "present")
        for (const send of presentations) {
            try {
                send(campaignId, { type: "media-present", shareId, presentationId: row.presentationId, revision: row.revision })
            } catch {
                logger.warn({ shareId }, "Material compartilhado, mas não foi possível notificar a sala")
            }
        }
    await Promise.all([notice(a, "shared", [a.memberId, ...row.recipients], shareId), notice(a, "mediaRevoked", removed, shareId)])
}
