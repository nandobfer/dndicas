import mongoose, { type ClientSession } from "mongoose"
import { readProjection } from "./barriers"
import { projectScene, knownDoor, type Perspective } from "./vision-projection"
import { MemberModel } from "../models"
import { loadBarriers, withReach } from "./barrier-scenes"
import { resolveBlockingSegments } from "../barriers/geometry"
import { checkMovement, intendedPath } from "./barrier-commands"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { getFileObject } from "@/lib/storage/s3"
import { publicProxyContentType } from "@/lib/storage/public-proxy"
import { Scenes } from "../models/scenes"
import { CampaignModel } from "../models"
import { Tokens, TokenOps, type Change } from "../models/tokens"
import { commitTable } from "./table-commands"
import { tableStack } from "./table-history"
import { TableOps } from "../models/table-operations"
import { command, newToken, type Token, type Board } from "../tokens/schema"
import { resolveTokenOrder } from "../tokens/geometry"
import { shareGroups } from "../tokens/groups"
import { visible } from "../tokens/permissions"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { invalid, forbidden, objectId } from "./preparation"
import { advance, floorAt, multi, requireFloor, sequenceOf, unchanged, wantedScene } from "./floors/access"
import { floorContext, passageViews } from "./floors/passages"
import { reservedTokens } from "./encounters/reserved"
import { sceneOnTable } from "./scene-table"
import { privateHeaders } from "./table"
import { isRevealed } from "./realtime/glimpses"
import { tokenAccess } from "./token-access"
import { authorizeChanges, executeCommand } from "./token-commands"
import { prepared, conflict } from "./token-scenes"
import { history, reverse } from "./token-history"
import { visibilityMeter } from "./token-metrics"
import { countCommand, measureCampaign, tableSignal } from "./telemetry"
import { invalidatePreviews, notifyTokens, pendingPreview, preview, reserveDrag, startDrag } from "./token-realtime"
import { notifyScenes } from "./table-realtime"

function route(draft: boolean) {
    return withRoute<{ id: string; sceneId?: string }>(async ({ req, params }) => {
        return tokenService(draft, params, req, await requirePermissionActor("campaigns.play"))
    })
}
export async function tokenService(
    draft: boolean,
    params: { id: string; sceneId?: string; path?: string[] },
    req: Pick<Request, "headers" | "method" | "json" | "url">,
    { id: actor, realUserId }: { id: string; realUserId?: string },
    live = false,
    observe?: { member?: string; receive: (view: Perspective, map: { mapId: string; mapVersionId: string }) => void },
) {
    const path = (params as { path?: string[] }).path ?? [],
        write = req.method === "POST",
        gesture = !draft && path[0] === "gestures",
        image = !write && path.length === 2 && path[1] === "image"
    const delivery = !write && gesture && path.length === 2 && objectId.safeParse(path[1]).success
    if (write ? path.length !== 1 || (!gesture && path[0] !== "commands") : path.length && !image && !delivery) throw missing()
    const campaignId = String((await requireCampaignMember(params.id, actor)).campaign._id)
    const body = write ? await req.json().catch(() => null) : null
    const cmd = write ? command.safeParse(body).data : undefined
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
    if (write && (!cmd || (!gesture && !operation) || (gesture && cmd.action !== "move"))) throw invalid()
    if (!draft && cmd && "stamp" in cmd && cmd.stamp && !req.headers.has("X-Access-Version")) throw invalid()
    // Levar o elenco à cena tem rota própria, que decide entre a mesa e a preparação.
    if (!draft && cmd?.action === "place") throw forbidden()
    if (cmd && !draft && !gesture) return commitTable(campaignId, req.headers, { id: actor, realUserId }, { kind: "tokens", cmd }, live)
    const accessVersion = req.headers.get("X-Access-Version")
    const signature = JSON.stringify([
        actor,
        realUserId,
        draft,
        params.sceneId,
        req.headers.get("If-Match"),
        cmd,
        ...(accessVersion ? [accessVersion] : []),
    ])
    async function run(session: ClientSession) {
        const { campaign, member } = await requireCampaignMember(campaignId, actor, session)
        if (draft) requireActiveCampaign(campaign.status)
        else requirePlayable(campaign)
        if (accessVersion && String(campaign.accessVersion) !== accessVersion) throw conflict()
        const master = member.role === "owner" && actor === campaign.ownerId
        if (observe?.member) {
            if (
                !master ||
                write ||
                draft ||
                !(await MemberModel.exists({ _id: observe.member, campaignId, status: "joined", role: { $ne: "owner" } }).session(session))
            )
                throw forbidden()
        }
        const owner = master && !observe?.member,
            memberId = observe?.member ?? String(member._id)
        if (draft && !owner) throw forbidden()
        const active = draft ? undefined : await requireFloor(campaign, member, wantedScene(req), session),
            sceneId = active?.sceneId ?? params.sceneId
        if (!sceneId || !objectId.safeParse(sceneId).success) throw missing()
        const scene = await Scenes.findOne({ campaignId, _id: sceneId }).session(session)
        if (!scene) throw missing()
        const grid = draft ? scene?.grid : active?.grid,
            version = draft ? scene?.revision : campaign.table?.version
        if (!grid || !version) throw missing()
        const scope = { campaignId, sceneId },
            filter = { ...scope, actor, draft },
            revision = sequenceOf(campaign, sceneId)
        if (cmd && !gesture) {
            if (draft && (await TableOps.exists({ campaignId, operation }).session(session))) throw conflict()
            const old = await TokenOps.findOne({ campaignId, operation }).session(session)
            if (old) {
                if (old.command !== signature || old.sceneId !== sceneId) throw conflict()
                return { type: "repeat" as const, sequence: old.sequence }
            }
        }
        // A preparação de uma cena que está na mesa mostra o que está em jogo. Rascunho nela, só o que um encontro guarda (DND-159).
        const onTable = draft && !!floorAt(campaign, sceneId)
        if (cmd && onTable) {
            const held = cmd.action === "place" ? await reservedTokens(campaignId, sceneId, session) : undefined
            if (cmd.action !== "place" || !cmd.items.every(({ npcId, name }) => held!(newToken({ kind: "npc", npcId, name }, "", 1, cmd.position, 1), false))) throw sceneOnTable()
        }
        if (cmd && String(version) !== req.headers.get("If-Match")) throw conflict()
        if (image && String(version) !== new URL(req.url).searchParams.get("v")) throw missing()
        const frame = delivery ? pendingPreview(campaignId, version, path[1]) : undefined
        if (
            delivery &&
            (!frame || frame.data.sceneId !== sceneId || frame.revision !== revision || frame.accessVersion !== campaign.accessVersion)
        )
            return { type: "delivery" as const, frame: undefined, items: [] }
        const rows = await Tokens.find(scope)
            .select(draft ? "id live base draft" : "id live")
            .session(session)
            .lean()
        const conflicts: string[] = [],
            items = new Map<string, Token>()
        for (const row of rows) {
            const current = draft && !(onTable && !cmd) ? prepared(row) : { value: row.live, conflict: false }
            if (current.conflict) conflicts.push(row.id)
            if (current.value) items.set(row.id, current.value)
        }
        const base = `/api/campaigns/${campaignId}/${draft ? "scenes/" + sceneId : "table"}/tokens`
        const list = [...items.values()]
        if (cmd?.action === "create") list.push(newToken(cmd.origin, "", 1, cmd.position, 1))
        if (cmd?.action === "place") list.push(...cmd.items.map(({ npcId, name }) => newToken({ kind: "npc", npcId, name }, "", 1, cmd.position, 1)))
        if(cmd?.action==='replaceImage')list.push(newToken({kind:'image',name:'Imagem',assetId:cmd.assetId},'',1,{x:0,y:0},1))
        const access = await tokenAccess(campaignId, memberId, owner, list, session, base, version, active && multi(campaign) ? sceneId : undefined)
        const row = await loadBarriers(scope, session),
            graph = draft && !onTable ? (row.draft ?? row.live) : row.live
        const floor = active && (await floorContext(campaign, sceneId, session))
        const project = projectScene(list, access, graph, grid),
            vision = project(memberId, owner)
        const sceneTokens = new Map(items)
        if (!owner) for (const id of items.keys()) if (!vision.ids.has(id)) items.delete(id)
        if (frame)
            return {
                type: "delivery" as const,
                frame,
                items: frame.data.items.filter((t) => items.get(t.id)?.revision === t.revision && (owner || vision.sees(t.position))),
            }
        if (image) {
            const [id] = path,
                item = items.get(id) ?? (isRevealed(scope, memberId, id) ? sceneTokens.get(id) : undefined),
                { key, public: open } = item ? access(item) : {}
            if (!key || (!items.has(id) && !open)) throw missing()
            return { type: "image" as const, key }
        }
        if (gesture && cmd?.action === "move") {
            const changes = executeCommand(cmd, items, access, owner, grid, revision, sceneTokens)
            if (!owner && req.headers.get("X-Cancel") !== "1")
                checkMovement(
                    await loadBarriers(scope, session),
                    changes.filter((c) => !c.carried),
                    grid.size,
                    cmd.stamp,
                    intendedPath(changes, cmd.position, cmd.path),
                )
            const sequence = Number(req.headers.get("X-Sequence")),
                cancel = req.headers.get("X-Cancel") === "1"
            if (!Number.isSafeInteger(sequence) || sequence < 1) throw invalid()
            const moved = changes.flatMap(({ after }) =>
                after ? [{ id: after.id, revision: after.revision, position: after.position }] : [],
            )
            const recipients = new Set<string>()
            if (req.headers.get("X-Gesture") !== "reserve") {
                for (const m of await MemberModel.find({ campaignId, status: "joined" }).session(session).lean()) {
                    if (floor && !floor.here.has(String(m._id))) continue
                    const recipient = project(String(m._id))
                    if (moved.some((t) => recipient.ids.has(t.id) && recipient.sees(t.position))) recipients.add(m.userId)
                }
            }
            return {
                type: "gesture" as const,
                accessVersion: campaign.accessVersion,
                revision,
                owner: campaign.ownerId,
                recipients,
                data: { ...scope, version, memberId, sequence, kind: "move", at: Date.now(), items: cancel ? [] : moved },
            }
        }
        const stack = draft && !onTable ? await history(filter, session) : { stack: [], undo: undefined, redo: undefined }
        if (!cmd) {
            // Desfazer uma edição da cena em jogo é o mesmo passo, feito na mesa ou em Cenas.
            const top = draft && !onTable ? stack : await tableStack({ ...scope, actor, memberId, realUserId, version: onTable ? campaign.table!.version : version }, session)
            const board: Board = {
                vision: {
                    shared: vision.ambient.shared,
                    empty: vision.empty,
                    as: observe?.member,
                    ...(owner
                        ? {
                              ambient: vision.ambient,
                              missing: (
                                  await MemberModel.find({ campaignId, status: "joined", role: { $ne: "owner" } })
                                      .session(session)
                                      .lean()
                              )
                                  .map((m) => String(m._id))
                                  .filter((id) => (!floor || floor.here.has(id)) && project(id).empty),
                          }
                        : {}),
                },
                barriers: await readProjection({ ...scope, actor, realUserId, memberId, version: draft ? -1 : version }, owner, session, onTable ? floorAt(campaign, scope.sceneId) : undefined),
                sequence: revision,
                items: shareGroups([...items.values()].sort(resolveTokenOrder).map((t) => access(t).view)),
                version,
                revision: scene.tokenRevision ?? 0,
                conflicts,
                undo: top.undo?.operation,
                redo: top.redo?.operation,
            }
            if (!owner && board.barriers)
                board.barriers.doors = withReach(
                    board.barriers.doors.filter((d) => knownDoor(vision, d)),
                    graph,
                    board.items,
                    grid.size,
                )
            if (floor) board.passages = passageViews(floor, board.items, grid.size, resolveBlockingSegments(graph), owner ? undefined : vision)
            if (active) observe?.receive(vision, active)
            return { type: "read" as const, board }
        }
        const sequence = revision + 1
        let changes: Change[] = [],
            state = "done"
        if (cmd.action === "undo" || cmd.action === "redo") {
            const entry = stack[cmd.action]
            if (!entry || entry.operation !== cmd.operation) throw conflict()
            changes = reverse(entry.changes, cmd.action === "undo", items)
            entry.state = cmd.action === "undo" ? "redo" : "undo"
            await entry.save({ session })
        } else if (cmd.action === "discard") {
            if (!draft) throw forbidden()
            for (const t of cmd.targets) {
                const row = rows.find((r) => r.id === t.id)
                if (!row || row.draft === undefined || (row.draft?.revision ?? row.live?.revision) !== t.revision) throw conflict()
                await Tokens.updateOne({ _id: row._id }, { $unset: { base: 1, draft: 1 } }, { session })
            }
            await TokenOps.updateMany(filter, { $set: { state: "done", changes: [] } }, { session })
        } else {
            changes = executeCommand(cmd, items, access, owner, grid, sequence, sceneTokens)
            if (!changes.length) throw invalid()
            state = "undo"
            const stale = [...stack.stack.filter((o) => o.state === "redo"), ...stack.stack.filter((o) => o.state === "undo").slice(49)]
            if (stale.length)
                await TokenOps.updateMany({ _id: { $in: stale.map((o) => o._id) } }, { $set: { state: "done", changes: [] } }, { session })
        }
        authorizeChanges(changes, owner, access)
        advance(campaign, sceneId)
        await campaign.save({ session, timestamps: false })
        scene.tokenRevision = sequence
        if (draft) {
            scene.revision++
            scene.updatedBy = actor
        }
        await scene.save({ session, timestamps: draft })
        for (const change of changes) {
            const { id, after } = change,
                row = rows.find((r) => r.id === id)
            if (after) after.revision = sequence
            if (draft && conflicts.includes(id)) throw conflict()
            const fields = draft ? { draft: after, base: row?.live ?? null } : { live: after }
            await Tokens.updateOne(
                { ...scope, id },
                { $set: fields, ...(draft && !row ? { $setOnInsert: { live: null } } : {}) },
                { upsert: true, session },
            )
        }
        await new TokenOps({
            ...filter,
            operation,
            sequence,
            state,
            command: signature,
            changes: state === "undo" ? changes : [],
        }).save({ session })
        return {
            type: "write" as const,
            sequence,
            sceneId,
            action: cmd.action,
            ids: cmd.action === "discard" ? cmd.targets.map((t) => t.id) : changes.map((c) => c.id),
            privateOnly: draft || changes.every((c) => [c.before, c.after].every((t) => !t || !visible(t))),
            owner: campaign.ownerId,
            sceneRevision: scene.revision,
            moved:
                cmd.action === "move"
                    ? changes.flatMap(({ after }) => (after && items.has(after.id) ? [{ id: after.id, position: after.position, revision: sequence }] : []))
                    : undefined,
        }
    }
    const execute = () => mongoose.connection.transaction(run, { readConcern: { level: "snapshot" } })
    const measure = visibilityMeter(cmd)
    const attempt = execute().catch((e) => {
        if (e instanceof z.ZodError) throw invalid()
        throw e
    })
    // Só o que muda a mesa conta: leitura, prévia do arraste e rascunho da preparação ficam de fora.
    const counted = !!cmd && !gesture && !draft
    const tried = () => measure(attempt, (r) => r.type === "repeat")
    const result = await (counted ? measureCampaign(tableSignal("tokens", cmd.action), tried, { skip: (r) => r.type === "repeat" }) : tried())
    if (counted) countCommand("http", result.type === "repeat")
    if (result.type === "read") return ok(result.board, { headers: privateHeaders })
    if (result.type === "image") {
        const file = await getFileObject(result.key)
        try {
            const current = await requirePermissionActor("campaigns.play")
            if (current.id !== actor || current.realUserId !== realUserId) throw missing()
            const check = await execute()
            if (check.type !== "image" || check.key !== result.key) throw missing()
            return new Response(file.body, {
                headers: { ...privateHeaders, "Content-Type": publicProxyContentType(file.contentType).contentType },
            })
        } catch (e) {
            await file.body?.cancel().catch(() => undefined)
            throw e
        }
    }
    if (result.type === "delivery") {
        const { frame, items } = result
        if (!frame || !items.length) return ok(null, { headers: privateHeaders })
        const { requireAccess, resolveAccess, requirePermissions } = await import("@/features/perfix/server/access")
        const effective = await requireAccess("campaigns.play")
        if (effective.userId !== actor || effective.realUserId !== realUserId) throw missing()
        const publication = {
            _id: campaignId,
            status: "active" as const,
            accessVersion: frame.accessVersion,
            "table.version": frame.data.version,
        }
        const authorized = await mongoose.connection.transaction(
            async (session) => {
                const access = await resolveAccess(effective.realUserId, effective.viewAsHeader, session)
                requirePermissions(access, "campaigns.play")
                if (access.userId !== actor || access.realUserId !== realUserId) throw missing()
                if (!(await CampaignModel.exists(publication).session(session))) return false
                const { campaign, member } = await requireCampaignMember(campaignId, actor, session)
                return (await requireFloor(campaign, member, frame.data.sceneId, session)).sceneId === frame.data.sceneId
            },
            { readConcern: { level: "snapshot" } },
        )
        // O snapshot do Perfix pode anteceder uma republicação já confirmada.
        const current = authorized && (await unchanged(publication, frame.data.sceneId, frame.revision))
        return ok(
            current && pendingPreview(campaignId, frame.data.version, path[1]) === frame
                ? { ...frame.data, items, deliveredAt: Date.now() }
                : null,
            {
                headers: privateHeaders,
            },
        )
    }
    if (result.type === "gesture") {
        const drag = req.headers.get("X-Gesture")
        if (drag === "reserve" && result.data.items.length) return ok({ ticket: reserveDrag(result.data) }, { headers: privateHeaders })
        if (drag === "start" && result.data.items.length) {
            const session = startDrag(result.data, req.headers.get("X-Reservation") ?? "")
            if (!session) return ok({ drag: null, accepted: false }, { headers: privateHeaders })
            const first = preview(result.data, result.owner, result.recipients, result.revision, result.accessVersion, session)
            if (typeof first === "string") return ok({ drag: session, accepted: false }, { headers: privateHeaders })
            // O registro já é consultável. O aviso não pode bloquear a posse da sessão nem seu cancelamento.
            void first.delivery.catch(() => logger.warn({ campaignId }, "Falha ao avisar sobre a prévia inicial do arrasto"))
            return ok({ drag: session, accepted: true }, { headers: privateHeaders })
        }
        if (!drag || !z.uuid().safeParse(drag).success) throw invalid()
        const frame = preview(result.data, result.owner, result.recipients, result.revision, result.accessVersion, drag)
        if (typeof frame === "string") return ok({ synced: false, rejected: frame }, { headers: privateHeaders })
        await frame.delivery
    }
    if (result.type === "write") {
        if (!draft && (!live || !result.moved)) invalidateRooms(campaignId, result.sceneId)
        if (!draft) invalidatePreviews(campaignId, result.sequence, result.sceneId)
        await recordAudit({
            userId: actor,
            entidade: "TokenCena",
            entidadeId: result.sceneId,
            acao: "ATUALIZAR",
            depois: { campaignId, realUserId, action: result.action, ids: result.ids, revision: result.sequence, draft },
        })
        if (draft) await notifyScenes(campaignId, actor)
        if (live && result.moved) return ok({ synced: true, moved: result.moved, revision: result.sequence })
        const synced = await notifyTokens(campaignId, result.privateOnly ? result.owner : undefined, draft, draft ? undefined : result.sceneId)
        return ok(
            { synced, ...(draft ? { sceneRevision: result.sceneRevision } : { revision: result.sequence }) },
            { headers: privateHeaders },
        )
    }
    if (result.type === "repeat" && !draft)
        return ok({ synced: true, revision: result.sequence, repeated: true }, { headers: privateHeaders })
    return ok({ synced: true }, { headers: privateHeaders })
}
import { invalidateRooms } from "@/features/hocuspocus/server/lifecycle"
import { requirePlayable } from "./adventures/playable"
export const tableTokens = route(false),
    draftTokens = route(true)
