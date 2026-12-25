import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { logger } from "@/lib/logger"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { MATERIAL_LIMITS } from "../../materials/constants"
import { decisionSchema, joinSchema, linkSchema, materialPatchSchema, readSchema, reserveSchema, searchSchema, textSchema } from "../../materials/schema"
import { missing } from "../access"
import { measurePreparation } from "../preparation-telemetry"
import { loadMaster, requireWritable } from "./access"
import { decideConflict, deleteMaterial, deleteVersion, joinMaterial, patchMaterial, readWaiting, retryVersion } from "./commands"
import { serveFile } from "./files"
import { estimateReading, listConflicts, listMaterials, readMaterial, readPart, readVersion, versionOf } from "./queries"
import { searchMaterials } from "./search"
import { addLink, addText, cancelUpload, completeUpload, reserveUpload } from "./uploads"

/**
 * `/api/campaigns/[id]/materials/[[...path]]` (DND-127). Os materiais são do mestre: `campaigns.play`, vínculo ativo e
 * propriedade da campanha em toda chamada (o `*` do Perfix não dá acesso). `If-Match` leva a revisão que ele viu.
 */
const reply = (data: unknown, status = 200) => ok(data, { status, headers: { "Cache-Control": "private, no-store" } })
const uuid = z.uuid()
const number = z.coerce.number().int().min(1).max(100000)
const isId = (value: string | undefined): value is string => uuid.safeParse(value).success

export const materialsRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? []
    const [first, second, third, fourth, fifth] = path
    const account = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    // Simulação de outro usuário nunca abre os materiais de alguém.
    if (account.realUserId && account.realUserId !== account.id) throw missing()
    const master = await loadMaster(params.id, account.id)
    if (path.length > 5) throw missing()
    const url = new URL(req.url)
    const body = () => req.json().catch(() => null)
    const revision = () => z.coerce.number().int().min(1).parse(req.headers.get("If-Match") ?? undefined)

    try {
        if (req.method === "GET") {
            if (!first) {
                await import("./recovery").then(({ resumeCampaign }) => resumeCampaign(master.campaignId))
                return reply(await listMaterials(master))
            }
            if (first === "search" && !second) return reply(await searchMaterials(master, searchSchema.parse(Object.fromEntries(url.searchParams))))
            if (first === "conflicts" && !second) return reply(await listConflicts(master))
            if (first === "estimate" && !second) return reply(await estimateReading(master, z.array(uuid).min(1).max(MATERIAL_LIMITS.batchFiles).parse(url.searchParams.get("versions")?.split(","))))
            if (isId(first) && !second) return reply(await readMaterial(master, first))
            if (isId(first) && second === "versions") {
                const version = number.parse(third)
                if (!fourth) return reply(await readVersion(master, first, version))
                if (fourth === "parts" && fifth) return reply(await readPart(master, first, version, number.parse(fifth)))
                if (fourth === "file" && !fifth) {
                    const open = async () => serveFile((await versionOf(master, first, version)).doc, req, () => loadMaster(params.id, account.id))
                    // O leitor de PDF e o player pedem o resto em trechos: só o começo do arquivo é uma abertura.
                    return await (/^bytes=(?!0+-)/.test(req.headers.get("range") ?? "") ? open() : measurePreparation("material.open", open))
                }
            }
            throw missing()
        }
        requireWritable(master)
        if (req.method === "POST") {
            if (first === "uploads" && !second) return reply(await reserveUpload(master, reserveSchema.parse(await body())), 201)
            if (first === "uploads" && isId(second) && third === "complete" && !fourth) return reply(await completeUpload(master, second))
            if (first === "texts" && !second) return reply(await addText(master, textSchema.parse(await body())), 201)
            if (first === "links" && !second) return reply(await addLink(master, linkSchema.parse(await body())), 201)
            if (first === "read" && !second) return reply(await readWaiting(master, readSchema.parse(await body()).versions))
            if (isId(first) && second === "join" && !third) return reply(await joinMaterial(master, first, revision(), joinSchema.parse(await body()).target))
            if (isId(first) && second === "versions" && fourth === "retry" && !fifth) return reply(await retryVersion(master, first, number.parse(third)))
        }
        if (req.method === "PATCH") {
            if (first === "conflicts" && second && !third) return reply(await decideConflict(master, z.string().regex(/^[0-9a-f]{64}$/).parse(second), revision(), decisionSchema.parse(await body()).decision))
            if (isId(first) && !second) return reply(await patchMaterial(master, first, revision(), materialPatchSchema.parse(await body())))
        }
        if (req.method === "DELETE") {
            if (first === "uploads" && isId(second) && !third) return reply(await cancelUpload(master, second))
            if (isId(first) && !second) return reply(await deleteMaterial(master, first, revision()))
            if (isId(first) && second === "versions" && !fourth) return reply(await deleteVersion(master, first, number.parse(third), revision()))
        }
        throw missing()
    } catch (error) {
        if (error instanceof DomainError) throw error
        if (error instanceof z.ZodError) throw new DomainError(400, error.issues[0]?.code === "custom" || /[.!]$/.test(error.issues[0]?.message ?? "") ? error.issues[0]!.message : "Confira os dados e tente novamente.")
        // Só o tipo do erro: a mensagem pode citar nome de arquivo ou endereço.
        logger.warn({ reason: (error as Error)?.name, code: (error as { code?: unknown })?.code, method: req.method, section: isId(first) ? second : first }, "Falha nos materiais da campanha")
        throw new DomainError(502, "Materiais indisponíveis. Tente novamente.")
    }
})
