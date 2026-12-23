import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { actor } from "./access"
import { missing } from "../access"
import { id, title } from "../../media/schema"
import { change, list } from "./assets"
import { share } from "./shares"
import { store, file } from "./files"
import { notice } from "./realtime"
const reply = (data: unknown) => ok(data, { headers: { "Cache-Control": "private, no-store" } })
export const mediaRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const path = (params as { path?: string[] }).path ?? [],
        [first, second, third] = path,
        method = req.method,
        write = method !== "GET"
    const check = async () => {
        const account = await requirePermissionActor("campaigns.play")
        if (account.realUserId && account.realUserId !== account.id) throw missing()
        return actor(params.id, account.id, null, write)
    }
    const a = await check(),
        query = req.nextUrl.searchParams
    if (path.length > 3) throw missing()
    const operation = () => z.uuid().parse(req.headers.get("X-Operation")),
        rev = Number(req.headers.get("If-Match")),
        confirmed = req.headers.get("X-Confirm-Exposure") === "true"
    const body = () => req.json().catch(() => null)
    try {
        let result: unknown = null,
            action = ""
        if (first === "generator" && !second && !write) return reply(await (await import("./generations")).availability(a))
        if (first === "generations" && !third) {
            const g = await import("./generations")
            if (!write) return reply(await g.history(a, second && id.parse(second)))
            if (method !== "POST" || second) throw missing()
            action = "gerar"
            result = await g.reserve(a, operation(), await body())
        } else if (first === "shares") {
            if (!write && !third) return reply(await list(a, query, true, second && id.parse(second)))
            if (!second) throw missing()
            const kind =
                !third && method === "DELETE"
                    ? "remove"
                    : !third && method === "PATCH"
                      ? "edit"
                      : third === "present" && method === "POST"
                        ? "present"
                        : null
            if (!kind) throw missing()
            action = kind
            await share(a, id.parse(second), kind, await body(), rev, operation(), confirmed)
        } else if (!first) {
            if (!write) return reply(await list(a, query, false))
            if (method !== "POST") throw missing()
            action = "enviar"
            result = { id: await store(a, req, title.parse(query.get("name")), query.get("portrait") === "1") }
        } else {
            if (third || !id.safeParse(first).success) throw missing()
            if (!write) {
                if (!second) return reply(await list(a, query, false, first))
                if (second === "file" || second === "thumbnail") return await file(a, first, second === "thumbnail", check)
                throw missing()
            }
            if (second === "shares" && method === "POST") {
                action = "compartilhar"
                await share(a, first, "create", await body(), rev, operation(), confirmed)
            } else {
                const kind =
                    second === "token-asset" && method === "POST"
                        ? "token"
                        : !second && method === "PATCH"
                          ? "rename"
                          : !second && method === "DELETE"
                            ? "delete"
                            : null
                if (!kind) throw missing()
                action = kind
                result = await change(a, first, kind, rev, await body())
            }
        }
        await recordAudit({
            userId: a.userId,
            entidade: "BibliotecaCampanha",
            entidadeId: a.campaignId,
            acao: "ATUALIZAR",
            depois: { action, resource: id.safeParse(first).data ?? second },
        })
        await notice(a, "media")
        return reply(result)
    } catch (e) {
        if (e instanceof DomainError) throw e
        if (e instanceof z.ZodError) throw new DomainError(400, "Confira os dados e tente novamente.")
        logger.warn({ method }, "Falha na biblioteca da campanha")
        throw new DomainError(502, "Biblioteca indisponível. Tente novamente.")
    }
})
