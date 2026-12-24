import { z } from "zod"
import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { can } from "@/features/perfix/catalog"
import { Versions } from "../../models/battlemaps"
import { Jobs } from "../../models/media"
import { MapAssets } from "../../models/maps"
import { objectId } from "../../scenes/schema"
import { actor, denied } from "../media/access"
import { missing } from "../access"
import { command } from "./command"
import { invalid } from "./service"
import { reference } from "./artwork"
import { capacity, asset } from "./jobs"
import { recover } from "./recovery"
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }
const reply = (v: unknown) => ok(v, { headers })
export const route = withRoute<{ id: string }>(async ({ params, req }) => {
    let configurable = false
    async function access() {
        const u = await requirePermissionActor("campaigns.play")
        if (u.realUserId && u.realUserId !== u.id) throw denied()
        const a = await actor(params.id, u.id, null, true)
        if (!a.owner) throw denied()
        configurable = can(new Set(u.permissions), "integrations.ai.view")
        return a
    }
    const a = await access(),
        { campaignId, userId: owner } = a,
        scope = { campaignId, owner },
        path = (params as { path?: string[] }).path ?? [],
        [id, action, key, file] = path
    if (req.method === "GET" && id === "availability") return reply(await capacity(configurable))
    if (id && !objectId.safeParse(id).success) throw missing()
    if (req.method === "GET") {
        if (!id) {
            await recover(a)
            return reply(
                await Versions.aggregate([
                    { $match: scope },
                    { $sort: { revision: -1 } },
                    {
                        $group: {
                            _id: "$id",
                            name: { $first: "$data.settings.name" },
                            mapId: { $first: "$data.mapId" },
                            versionId: { $first: "$data.versionId" },
                            saved: { $first: "$data.saved" },
                            job: { $first: "$data.job" },
                            updated: { $first: "$createdAt" },
                        },
                    },
                    { $sort: { updated: -1 } },
                ]),
            )
        }
        if (action === "jobs" && objectId.safeParse(key).success) {
            await recover(a, key)
            const j = await Jobs.findOne({ campaignId, createdBy: owner, battlemap: id, _id: key }).select("status request counts")
            if (!j) throw missing()
            return reply(j)
        }
        const find = () =>
            Versions.findOne({
                ...scope,
                id,
                ...(action === "versions" ? { revision: z.coerce.number().int().parse(key) } : {}),
            }).sort({ revision: -1 })
        const entry = await find()
        if (!entry) throw missing()
        const d = entry.data
        if (!action) {
            if (!d.job) return reply(d)
            await recover(a, d.job)
            return reply((await find())?.data ?? d)
        }
        if (action !== "versions" || path.length !== 4) throw missing()
        const content = file === "accepted" ? d.accepted : d.current
        if (!content) throw missing()
        if (file === "reference" || (!content.asset && file === "accepted")) {
            if (!content.plan) throw missing()
            const bytes = await reference({ ...d, current: content })
            await access()
            return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "image/png" } })
        }
        if (!content.asset || !["accepted", "image"].includes(file)) throw missing()
        const row = await MapAssets.findOne({ campaignId, _id: content.asset, state: "ready" })
        if (!row) throw missing()
        const body = await asset(campaignId, content.asset)
        await access()
        return new Response(body, { headers: { ...headers, "Content-Type": row.mimeType } })
    }
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data,
        revision = Number(req.headers.get("If-Match")),
        accessVersion = Number(req.headers.get("X-Access-Version"))
    const cmd = req.method === "PATCH" && path.length === 1 ? "edit" : req.method === "POST" ? (id ? action : "create") : ""
    if (!cmd || path.length > 2 || (id && cmd === "create") || (cmd === "edit" && req.method !== "PATCH")) throw missing()
    if (!operation || !req.headers.has("X-Access-Version") || !req.headers.has("If-Match") || !Number.isSafeInteger(revision))
        throw invalid()
    const input: unknown = await req.json().catch(() => null)
    return reply(await command(a, { id, cmd, revision, accessVersion, operation, input }))
})
