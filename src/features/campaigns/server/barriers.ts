import mongoose, { type ClientSession } from "mongoose"
import { randomUUID, createHash } from "node:crypto"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { recordAudit } from "@/lib/db"
import { draftCommand, type DiscardSummary, type Graph } from "../barriers/schema"
import { graphDifference } from "../barriers/difference"
import { Maps, MapVersions } from "../models/maps"
import type { BarrierRow } from "../models/barriers"
import { CampaignModel } from "../models"
import { Barriers } from "../models/barriers"
import { Scenes } from "../models/scenes"
import { TableOps, Changes, type Scope, type BarrierChange } from "../models/table-operations"
import { changed, checked, loadBarriers, mergeGraph, projectBarriers } from "./barrier-scenes"
import { missing, requireActiveCampaign, requireCampaignMember, requireCampaignOwner } from "./access"
import { invalid } from "./preparation"
import { advance, floorAt, requireFloor, sequenceOf, wantedScene, type Floor } from "./floors/access"
import { sceneOnTable, writeLiveBarrier } from "./scene-table"
import { announceScene } from "./scene-notice"
import { liveSceneMeter } from "./attempt-meter"
import { privateHeaders } from "./table"
import { notifyScenes } from "./table-realtime"
import { tableStack, retire } from "./table-history"
import { objectId } from "../scenes/schema"
import { readVision, knownDoor } from "./vision-projection"
import { DomainError } from "@/lib/api/route"
import { mergeSaved, missingFrom, savedGeometry } from "./battlemaps/geometry"
import { requirePlayable } from "./adventures/playable"

/** `entry`: a preparação de uma cena que está na mesa mostra o que está em jogo, e não um rascunho ou outro mapa guardado (DND-159). */
export async function readProjection(who: Scope, owner: boolean, session: ClientSession, entry?: Pick<Floor, "mapVersionId">) {
    const row = await loadBarriers({ campaignId: who.campaignId, sceneId: who.sceneId }, session)
    if (who.version !== -1)
        return { ...projectBarriers(row.live, row.stamp, owner), ...(owner && row.draft ? { pending: true } : {}) }
    if (entry)
        return {
            ...projectBarriers(row.live, row.stamp, true),
            ...(row.draft ? { pending: true } : {}),
            ...((await battlemapAvailable(who, row.live, session, entry.mapVersionId)) ? { battlemap: true } : {}),
        }
    const top = await tableStack(who, session)
    let conflict = false
    if (row.draft)
        try {
            mergeGraph(row.base!, row.draft, row.live)
        } catch {
            conflict = true
        }
    return {
        ...projectBarriers(row.draft ?? row.live, row.draftStamp ?? row.stamp, true),
        undo: top.undo?.operation,
        redo: top.redo?.operation,
        ...(row.baseMap ? { pendingMap: true } : {}),
        ...((await battlemapAvailable(who, row.draft ?? row.live, session)) ? { battlemap: true } : {}),
        ...(row.draft ? { discard: await discardSummary(who, row, session) } : {}),
        conflict,
    }
}
/** Consequências do descarte, calculadas no servidor só para a preparação do mestre (DND-117). */
async function discardSummary(who: Scope, row: BarrierRow, session: ClientSession): Promise<DiscardSummary> {
    const draft = row.draft!,
        live = row.live
    const history = await TableOps.countDocuments({
        campaignId: who.campaignId,
        sceneId: who.sceneId,
        version: -1,
        state: { $in: ["undo", "redo"] },
    }).session(session)
    let map: DiscardSummary["map"]
    if (row.baseMap) {
        const scene = await Scenes.findOne({ _id: who.sceneId, campaignId: who.campaignId }).select("mapId mapVersionId").session(session).lean()
        const label = async (mapId?: string, versionId?: string) => {
            const [m, v] = await Promise.all([
                Maps.findOne({ _id: mapId, campaignId: who.campaignId }).select("name").session(session).lean(),
                MapVersions.findOne({ _id: versionId, campaignId: who.campaignId }).select("version").session(session).lean(),
            ])
            return `${m?.name ?? "Mapa removido"}${v ? ` · v${v.version}` : ""}`
        }
        map = { from: await label(scene?.mapId, scene?.mapVersionId), to: await label(row.baseMap.mapId, row.baseMap.mapVersionId) }
    }
    const { walls, doors, settings } = graphDifference(draft, live)
    return {
        walls,
        doors,
        published: { walls: live.walls.length, doors: live.doors.length },
        history,
        ...(map ? { map } : {}),
        ...(settings.length ? { settings } : {}),
    }
}
/** A preparação do mestre pode trazer as paredes salvas pelo battlemap para a versão do mapa da cena (DND-117). */
async function battlemapAvailable(who: Scope, current: Graph, session: ClientSession, onTable?: string) {
    const scene = onTable ? { mapVersionId: onTable } : await Scenes.findOne({ _id: who.sceneId, campaignId: who.campaignId }).select("mapVersionId").session(session).lean(),
        campaign = await CampaignModel.findById(who.campaignId).select("ownerId").session(session).lean()
    if (!scene?.mapVersionId || !campaign?.ownerId) return false
    const saved = await savedGeometry(who.campaignId, campaign.ownerId, scene.mapVersionId, session)
    return !!saved && missingFrom(current, saved)
}
/** A geometria da cena com as paredes aprovadas no battlemap para o mapa dela. */
async function withSaved(campaignId: string, ownerId: string, mapVersionId: string, before: Graph, session: ClientSession): Promise<Graph> {
    const saved = await savedGeometry(campaignId, ownerId, mapVersionId, session)
    if (!saved) throw new DomainError(409, "Este mapa não tem paredes salvas pelo battlemap. Atualize a cena e tente novamente.")
    const merged = mergeSaved(before, saved)
    if (merged.conflicts)
        throw new DomainError(
            409,
            "Há conflitos entre as paredes da cena e as do battlemap. Abra o battlemap da cena para revisar antes de aplicar.",
        )
    return structuredClone({ ...merged.graph, ambient: before.ambient })
}
export const route = withRoute<{ id: string; sceneId?: string }>(async ({ params, req }) => {
    const { id: actor, realUserId } = await requirePermissionActor("campaigns.play")
    const { campaign: initial } = await requireCampaignMember(params.id, actor),
        campaignId = String(initial._id)
    const draft = params.sceneId !== undefined,
        write = req.method === "POST"
    const path = (params as { path?: string[] }).path ?? []
    if (path.join("/") !== (write ? "commands" : "") || (write && !draft) || (draft && !objectId.safeParse(params.sceneId).success))
        throw missing()
    const cmd = write ? draftCommand.safeParse(await req.json().catch(() => null)).data : undefined
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
    if (write && (!cmd || !operation || cmd.action === "operate" || Buffer.byteLength(JSON.stringify(cmd)) > 1_000_000)) throw invalid()
    let live = false
    const attempt = mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireCampaignMember(campaignId, actor, session)
        if (draft) requireActiveCampaign(campaign.status)
        else requirePlayable(campaign)
        if (draft) await requireCampaignOwner(campaignId, actor, session)
        const floor = draft ? undefined : await requireFloor(campaign, member, wantedScene(req), session),
            sceneId = params.sceneId ?? floor!.sceneId
        const scope = { campaignId, sceneId },
            who = { ...scope, actor, realUserId, memberId: String(member._id), version: draft ? -1 : campaign.table!.version! }
        const scene = await Scenes.findOne({ _id: sceneId, campaignId }).session(session)
        if (!scene) throw missing()
        if (!cmd || !operation) {
            const owner = member.role === "owner" && campaign.ownerId === actor,
                view = await readProjection(who, owner, session, draft ? floorAt(campaign, sceneId) : undefined)
            if (!owner) {
                const vision = (await readVision(scope, floor!.grid, session))(who.memberId)
                view.doors = view.doors.filter((d) => knownDoor(vision, d))
            }
            return { view }
        }
        if (String(campaign.accessVersion) !== req.headers.get("X-Access-Version")) throw changed()
        const signature = createHash("sha256")
            .update(JSON.stringify([who, cmd, req.headers.get("If-Match"), campaign.accessVersion]))
            .digest("hex")
        const old = await TableOps.findOne({ campaignId, operation }).session(session)
        if (old) {
            if (old.signature !== signature) throw changed()
            return { sceneRevision: old.revision, repeat: true }
        }
        const entry = floorAt(campaign, sceneId)
        live = !!entry
        if (entry) {
            // As paredes da mesa têm rota própria. Só trazer as do battlemap parte daqui, porque quem as conhece é a preparação.
            if (cmd.action !== "battlemap" || String(campaign.table!.version) !== req.headers.get("If-Match")) throw sceneOnTable()
            const graph = await withSaved(campaignId, campaign.ownerId, entry.mapVersionId, (await loadBarriers(scope, session)).live, session)
            await writeLiveBarrier({ campaign, scene, who, stamp: cmd.stamp, graph, operation, signature, session })
            return { sceneRevision: scene.revision, repeat: false }
        }
        if (String(scene.revision) !== req.headers.get("If-Match")) throw changed()
        return writePrivateBarrier({ campaign, scene, who, cmd, signature, operation, session })
    })
    const result = await liveSceneMeter(() => live)(attempt, (value) => "repeat" in value && !!value.repeat)
    if ("view" in result) return ok(result.view, { headers: privateHeaders })
    if (!result.repeat) {
        await recordAudit({
            userId: actor,
            entidade: "BarreiraCena",
            entidadeId: params.sceneId!,
            acao: "ATUALIZAR",
            depois: { campaignId, operation, realUserId, draft: !live, action: cmd?.action, revision: result.sceneRevision },
        })
        await notifyScenes(campaignId, actor)
        if (live) await announceScene(campaignId, params.sceneId!)
    }
    return ok(result, { headers: privateHeaders })
})

export async function writePrivateBarrier({
    campaign,
    scene,
    who,
    cmd,
    signature,
    operation,
    session,
    maps,
}: {
    maps?: BarrierChange["maps"]
    campaign: Awaited<ReturnType<typeof requireCampaignOwner>>
    scene: InstanceType<typeof Scenes>
    who: Scope
    cmd: z.infer<typeof draftCommand>
    signature: string
    operation: string
    session: ClientSession
}) {
    const { campaignId, sceneId, actor } = who,
        scope = { campaignId, sceneId }
    const row = await loadBarriers(scope, session),
        before = row.draft ?? row.live,
        recorded = cmd.action === "replace" || cmd.action === "ambient" || cmd.action === "battlemap"
    if (cmd.stamp !== (row.draftStamp ?? row.stamp)) throw changed()
    advance(campaign, sceneId)
    const sequence = sequenceOf(campaign, sceneId)
    if (cmd.action === "discard") {
        if (row.baseMap) Object.assign(scene, row.baseMap)
        await Barriers.updateOne(scope, { $unset: { draft: 1, base: 1, baseMap: 1, draftStamp: 1 } }, { session })
        await retire({ ...scope, version: -1 }, session)
    } else {
        const top = await tableStack(who, session)
        let next
        if (cmd.action === "replace" || cmd.action === "ambient") {
            next = structuredClone(
                cmd.action === "ambient" ? { ...before, ambient: cmd.ambient } : { ...cmd.graph, ambient: before.ambient },
            )
            const stale = [...top.rows.filter((r) => r.state === "redo"), ...top.rows.filter((r) => r.state === "undo").slice(49)]
            if (stale.length) await retire({ ...scope, operation: { $in: stale.map((r) => r.operation) } }, session)
        } else if (cmd.action === "battlemap") {
            next = await withSaved(campaignId, campaign.ownerId, scene.mapVersionId, before, session)
            const stale = [...top.rows.filter((r) => r.state === "redo"), ...top.rows.filter((r) => r.state === "undo").slice(49)]
            if (stale.length) await retire({ ...scope, operation: { $in: stale.map((r) => r.operation) } }, session)
        } else if (cmd.action === "undo" || cmd.action === "redo") {
            const entry = top[cmd.action]
            if (!entry || entry.operation !== cmd.operation) throw changed()
            const change = (await Changes.findOne({ ...scope, operation: entry.operation }).session(session))?.barrier
            if (!change) throw changed()
            if (change.maps) {
                const { before, after } = change.maps
                if (scene.mapVersionId !== (cmd.action === "undo" ? after : before).mapVersionId) throw changed()
                Object.assign(scene, cmd.action === "undo" ? before : after)
            }
            next = cmd.action === "undo" ? change.before : change.after
            await TableOps.updateOne({ _id: entry._id }, { $set: { state: cmd.action === "undo" ? "redo" : "undo" } }, { session })
        } else throw invalid()
        const after = checked(next, before, sequence)
        if (recorded)
            await new Changes({ ...scope, version: -1, operation, barrier: { before, after, ...(maps ? { maps } : {}) } }).save({ session })
        await Barriers.updateOne(
            scope,
            {
                $set: { base: row.base ?? row.live, draft: after, draftStamp: randomUUID(),
                    ...(maps && !row.baseMap ? { baseMap: maps.before } : {}) },
                $setOnInsert: { live: row.live, stamp: row.stamp },
            },
            { session, upsert: true },
        )
    }
    scene.revision++
    scene.updatedBy = actor
    await scene.save({ session })
    await campaign.save({ session, timestamps: false })
    await new TableOps({
        ...who,
        operation,
        sequence,
        signature,
        accessVersion: campaign.accessVersion,
        kind: "barriers",
        state: recorded ? "undo" : "done",
        revision: scene.revision,
    }).save({ session })
    return { sceneRevision: scene.revision, repeat: false }
}
