import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { missing, requireActiveCampaign, requireCampaignMember } from "../access"
import { commitSound, readSound, requireRealUser } from "./state"
import { editTrack, listTracks, removeTrack, storeTrack } from "./tracks"
import { soundFile } from "./files"

const reply = (data: unknown) => ok(data, { headers: { "Cache-Control": "private, no-store" } })
export const soundRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const [first, second, ...rest] = (params as { path?: string[] }).path ?? [],
        method = req.method
    if (rest.length) throw missing()
    const authorize = async () => {
        const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
        const { campaign, member } = await requireCampaignMember(params.id, account.id)
        requireActiveCampaign(campaign.status)
        return {
            campaignId: String(campaign._id),
            userId: account.id,
            realUserId: account.realUserId,
            owner: campaign.ownerId === account.id && member.role === "owner",
        }
    }
    const me = await authorize()
    const requireOwner = () => {
        if (!me.owner) throw new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY")
        if (method !== "GET") requireRealUser(me)
    }
    const body = () => req.json().catch(() => null)
    try {
        if (!first && method === "GET") return reply((await readSound(me.campaignId))(me.owner))
        if (first === "commands" && !second && method === "POST") return reply(await commitSound(me.campaignId, me, await body()))
        if (first === "files" && second && method === "GET") return await soundFile(second, authorize)
        if (first !== "tracks") throw missing()
        requireOwner()
        if (!second && method === "GET") return reply(await listTracks(me.campaignId))
        const revision = Number(req.headers.get("If-Match"))
        let action: string, result: unknown
        if (!second && method === "POST") {
            const operation = z.uuid().parse(req.headers.get("X-Operation")),
                query = req.nextUrl.searchParams
            action = "enviar"
            result = await storeTrack(me, req, operation, { title: query.get("title"), kind: query.get("kind") })
        } else if (second && method === "PATCH") {
            action = "editar"
            result = await editTrack(me, second, revision, await body())
        } else if (second && method === "DELETE") {
            action = "excluir"
            await removeTrack(me, second, revision)
        } else throw missing()
        await recordAudit({
            userId: me.userId,
            entidade: "BibliotecaSomCampanha",
            entidadeId: me.campaignId,
            acao: "ATUALIZAR",
            depois: { action, resource: second ?? (result as { id: string }).id },
        })
        return reply(result ?? null)
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, "Confira os dados e tente novamente.")
        logger.warn({ err: error, method }, "Falha no som da campanha")
        throw new DomainError(502, "O som da mesa está indisponível. Tente novamente.")
    }
})
