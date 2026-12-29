import mongoose from "mongoose"
import { applyBarriers, blockedPrefix, checkMovement, intendedPath } from "./barrier-commands"
import { MOVE_BLOCKED } from "../barriers/blocked"
import { loadBarriers, projectBarriers } from "./barrier-scenes"
import { readVision, knownDoor, visibleShape } from "./vision-projection"
import { createHash } from "node:crypto"
import { isDeepStrictEqual as same } from "node:util"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { invalidateRooms } from "@/features/hocuspocus/server/lifecycle"
import { recordAudit } from "@/lib/db"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { Changes, TableOps, type DrawingChange } from "../models/table-operations"
import { Tokens, TokenOps, type Change } from "../models/tokens"
import { Drawings, DrawingOps } from "../models/drawings"
import { Scenes } from "../models/scenes"
import { edit, type Edit, type Ref } from "../table/editor/schema"
import { newToken, point, type Token } from "../tokens/schema"
import { shape, type Drawing } from "../drawings/schema"
import { canEdit } from "../drawings/permissions"
import { add, type Point } from "../maps/geometry"
import { visible } from "../tokens/permissions"
import { missing, requireCampaignMember } from "./access"
import { markSeen } from "./encounters/seen"
import { invalid, forbidden } from "./preparation"
import { advance, requireFloor, sequenceOf } from "./floors/access"
import { shareTable } from "./floors/hub"
import { floorContext } from "./floors/passages"
import { privateHeaders } from "./table"
import { conflict } from "./token-scenes"
import { reverse } from "./token-history"
import { drawingFields, tokenFields, reverseDrawing, tableStack, retire } from "./table-history"
import { executeCommand, authorizeChanges } from "./token-commands"
import { drawingChanges } from "./drawing-commands"
import { resolveActing } from "./acting"
import { tokenAccess } from "./token-access"
import { visibilityMeter } from "./token-metrics"
import { SYNC_REASON_HEADER, syncReason } from "../telemetry-catalog"
import { countCommand, countRecovery, firstOutcome, measureCampaign, measureResend, tableSignal } from "./telemetry"
import { liveSceneMeter } from "./attempt-meter"
import { reservedTokens } from "./encounters/reserved"
import { invalidatePreviews, publishTokens } from "./token-realtime"
import { notify } from "./tool-realtime"
import { roomScene, type RoomScene } from "./realtime/vision-scene"
import { requirePlayable } from "./adventures/playable"

export const commands = withRoute<{ id: string }>(({ params, req }) =>
    measureResend(req, params.id, async () => {
        const actor = await requirePermissionActor("campaigns.play")
        const input = edit.safeParse(await req.json().catch(() => null)).data
        if (!input || !req.headers.has("X-Access-Version") || Buffer.byteLength(JSON.stringify(input)) > 1_000_000) throw invalid()
        return commitTable(params.id, req.headers, actor, input)
    }),
)

export async function commitTable(
    id: string,
    headers: Headers,
    { id: actor, realUserId }: { id: string; realUserId?: string },
    input: Edit,
    live = false,
    capture?: (scene: RoomScene) => void,
) {
    const operation = z.uuid().safeParse(headers.get("X-Operation")).data
    if (!operation) throw invalid()
    const campaignId = String((await requireCampaignMember(id, actor)).campaign._id)
    const { kind, cmd } = input
    const accessVersion = headers.get("X-Access-Version")
    // Paredes, luz e elenco são preparação da cena em jogo. Mover um token ou abrir uma porta é jogar, e não entra nessa conta.
    const preparing = (kind === "barriers" && cmd.action !== "operate") || kind === "vision" || (kind === "tokens" && cmd.action === "place")
    const measure = preparing ? liveSceneMeter() : visibilityMeter(kind === "tokens" ? cmd : undefined)
    const attempt = mongoose.connection
        .transaction(
            async (session) => {
                const { campaign, member } = await requireCampaignMember(campaignId, actor, session)
                requirePlayable(campaign)
                const version = campaign.table?.version
                if (!version) throw missing()
                if (
                    String(version) !== headers.get("If-Match") ||
                    (accessVersion !== null && String(campaign.accessVersion) !== accessVersion)
                )
                    throw conflict()
                const active = await requireFloor(campaign, member, headers.get("X-Scene"), session)
                const { sceneId, grid } = active,
                    owner = member.role === "owner" && campaign.ownerId === actor,
                    memberId = String(member._id)
                const scope = { campaignId, sceneId },
                    who = { ...scope, actor, memberId, realUserId, version },
                    key = { campaignId, operation }
                if (kind === "exploration" && (!owner || accessVersion === null)) throw forbidden()
                const signature = createHash("sha256")
                    .update(JSON.stringify([who, kind, cmd, campaign.accessVersion]))
                    .digest("hex")
                const old = await TableOps.findOne(key).session(session).lean()
                if (old) {
                    if (old.signature !== signature) throw conflict()
                    return { repeat: true as const, revision: old.revision, created: owner ? old.created : [] }
                }
                const legacy = await TokenOps.findOne(key).session(session).lean()
                if (legacy) {
                    if (
                        kind !== "tokens" ||
                        legacy.command !==
                            JSON.stringify([
                                actor,
                                realUserId,
                                false,
                                undefined,
                                String(version),
                                cmd,
                                ...(accessVersion ? [accessVersion] : []),
                            ])
                    )
                        throw conflict()
                    return { repeat: true as const, revision: legacy.sequence, created: [] }
                }
                const previous = await DrawingOps.findOne(key).session(session).lean()
                if (previous) {
                    if (
                        kind !== "drawings" ||
                        previous.signature !==
                            createHash("sha256")
                                .update(JSON.stringify([actor, realUserId, scope, version, cmd, ...(accessVersion ? [accessVersion] : [])]))
                                .digest("hex")
                    )
                        throw conflict()
                    return { repeat: true as const, revision: previous.revision, created: [] }
                }
                const scene = await Scenes.findOne({ campaignId, _id: sceneId }).session(session)
                if (!scene) throw missing()
                const sequence = sequenceOf(campaign, sceneId) + 1,
                    dr = scene.drawingRevision ?? 0
                const stack = await tableStack(who, session)
                const vision = owner ? null : (await readVision(scope, grid, session))(memberId)
                if (vision && cmd.action === "operate") {
                    const door = projectBarriers((await loadBarriers(scope, session)).live, "", false).doors.find((d) => d.id === cmd.door)
                    if (!door || !knownDoor(vision, door) || !vision.ids.has(cmd.token.id)) throw conflict()
                }
                const reversing = cmd.action === "undo" || cmd.action === "redo"
                const entry = reversing ? stack[cmd.action] : undefined
                if (reversing && entry?.operation !== cmd.operation) throw conflict()
                const deltas = entry ? await Changes.find({ campaignId, operation: entry.operation }).session(session).lean() : []
                // `sceneTokens` só serve para expandir e desfazer grupos com membros que o jogador não vê.
                const tokens = new Map<string, Token>(),
                    sceneTokens = new Map<string, Token>(),
                    drawings = new Map<string, Drawing>()
                const needTokens = entry
                    ? deltas.some((d) => d.token)
                    : kind === "tokens" || (kind === "group" && cmd.targets.some((t) => t.type === "token"))
                if (needTokens)
                    for (const { live: t } of await Tokens.find(scope).select("live").session(session).lean()) {
                        if (!t) continue
                        sceneTokens.set(t.id, t)
                        if (owner || visible(t)) tokens.set(t.id, t)
                    }
                if (entry ? deltas.some((d) => d.drawing) : kind === "group" || kind === "drawings")
                    for (const { _id, author, authorName, shape, revision } of await Drawings.find(scope).session(session).lean())
                        drawings.set(String(_id), { id: String(_id), author, ...(authorName ? { authorName } : {}), shape, revision })
                let tc: Change[] = [],
                    dc: DrawingChange[] = []
                if (needTokens) {
                    const list = [...tokens.values()]
                    if (kind === "tokens" && cmd.action === "create") list.push(newToken(cmd.origin, "", 1, cmd.position, 1))
                    if (kind === "tokens" && cmd.action === "place") {
                        const cast = cmd.items.map(({ npcId, name }) => newToken({ kind: "npc", npcId, name }, "", 1, cmd.position, 1))
                        const reserved = await reservedTokens(campaignId, sceneId, session)
                        // Quem um encontro guarda só entra quando o mestre o inicia ou chama o reforço.
                        if (cast.some((token) => reserved(token, false))) throw conflict()
                        list.push(...cast)
                    }
                    if(kind==='tokens'&&cmd.action==='replaceImage')list.push(newToken({kind:'image',name:'Imagem',assetId:cmd.assetId},'',1,{x:0,y:0},1))
                    for (const d of deltas) if (d.token && !d.token.carried) for (const t of [d.token.before, d.token.after]) if (t) list.push(t)
                    const access = await tokenAccess(campaignId, memberId, owner, list, session, "", version)
                    if (vision) for (const t of list) if (!vision.ids.has(t.id)) tokens.delete(t.id)
                    if (entry)
                        tc = reverse(
                            deltas.flatMap((d) => (d.token ? [d.token] : [])),
                            cmd.action === "undo",
                            tokens,
                            sceneTokens,
                        )
                    else if (kind === "tokens") tc = executeCommand(cmd, tokens, access, owner, grid, sequence, sceneTokens)
                    else if (kind === "group") {
                        const targets = cmd.targets.filter((t) => t.type === "token"),
                            anchor = tokens.get(targets[0].id)
                        if (!anchor) throw conflict()
                        tc = executeCommand(
                            cmd.action === "move"
                                ? { action: "move", targets, position: add(anchor.position, cmd.delta!), free: true }
                                : { action: cmd.action === "delete" ? "delete" : "duplicate", targets },
                            tokens,
                            access,
                            owner,
                            grid,
                            sequence,
                            sceneTokens,
                        )
                        if (cmd.action === "paste")
                            tc.forEach((c, i) => {
                                if (c.after) c.after.position = add(tokens.get(targets[i].id)!.position, cmd.delta!)
                            })
                    }
                    if (entry && tc.some((c) => !c.carried && c.before?.locked && c.after && !same(c.before.position, c.after.position)))
                        throw forbidden()
                    authorizeChanges(tc, owner, access)
                    for (const c of tc)
                        if (c.after) {
                            point.parse(c.after.position)
                            if (entry && !c.carried && access(c.after).missing) throw conflict()
                        }
                }
                let path = entry
                    ? deltas.find((d) => d.path)?.path
                    : cmd.action === "move"
                      ? "position" in cmd
                          ? intendedPath(tc, cmd.position, cmd.path)
                          : cmd.path
                      : undefined
                const stamp = "stamp" in cmd ? cmd.stamp : undefined
                // Deslocamento do grupo encurtado pela colisão, aplicado também aos desenhos da seleção mista.
                let shortened: Point | undefined
                if (!owner && tc.length && (entry || cmd.action === "move")) {
                    const row = await loadBarriers(scope, session),
                        picked = tc.filter((c) => !c.carried)
                    try {
                        checkMovement(row, picked, grid.size, stamp, path, cmd.action === "undo")
                    } catch (error) {
                        // A soltura contra a parede grava o grupo inteiro no último ponto válido do caminho.
                        const cut =
                            !entry && stamp && cmd.action === "move" && error instanceof DomainError && error.code === MOVE_BLOCKED
                                ? blockedPrefix(row, picked, grid.size, path)
                                : undefined
                        if (!cut || (!cut.delta.x && !cut.delta.y)) throw error
                        for (const c of tc) if (c.before && c.after) c.after = { ...c.after, position: add(c.before.position, cut.delta) }
                        // Uma amostra intermediária somada à origem pode sair dos limites do schema: sem ponto gravável, a recusa continua.
                        if (tc.some((c) => c.after && !point.safeParse(c.after.position).success)) throw error
                        path = cut.path
                        shortened = cut.delta
                        checkMovement(row, picked, grid.size, stamp, path)
                    }
                }
                const delta = deltas.find((d) => d.barrier)?.barrier
                const bc =
                    kind === "barriers" || kind === "vision" || delta
                        ? await applyBarriers(
                              scope,
                              session,
                              owner,
                              memberId,
                              grid.size,
                              sequence,
                              kind === "barriers" || kind === "vision" ? cmd : undefined,
                              cmd.action === "undo",
                              delta,
                              stamp,
                          )
                        : undefined
                const operational = cmd.action === "operate" || kind === "exploration"
                // Autoria das ações de porta e paredes: só na auditoria, resolvida aqui a partir do token (DND-119).
                const acting =
                    kind === "barriers" && bc && (cmd.action === "replace" || cmd.action === "operate")
                        ? await resolveActing(
                              scope,
                              { memberId, userId: actor, owner },
                              cmd.action === "operate" ? cmd.token.id : cmd.as,
                              session,
                          )
                        : undefined
                if (entry)
                    dc = deltas.flatMap(({ drawing: d }) =>
                        d ? [reverseDrawing(d, cmd.action === "undo", drawings.get(d.id) ?? null)] : [],
                    )
                else if (kind === "group" || kind === "drawings") {
                    // Desenho novo congela o nome de quem o criou; colar e duplicar usam o nome padrão de quem age.
                    const authorName = ["create", "duplicate", "paste"].includes(cmd.action)
                        ? await resolveActing(
                              scope,
                              { memberId, userId: actor, owner },
                              "as" in cmd && typeof cmd.as === "string" ? cmd.as : undefined,
                              session,
                          )
                        : undefined
                    dc = drawingChanges(
                        shortened && kind === "group" && cmd.action === "move" ? { ...cmd, delta: shortened } : cmd,
                        drawings,
                        memberId,
                        owner,
                        dr,
                        grid.size,
                        authorName,
                    )
                }
                if (drawings.size + dc.reduce((n, d) => n + Number(!!d.after) - Number(!!d.before), 0) > 500)
                    throw new DomainError(400, "Limite de 500 desenhos por cena atingido.")
                for (const c of dc) {
                    if (vision && [c.before, c.after].some((d) => d && !visibleShape(vision, d.shape))) throw conflict()
                    if (!canEdit((c.before ?? c.after)!, memberId, owner)) throw forbidden()
                    if (c.after) shape.parse(c.after.shape)
                }
                tc = tc.filter((c) => !same(c.before, c.after))
                dc = dc.filter((c) => !same(c.before, c.after))
                if (!tc.length && !dc.length && !bc && kind !== "exploration") throw invalid()
                const fields = drawingFields(dc)
                const tokenKeys = tokenFields(tc)
                if (
                    entry &&
                    (fields.length || tokenKeys.length) &&
                    (await TableOps.exists({
                        ...scope,
                        version,
                        sequence: { $gt: entry.sequence },
                        $and: [
                            { $or: [{ drawingFields: { $in: fields } }, { tokenFields: { $in: tokenKeys } }] },
                            { $or: [{ memberId: { $ne: memberId } }, { realUserId: { $ne: realUserId ?? null } }] },
                        ],
                    }).session(session))
                )
                    throw conflict()
                advance(campaign, sceneId)
                await campaign.save({ session, timestamps: false })
                if (tc.length) scene.tokenRevision = sequence
                if (dc.length) scene.drawingRevision = dr + 1
                await scene.save({ session, timestamps: false })
                const created: Ref[] = []
                for (const c of tc) {
                    if (c.after) c.after.revision = sequence
                    if (!c.before) created.push({ type: "token", id: c.id, revision: sequence })
                }
                if (tc.length)
                    await Tokens.bulkWrite(
                        tc.map((c) => ({
                            updateOne: { filter: { ...scope, id: c.id }, update: { $set: { live: c.after } }, upsert: true },
                        })),
                        { session },
                    )
                const shown = tc.flatMap(({ before, after }) => (after?.kind === "npc" && visible(after) && !(before && visible(before)) ? [after.id] : []))
                await markSeen(campaignId, sceneId, shown, session)
                for (const c of dc) {
                    if (c.after) c.after.revision = dr + 1
                    if (!c.before) created.push({ type: "drawing", id: c.id, revision: dr + 1 })
                }
                if (dc.length)
                    await Drawings.bulkWrite(
                        dc.map((c) =>
                            c.after
                                ? {
                                      updateOne: {
                                          filter: { ...scope, _id: c.id },
                                          update: {
                                              $set: {
                                                  shape: c.after.shape,
                                                  author: c.after.author,
                                                  authorName: c.after.authorName,
                                                  revision: dr + 1,
                                              },
                                          },
                                          upsert: true,
                                      },
                                  }
                                : { deleteOne: { filter: { ...scope, _id: c.id } } },
                        ),
                        { session },
                    )
                if (entry)
                    await TableOps.updateOne({ _id: entry._id }, { $set: { state: cmd.action === "undo" ? "redo" : "undo" } }, { session })
                else if (!operational) {
                    const stale = stack.rows
                        .filter((r) => r.state === "redo")
                        .concat(stack.rows.filter((r) => r.state === "undo").slice(49))
                    if (stale.length) await retire({ ...scope, operation: { $in: stale.map((r) => r.operation) } }, session)
                    const header = { ...scope, version, operation }
                    await Changes.insertMany(
                        [
                            ...tc.map((token, i) => ({ ...header, token, path: i === 0 ? path : undefined })),
                            ...dc.map((drawing) => ({ ...header, drawing })),
                            ...(bc ? [{ ...header, barrier: bc }] : []),
                        ],
                        { session, ordered: true },
                    )
                }
                const revision = kind === "drawings" ? dr + 1 : sequence
                await new TableOps({
                    ...who,
                    operation,
                    sequence,
                    signature,
                    kind,
                    revision,
                    created,
                    drawingFields: fields.length ? fields : undefined,
                    tokenFields: tokenKeys.length ? tokenKeys : undefined,
                    state: entry || operational ? "done" : "undo",
                    accessVersion: campaign.accessVersion,
                }).save({ session })
                if (kind === "drawings")
                    await new DrawingOps({
                        ...scope,
                        actor,
                        realUserId,
                        version,
                        operation,
                        signature,
                        revision,
                        accessVersion: campaign.accessVersion,
                    }).save({ session })
                const next = await tableStack(who, session)
                const projection =
                    (tc.length || bc || kind === "exploration") &&
                    (capture || kind === "exploration" || (await loadBarriers(scope, session)).live.ambient?.persistent)
                        ? await roomScene(scope, grid, version, sequence, scene.tokenRevision ?? 0, session, await floorContext(campaign, sceneId, session))
                        : undefined
                const spatial =
                    bc ||
                    tc.some(
                        ({ before, after }) =>
                            !before ||
                            !after ||
                            (["position", "rotation", "sight", "light", "hidden", "layer"] as const).some(
                                (k) => !same(before[k], after[k]),
                            ),
                    )
                if (projection && ((spatial && projection.ambient.persistent) || kind === "exploration")) {
                    const { explore } = await import("./exploration")
                    await explore(scope, active, projection, session, kind === "exploration" ? cmd : undefined)
                }
                return {
                    repeat: false as const,
                    projection,
                    ownerId: campaign.ownerId,
                    barriers: !!bc || kind === "exploration",
                    acting,
                    // Posições de membros ocultos do grupo não saem na resposta ao jogador.
                    shown: owner ? undefined : new Set(tokens.keys()),
                    tc,
                    dc,
                    sceneId,
                    revision,
                    created,
                    tokenRevision: scene.tokenRevision,
                    drawingRevision: scene.drawingRevision,
                    cursor: { sequence, undo: next.undo?.operation, redo: next.redo?.operation },
                }
            },
            { readConcern: { level: "snapshot" } },
        )
        .catch((e) => {
            if (e instanceof z.ZodError) throw invalid()
            throw e
        })
    const transport = live ? "ws" : syncReason(headers.get(SYNC_REASON_HEADER))
    const result = await measureCampaign(tableSignal(kind, cmd.action), () => measure(attempt, (r) => r.repeat), {
        skip: (r) => r.repeat,
        // A recusa não grava a operação: se a resposta se perde, o mesmo pedido volta e é recusado de novo. Conta uma vez,
        // sem esperar o banco: a sala segura os quadros de todos até a recusa sair.
        once: (error) => {
            if (!(error instanceof DomainError)) return undefined
            if (error.code === MOVE_BLOCKED) return firstOutcome("move-blocked", campaignId, operation)
            // Sem a confirmação do banco, a névoa perde a amostra em vez de contar o reenvio de novo.
            return kind === "exploration" ? firstOutcome("explore", campaignId, operation, false) : undefined
        },
    })
    countCommand(transport, result.repeat)
    if (transport === "fallback") await countRecovery({ headers, campaignId, operation }, result.repeat ? "confirmed" : "resent")
    if (result.repeat)
        return ok(
            { operation, revision: result.revision, created: result.created, synced: true, repeated: true },
            { headers: privateHeaders },
        )
    const { tc, dc, cursor, sceneId, revision, created, tokenRevision, drawingRevision } = result
    if (result.projection) capture?.(result.projection)
    // Desenhos vivem no documento da sala, que recomeça; o resto ela relê sem fechar.
    if (!live && dc.length) invalidateRooms(campaignId, sceneId)
    else if (!live) shareTable({ campaignId, kind: "scene", sceneId })
    if (tc.length || result.barriers) invalidatePreviews(campaignId, cursor.sequence, sceneId)
    await recordAudit({
        userId: actor,
        entidade: kind === "exploration" ? "ExploracaoCena" : result.barriers ? "BarreiraCena" : tc.length ? "TokenCena" : "DesenhoCena",
        entidadeId: sceneId,
        acao: "ATUALIZAR",
        depois: {
            campaignId,
            realUserId,
            operation,
            action: cmd.action,
            ...(kind === "exploration" ? { target: cmd.target } : {}),
            ...(result.acting ? { acting: result.acting } : {}),
            revision,
            draft: false,
            ids: tc.map((t) => t.id),
            drawingIds: dc.map((d) => d.id),
        },
    })
    let synced = true
    if (!live && result.barriers) synced = await publishTokens(campaignId, undefined, sceneId)
    if (!live && tc.length)
        synced = await publishTokens(
            campaignId,
            tc.every((c) => [c.before, c.after].every((t) => !t || (!visible(t) && !t.light?.enabled))) ? result.ownerId : undefined,
            sceneId,
        )
    if (!live && dc.length) synced = (await notify(campaignId, undefined, sceneId)) && synced
    const moved =
        cmd.action === "move"
            ? tc.flatMap(({ after: t }) =>
                  t && (!result.shown || result.shown.has(t.id)) ? [{ id: t.id, revision: t.revision, position: t.position }] : [],
              )
            : undefined
    return ok(
        {
            operation,
            revision,
            created,
            cursor,
            tokenRevision,
            drawingRevision,
            synced,
            moved,
            refreshTokens: live && !!tc.length && !moved,
            refreshBarriers: live && result.barriers,
            updates: live ? dc.map(({ id, after }) => ({ id, after })) : undefined,
            item: kind === "drawings" ? (dc[0]?.after ?? undefined) : undefined,
        },
        { headers: privateHeaders },
    )
}
