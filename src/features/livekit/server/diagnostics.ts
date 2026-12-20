import { randomUUID } from "node:crypto"
import { z } from "zod"
import { requireAccess } from "@/features/perfix/server/access"
import { recordAudit } from "@/lib/db"
import { fail, ok } from "@/lib/api/responses"
import { config } from "./config"
import { issue } from "./tokens"
import { withGate } from "./rotation"
import { runs, identities, testRoom, capture, cleanup, recoverRuns } from "./egress"

const schema = z.union([
    z.strictObject({ action: z.literal("open") }),
    z.strictObject({ action: z.enum(["capture", "close"]), id: z.uuid() }),
])
const headers = { "Cache-Control": "private, no-store" }
export async function diagnostic(request: Request) {
    const input = schema.safeParse(await request.json().catch(() => null))
    if (!input.success) return fail(400, "Diagnóstico inválido.")
    const actor = await requireAccess("integrations.livekit.test", "integrations.livekit.view").catch(() => null)
    if (!actor || actor.userId !== actor.realUserId) return fail(403, "Diagnóstico não autorizado.")
    const execute = async () => {
        const c = await config().catch(() => null)
        if (!c) return fail(503, "Confira o ambiente, os endereços e as credenciais do LiveKit.", "CONFIG")
        if (request.headers.get("origin") !== c.origin) return fail(403, "Diagnóstico não autorizado.")
        const owner = actor.userId,
            _id = c.instance
        if (input.data.action === "open") {
            await recoverRuns()
            const run = { _id, id: randomUUID(), owner, capturing: false, deadline: Date.now() + 60000 }
            const grants = await Promise.all(identities.map((name) => issue(c, testRoom(c, run), name, run.deadline, true)))
            await runs().insertOne(run)
            return ok({ id: run.id, grants }, { headers })
        }
        const { action, id } = input.data
        const run = await runs().findOneAndUpdate(
            { _id, id, owner, capturing: false, deadline: { $gt: Date.now() } },
            { $set: { capturing: true, deadline: Date.now() + 90000 } },
            { returnDocument: "after" },
        )
        if (!run) return fail(409, "Teste expirado ou em andamento.")
        try {
            if (action === "close") {
                run.capturing = false
                return ok(null, { headers })
            }
            await recordAudit({
                userId: owner,
                entidade: "LiveKit",
                entidadeId: id,
                acao: "ATUALIZAR",
                depois: { operacao: "Teste de áudio sintético" },
            })
            return ok(await capture(c, run), { headers })
        } finally {
            await cleanup(c, run)
        }
    }
    try {
        return await withGate(false, execute)
    } catch (e) {
        if (e instanceof Error && "code" in e && e.code === 11000) return fail(409, "Já existe um teste em andamento.")
        return fail(503, "Confira o Egress e o storage. A rotina de recuperação repetirá a limpeza pendente.", "EGRESS")
    }
}
