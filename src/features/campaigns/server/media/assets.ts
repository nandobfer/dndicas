import { type ClientSession } from "mongoose"
import { z } from "zod"
import { Assets, Jobs, Shares } from "../../models/media"
import { Characters, Npcs } from "../../models/preparation"
import { Pregens } from "../../models/pregens"
import { TokenAssets, Tokens, TokenOps } from "../../models/tokens"
import { Changes } from "../../models/table-operations"
import { items as analysisItems, versions as analysisVersions } from "../../models/session-analysis"
import { title, type Material } from "../../media/schema"
import type { Exposure } from "../../scene-prep/constants"
import { DomainError } from "@/lib/api/route"
import { asset, mutate, denied, conflict, type Actor } from "./access"
import { cleanFiles } from "./files"
import { missing } from "../access"
const filters = z.object({
    page: z.coerce.number().int().min(1).max(10000).default(1),
    q: z.string().max(120).default(""),
    kind: z.enum(["image", "documents", "all"]).default("all"),
    origin: z.enum(["ai", "upload", "all"]).default("all"),
    sort: z.enum(["asc", "desc"]).default("desc"),
    section: z.enum(["all", "portraits", "preparation"]).default("all"),
})
export async function list(a: Actor, params: URLSearchParams, shared: boolean, key?: string) {
    const { campaignId, memberId, owner } = a,
        { page, q, kind, origin, sort, section } = filters.parse(Object.fromEntries(params))
    const grants = await Shares.find({
        campaignId,
        revokedAt: null,
        ...(owner ? {} : { recipients: memberId }),
        ...(key && shared ? { _id: key } : {}),
    }).lean()
    const byId = new Map(grants.map((g) => [g.assetId, g]))
    const ids = shared ? grants.filter((g) => g.title.toLowerCase().includes(q.toLowerCase())).map((g) => g.assetId) : []
    const filter = {
        campaignId,
        status: "ready",
        ...(shared
            ? { _id: { $in: ids } }
            : {
                  ...(!owner ? { memberId } : {}),
                  ...(key ? { _id: key } : {}),
                  ...(section === "all" ? {} : { portrait: section === "portraits" }),
                  name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" },
              }),
        ...(origin === "all" ? {} : { origin }),
        ...(kind === "all" ? {} : { mime: kind === "image" ? /^image\// : { $in: ["text/plain", "application/pdf"] } }),
    }
    const rows = await Assets.find(filter)
        .sort({ createdAt: sort, _id: sort })
        .skip((page - 1) * 24)
        .limit(25)
        .lean()
    const keys = rows.map((r) => String(r._id)),
        active = { campaignId, portraitAsset: { $in: keys } }
    const used = new Set([
        ...(await Characters.distinct("portraitAsset", active)),
        ...(await Npcs.distinct("portraitAsset", active)),
        ...(owner ? await Pregens.distinct("portraitAsset", active) : []),
        ...(await TokenAssets.distinct("mediaId", { campaignId, mediaId: { $in: keys } })),
        ...(owner ? await illustrated(campaignId, keys) : []),
    ])
    const items: Material[] = rows.slice(0, 24).map((r) => {
        const id = String(r._id),
            g = byId.get(id)
        return {
            id,
            name: shared ? g!.title : r.name,
            mime: r.mime,
            size: r.size,
            ratio: r.ratio ?? undefined,
            origin: r.origin,
            revision: shared ? g!.revision : r.revision,
            createdAt: r.createdAt.toISOString(),
            ...(owner && r.exposure ? { exposure: r.exposure as Exposure } : {}),
            ...(shared
                ? { shareId: String(g!._id), presentationId: g!.presentationId, ...(owner ? { recipients: g!.recipients } : {}) }
                : { portrait: !!r.portrait, inUse: used.has(id) || byId.has(id), ...(owner && g ? { shareId: String(g._id) } : {}) }),
        }
    })
    if (key && !items.length) throw missing()
    return key ? items[0] : { items, more: rows.length > 24 }
}
/** Imagens em uso nas análises das sessões: no rascunho do destaque ou numa versão publicada. */
async function illustrated(campaignId: string, keys: string[], session?: ClientSession) {
    const used = { $in: keys }
    const [drafts, published] = [
        await analysisItems().find({ campaignId, "image.assetId": used }, { session, projection: { "image.assetId": 1 } }).toArray(),
        await analysisVersions().find({ campaignId, "items.image.assetId": used }, { session, projection: { "items.image.assetId": 1 } }).toArray(),
    ]
    return [...drafts.map((item) => item.image?.assetId), ...published.flatMap((v) => v.items.map((item) => item.image?.assetId))].filter((id): id is string => !!id && keys.includes(id))
}
async function detachToken(campaignId: string, mediaId: string, s: ClientSession) {
    const tok = await TokenAssets.findOne({ campaignId, mediaId }).session(s)
    if (!tok) return true
    const id = String(tok._id)
    if (
        (await Tokens.exists({ campaignId, $or: [{ "live.assetId": id }, { "draft.assetId": id }, { "base.assetId": id }] }).session(s)) ||
        (await Changes.exists({ campaignId, $or: [{ "token.before.assetId": id }, { "token.after.assetId": id }] }).session(s)) ||
        (await TokenOps.exists({
            campaignId,
            state: { $in: ["undo", "redo"] },
            $or: [{ "changes.before.assetId": id }, { "changes.after.assetId": id }],
        }).session(s))
    )
        return false
    await tok.deleteOne({ session: s })
    return true
}
export async function change(a: Actor, key: string, action: "token" | "rename" | "delete", revision: number, body: unknown) {
    const { campaignId } = a
    const result = await mutate(a, async (session) => {
        const row = await asset(a, key, session)
        if (action === "token") {
            if (!a.owner || !row.ratio) throw denied()
            const tok = await TokenAssets.findOneAndUpdate(
                { campaignId, mediaId: key },
                { $setOnInsert: { operation: `media:${key}`, key: row.key, ratio: row.ratio, mime: row.mime, state: "ready" } },
                { session, upsert: true, returnDocument: "after" },
            )
            return { id: String(tok!._id) }
        }
        if (row.revision !== revision) throw conflict()
        if (action === "rename") row.name = z.strictObject({ name: title }).parse(body).name
        else {
            if (
                (await Shares.exists({ campaignId, assetId: key, revokedAt: null }).session(session)) ||
                (await Characters.exists({ campaignId, portraitAsset: key }).session(session)) ||
                (await Npcs.exists({ campaignId, portraitAsset: key }).session(session)) ||
                (await Pregens.exists({ campaignId, portraitAsset: key }).session(session)) ||
                (await illustrated(campaignId, [key], session)).length ||
                !(await detachToken(campaignId, key, session))
            )
                throw new DomainError(409, "Material em uso. Remova os vínculos antes de excluir.")
            row.status = "cleanup"
            // A exclusão tira o atalho para a prévia, mantendo a reserva e a medição.
            if (row.generationId) await Jobs.updateOne({campaignId, _id: row.generationId, assetId:key}, {$unset:{assetId:1}}, {session})
        }
        row.revision++
        await row.save({ session })
        return { id: key }
    })
    if (action === "delete") void cleanFiles(campaignId).catch(() => undefined)
    return result
}
