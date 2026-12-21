import type { NextRequest } from "next/server"
import { withRoute, DomainError, parseBody } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { authorizeCall } from "@/features/campaigns/server/call/authorization"
import { base, command, execute, type Action } from "@/features/campaigns/server/recordings/commands"
import { read } from "@/features/campaigns/server/recordings/queries"
import { missing } from "@/features/campaigns/server/access"
import { readTranscript } from "@/features/campaigns/server/recordings/transcription/queries"
import {
    attributeLines,
    attributionCommand,
    editLine,
    lineCommand,
    retryTranscript,
    startTranscript,
    transcriptCommand,
} from "@/features/campaigns/server/recordings/transcription/commands"

const noStore = { headers: { "Cache-Control": "private, no-store" } }
/** Transcrição da sessão (DND-101): `[rid]/transcript[/retry | /lines[/attribution | /[lineId][/history]]]`. */
async function transcript(req: NextRequest, id: string, user: string, parts: string[]) {
    if (["GET", "HEAD"].includes(req.method)) return readTranscript(req, id, user, parts)
    const [rid, , section, target] = parts
    if (req.method === "POST" && parts.length === 2) {
        const body = await parseBody(req, transcriptCommand)
        return body.ok ? ok(await startTranscript(id, user, rid!, body.data), noStore) : body.response
    }
    if (req.method === "POST" && parts.length === 3 && section === "retry") {
        const body = await parseBody(req, transcriptCommand)
        return body.ok ? ok(await retryTranscript(id, user, rid!, body.data), noStore) : body.response
    }
    if (req.method === "POST" && parts.length === 4 && section === "lines" && target === "attribution") {
        const body = await parseBody(req, attributionCommand)
        return body.ok ? ok(await attributeLines(id, user, rid!, body.data), noStore) : body.response
    }
    if (req.method === "PATCH" && parts.length === 4 && section === "lines") {
        const body = await parseBody(req, lineCommand)
        return body.ok ? ok(await editLine(id, user, rid!, target!, body.data), noStore) : body.response
    }
    throw missing()
}

async function route(req: NextRequest, ctx: { params: Promise<{ id: string; parts?: string[] }> }) {
    const { id, parts = [] } = await ctx.params
    return withRoute(async () => {
        try {
            const { user } = await authorizeCall(req)
            if (parts[1] === "transcript" && parts[0] !== "current") return await transcript(req, id, user, parts)
            if (["GET", "HEAD"].includes(req.method)) return await read(req, id, user, parts)
            const [rid, op] = parts
            let action: Action
            if (req.method === "POST" && !parts.length) action = "start"
            else if (parts.length !== 2) throw missing()
            else if (req.method === "POST" && (op === "pause" || op === "resume" || op === "markers" || op === "end")) action = op
            else if (req.method === "DELETE" && op === "audio") action = "delete"
            else if (req.method === "PATCH" && op === "visibility") action = "visibility"
            else throw missing()
            const body = await parseBody(
                req,
                action === "markers"
                    ? command.omit({ visibility: true })
                    : action === "visibility"
                      ? command.omit({ title: true, at: true })
                      : base,
            )
            if (!body.ok) return body.response
            return ok(await execute(id, user, action, body.data, rid), {
                headers: { "Cache-Control": "private, no-store" },
            })
        } catch (e) {
            if (e instanceof DomainError) throw e
            if (e instanceof Error && "code" in e && e.code === 11000) throw new DomainError(409, "Atualize a sessão.")
            throw new DomainError(503, "Gravação indisponível. Tente novamente.")
        }
    })(req, { params: Promise.resolve({}) })
}
export { route as GET, route as HEAD, route as POST, route as DELETE, route as PATCH }
