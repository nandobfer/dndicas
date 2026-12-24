import { createHash } from "node:crypto"
import { z } from "zod"
import { recordAudit } from "@/lib/db"
import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { can } from "@/features/perfix/catalog"
import { Versions } from "../../models/battlemaps"
import { Jobs } from "../../models/media"
import { MapAssets, MapVersions } from "../../models/maps"
import { discardAsset } from "../map-assets"
import { objectId } from "../../scenes/schema"
import { actor, conflict, denied, mutate } from "../media/access"
import { missing, requireCampaignOwner } from "../access"
import { notifyScenes } from "../table-realtime"
import { requestDistribution } from "../cast/distribution/request"
import { create, describe, edit, approve, save, applyToScene, refreshSceneBase, invalid } from "./service"
import { reference } from "./artwork"
import { capacity, asset, reserve, configuration, recover } from "./jobs"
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
        const entry = await Versions.findOne({
            ...scope,
            id,
            ...(action === "versions" ? { revision: z.coerce.number().int().parse(key) } : {}),
        }).sort({ revision: -1 })
        if (!entry) throw missing()
        const d = entry.data
        if (!action) {
            if (d.job) await recover(a, d.job)
            return reply(d)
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
    const input: unknown = await req.json().catch(() => null),
        signature = createHash("sha256")
            .update(JSON.stringify([id, cmd, revision, accessVersion, input]))
            .digest("hex")
    const stage = z.enum(["plan", "image", "detect", "review"]).safeParse(cmd).data
    const config = stage && !(await Versions.exists({ ...scope, operation })) ? await configuration(stage) : null
    const { data, repeat, cleanup } = await mutate(a, async (session) => {
        const campaign = await requireCampaignOwner(campaignId, owner, session)
        if (accessVersion !== campaign.accessVersion) throw denied()
        const old = await Versions.findOne({ ...scope, operation }).session(session)
        if (old) {
            if (old.signature !== signature) throw conflict()
            return { data: old.data, repeat: true, cleanup: undefined }
        }
        const data = id
            ? (
                  await Versions.findOne({ ...scope, id })
                      .sort({ revision: -1 })
                      .session(session)
              )?.data
            : await create(a, input, session)
        if (!data) throw missing()
        if (data.job || data.revision !== revision) throw conflict()
        delete data.error
        delete data.failure
        let cleanup: string | undefined
        if (stage && config) await reserve(a, data, stage, operation, accessVersion, config, session)
        else
            switch (cmd) {
                case "create":
                    break
                case "edit":
                    edit(data, input)
                    break
                case "describe":
                    describe(data, input)
                    break
                case "approve":
                    approve(data)
                    break
                case "discard":
                    if (data.lastSaved && JSON.stringify(data.accepted) === JSON.stringify(data.current)) data.accepted = data.lastSaved
                    if (!data.accepted) throw invalid()
                    if (
                        !data.upload &&
                        data.current.asset &&
                        data.accepted.asset !== data.current.asset &&
                        !(await MapVersions.exists({ campaignId, assetId: data.current.asset }).session(session))
                    ) {
                        const abandoned = await MapAssets.updateOne(
                            { _id: data.current.asset, campaignId, state: "ready" },
                            { state: "pending" },
                            { session },
                        )
                        if (abandoned.modifiedCount) cleanup = data.current.asset
                    }
                    data.current = data.accepted
                    delete data.saved
                    if (data.lastSaved && JSON.stringify(data.lastSaved) === JSON.stringify(data.current)) data.saved = data.revision + 1
                    break
                case "save":
                    await save(data, a, operation, session)
                    break
                case "refresh-base":
                    await refreshSceneBase(data, input, session, campaignId)
                    break
                case "apply":
                    await applyToScene(data, input, a, operation, signature, session)
                    break
                default:
                    throw missing()
            }
        data.revision++
        await new Versions({ ...scope, id: data.id, operation, signature, revision: data.revision, data }).save({ session })
        return { data, repeat: false, cleanup }
    })
    if (cleanup) await discardAsset(cleanup)
    if (data.job) await recover(a, data.job)
    if (!repeat) {
        await recordAudit({
            userId: owner,
            entidade: "Battlemap",
            entidadeId: data.id,
            acao: "ATUALIZAR",
            depois: {
                campaignId,
                operation,
                action: cmd,
                revision: data.revision,
                ...(cmd === "approve" && data.current.approval ? { approval: data.current.approval } : {}),
            },
        })
        if (cmd === "apply") await notifyScenes(campaignId, owner)
        if (cmd === "apply") await requestDistribution(campaignId, owner)
    }
    return reply(data)
})
