import mongoose, { type ClientSession } from "mongoose"
import { createHash, randomUUID } from "node:crypto"
import { MemberModel } from "../models"
import { MapPlaybacks } from "../models/map-playback"
import { sceneBarriers } from "./barrier-scenes"
import { requestDistribution } from "./cast/distribution/request"
import { currentCast } from "./cast/sync"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute, DomainError } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { withBasePath } from "@/lib/base-path"
import { recordAudit } from "@/lib/db"
import { CAMPAIGNS_PLAY_PERMISSION } from "../constants"
import { Scenes, SceneOperations } from "../models/scenes"
import { Barriers } from "../models/barriers"
import { Maps, MapVersions, MapAssets } from "../models/maps"
import { entering } from "../scenes/publish"
import { objectId, sceneInput, type BrokenScene, type Scene, type SceneInput } from "../scenes/schema"
import { floorAt, floorsOf, type Floor } from "./floors/access"
import { detachScene } from "./floors/places"
import { FloorSeats, Places } from "../models/floors"
import { missing, requireCampaignOwner, requireReadingOwner } from "./access"
import { requireExposed } from "./exposure"
import { snapshot, videoOf } from "./maps"
import { privateHeaders } from "./table"
import { notifyScenes } from "./table-realtime"
import { clearTokenGestures } from "./token-realtime"
import { sceneTokens } from "./token-scenes"
import { activationMeter, liveSceneMeter } from "./attempt-meter"
import { campaignFailure, countCampaign, firstOutcome, measureCampaign } from "./telemetry"
import { readiness } from "./scene-readiness"
import { applyPending, closeTable, discardPending, putOnTable, requireSettledMap, sceneOnTable } from "./scene-table"
import { announceScene, announceShift } from "./scene-notice"
import { sceneDrawings } from "./drawing-scenes"
import { clearTools } from "./tool-realtime"

const conflict = () => new DomainError(409, "A cena ou a mesa mudou. Confira a versão atual antes de tentar novamente.", "SCENE_CONFLICT")
const invalid = () => new DomainError(400, "Confira os dados da cena.")

async function library(campaignId: string, actor: string, target?: string) {
    // Uma leitura consistente inclusive quando outra aba publica ou exclui durante a listagem.
    const data = await mongoose.connection.transaction(
        async (session) => {
            const campaign = await requireReadingOwner(campaignId, actor, session)
            const rows = await Scenes.find({
                campaignId,
                ...(target ? { _id: target } : {}),
            })
                .sort({ updatedAt: -1 })
                .session(session)
                .lean()
            const a = campaign.table?.activeScene,
                onTable = floorsOf(campaign)
            const links = [...rows, ...onTable, ...(a ? [a] : [])]
            const maps = await Maps.find({
                campaignId,
                _id: { $in: links.map((r) => r.mapId) },
            })
                .session(session)
                .lean()
            const versions = await MapVersions.find({
                campaignId,
                _id: { $in: links.map((r) => r.mapVersionId) },
            })
                .session(session)
                .lean()
            const assets = await MapAssets.find({
                campaignId,
                state: "ready",
                _id: { $in: versions.map((v) => v.assetId) },
            })
                .session(session)
                .lean()
            const linkOf = ({ mapId, mapVersionId }: Pick<SceneInput, "mapId" | "mapVersionId">) => {
                const map = maps.find((m) => String(m._id) === mapId)
                const v = versions.find((v) => String(v._id) === mapVersionId && v.mapId === mapId)
                const asset = assets.find((a) => String(a._id) === v?.assetId)
                return map && v && asset ? { map, v, asset, base: withBasePath(`/api/campaigns/${campaignId}/maps/${mapId}/versions/${mapVersionId}`) } : null
            }
            const facts = await readiness(
                campaignId,
                rows.map((r) => ({ id: String(r._id), name: r.name, mapId: r.mapId, mapVersionId: r.mapVersionId, calibrated: linkOf(r)?.v.calibrated ?? null })),
                new Map(onTable.map((f) => [f.sceneId, { name: f.name ?? "", mapId: f.mapId, mapVersionId: f.mapVersionId }])),
                (link) => {
                    const found = linkOf(link)
                    return found ? `${found.map.name} · v${found.v.version}` : "Mapa removido"
                },
                session,
            )
            const items = rows.flatMap((r): Scene[] => {
                const link = linkOf(r)
                if (!link) return []
                const { map, v, asset, base } = link
                const id = String(r._id),
                    entry = onTable.find((f) => f.sceneId === id),
                    { pending, missing: problems } = facts.get(id)!
                const shown = entry && (pending?.name || pending?.map) ? linkOf(entry) : null
                return [{
                    id: String(r._id),
                    name: r.name,
                    revision: r.revision,
                    mapId: r.mapId,
                    mapVersionId: r.mapVersionId,
                    mapName: map.name,
                    mapVersion: v.version,
                    grid: r.grid,
                    width: asset.width,
                    height: asset.height,
                    exposure: asset.exposure ?? null,
                    image: base + "/image",
                    thumbnail: base + "/thumbnail",
                    ...videoOf(asset, base + "/video"),
                    state: entry ? (id === a?.sceneId ? "active" : "floor") : problems.length ? "pending" : "ready",
                    ...(entry?.label ? { floor: entry.label } : {}),
                    missing: entry ? problems.filter((problem) => problem.sceneId === id) : problems,
                    pending,
                    live: shown ? { name: entry!.name ?? r.name, mapName: shown.map.name, mapVersion: shown.v.version, thumbnail: shown.base + "/thumbnail" } : null,
                }]
            })
            const current = a && linkOf(a)
            return {
                version: campaign.table?.version ?? 0,
                selection: selectionOf(campaign),
                published: onTable.map((f) => f.sceneId),
                active: a
                    ? {
                          id: a.sceneId,
                          name: a.name,
                          revision: a.sceneRevision,
                          mapName: current?.map.name ?? "Mapa indisponível",
                          mapVersion: current?.v.version ?? 0,
                          thumbnail: withBasePath(`/api/campaigns/${campaignId}/maps/${a.mapId}/versions/${a.mapVersionId}/thumbnail`),
                      }
                    : null,
                items,
                // Uma cena sem mapa não derruba a lista: o mestre escolhe outro mapa para ela.
                broken: rows.filter((r) => !linkOf(r)).map((r): BrokenScene => ({ id: String(r._id), name: r.name, revision: r.revision })),
            }
        },
        { readConcern: { level: "snapshot" } },
    )
    if (target && !data.items.length) throw missing()
    return ok(target ? data.items[0] : data, { headers: privateHeaders })
}

export async function calibrated(campaignId: string, mapId: string, version: string, newLink: boolean, session: ClientSession) {
    const { v } = await snapshot(campaignId, mapId, version, session)
    if (!v.calibrated) throw new DomainError(400, "Confirme a calibração do mapa antes de criar a cena.")
    if (
        newLink &&
        !(await Maps.exists({
            campaignId,
            _id: mapId,
            status: "active",
            currentVersionId: version,
        }).session(session))
    )
        throw new DomainError(409, "O mapa mudou. Selecione novamente uma versão ativa e calibrada.")
    return v.grid
}

/**
 * Cena nova com uma versão salva pelo battlemap recebe as paredes e portas aprovadas daquela versão como preparação
 * privada, na mesma transação (DND-117). Os jogadores só a veem quando o mestre ativar a cena.
 */
async function seedBattlemap(
    campaign: Awaited<ReturnType<typeof requireCampaignOwner>>,
    scene: InstanceType<typeof Scenes>,
    actor: string,
    realUserId: string | undefined,
    session: ClientSession,
) {
    const campaignId = String(campaign._id),
        sceneId = String(scene._id)
    const { savedGeometry } = await import("./battlemaps/geometry")
    const graph = await savedGeometry(campaignId, campaign.ownerId, scene.mapVersionId, session)
    if (!graph) return false
    const member = await MemberModel.findOne({ campaignId, userId: actor, status: "joined", role: "owner" }).select("_id").session(session).lean()
    if (!member) return false
    const { writePrivateBarrier } = await import("./barriers"),
        operation = randomUUID()
    const who = { campaignId, sceneId, actor, realUserId, memberId: String(member._id), version: -1 }
    await writePrivateBarrier({
        campaign,
        scene,
        who,
        cmd: { action: "replace", stamp: "", graph },
        operation,
        signature: createHash("sha256").update(JSON.stringify([who, "battlemap", scene.mapVersionId])).digest("hex"),
        session,
    })
    return true
}

export const sceneRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const { id: actor, realUserId } = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const path = (params as { path?: string[] }).path ?? [],
        [target, suffix] = path
    if (req.method === "POST" && path.length === 1 && target === "dismiss") {
        const question = z.uuid().safeParse(req.headers.get("X-Operation")).data
        if (!question) throw invalid()
        const campaignId = String((await requireReadingOwner(params.id, actor))._id)
        // O reenvio do mesmo aviso é a mesma desistência.
        if (await firstOutcome("expose", campaignId, question)) countCampaign("scene.expose", "cancelled")
        return ok({ dismissed: true }, { headers: privateHeaders })
    }
    if (req.method === "POST" && path.length === 1 && target === "settle") {
        const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
        if (!operation) throw invalid()
        return ok(await settleOperation(params.id, actor, operation), { headers: privateHeaders })
    }
    const reading = req.method === "GET"
    if (path.length > 2 || (path.length && !objectId.safeParse(target).success)) throw missing()
    const campaignId = String((await (reading ? requireReadingOwner : requireCampaignOwner)(params.id, actor))._id)
    if (reading && path.length <= 1) return library(campaignId, actor, target)
    const action =
        req.method === "POST"
            ? !target
                ? "create"
                : suffix
            : path.length === 1
              ? req.method === "PATCH"
                  ? "edit"
                  : req.method === "DELETE"
                    ? "delete"
                    : null
              : null
    if (!action || (suffix && !["duplicate", "activate", "apply", "discard-pending"].includes(suffix))) throw missing()
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
    const revision = Number(req.headers.get("If-Match")),
        expected = req.headers.get("X-Table-Version")
    if (!operation || (target && (!Number.isSafeInteger(revision) || revision < 1))) throw invalid()
    const editing = action === "create" || action === "edit"
    const input = editing ? sceneInput.safeParse(await req.json().catch(() => null)).data : undefined
    if (editing && !input) throw invalid()
    const confirmed = req.headers.get("X-Confirm-Exposure") === "true"
    const publication = req.headers.get("X-Publication")
    const result = await runSceneCommand({ campaignId, actor, realUserId, action, target, revision, expected, selection: req.headers.get("X-Table-Selection"), input, operation, confirmed, publication })
    return ok(
        { id: result.id, revision: result.revision, version: result.version },
        {
            status: result.changed && ["create", "duplicate"].includes(action) ? 201 : 200,
            headers: { ...privateHeaders, "X-Revision": String(result.revision) },
        },
    )
})

export interface SceneCommand {
    campaignId: string
    actor: string
    realUserId?: string
    action: string
    target?: string
    revision: number
    expected: string | null
    /** Seleção da mesa que a tela mostrava ao ativar. `expected` não muda entre andares, e um pedido atrasado desfaria a escolha seguinte. */
    selection?: string | null
    input?: SceneInput
    operation: string
    /** O mestre confirmou que os jogadores podem ver um mapa marcado como "Só mestre" (DND-136). */
    confirmed?: boolean
    /** Andares, versões e marcas que a tela mostrou ao pedir a confirmação. Sem isso, `confirmed` não vale. */
    publication?: string | null
    /** Grava na mesma transação o que depende da cena (DND-140): se falhar, nem a cena fica. A repetição não o chama de novo. */
    within?: (sceneId: string, session: ClientSession) => Promise<void>
    /** Quem chama já mede a tentativa inteira. */
    measured?: boolean
}
const selectionOf = ({ table }: Pick<Awaited<ReturnType<typeof requireCampaignOwner>>, "table">) => table?.selection ?? 0
/** Comando de uma cena, uma vez por `operation`. Usado pela rota e pela preparação do lugar (DND-136). */
export async function runSceneCommand({ campaignId, actor, realUserId, action, target, revision, expected, selection, input, operation, confirmed, publication: seen, within, measured = false }: SceneCommand) {
    const editing = action === "create" || action === "edit",
        resolving = action === "apply" || action === "discard-pending"
    const command = JSON.stringify([actor, realUserId, action, target, revision, expected, input, ...(selection ? [selection] : [])])
    // Editar uma cena guardada não é uma atualização da mesa: só a transação sabe se ela está lá.
    let reaches = resolving
    const measure = action === "activate" ? activationMeter(() => !measured) : liveSceneMeter(() => reaches)
    const attempt = mongoose.connection.transaction(async (session) => {
        const campaign = await requireCampaignOwner(campaignId, actor, session)
        if (action === "activate") requirePlayable(campaign)
        const old = await SceneOperations.findOne({
            campaignId,
            operation,
        }).session(session)
        if (old) {
            if (old.command !== command) throw conflict()
            return {
                changed: false,
                id: old.sceneId,
                revision: old.revision,
                version: old.version,
                repeated: true,
            }
        }
        const prior = campaign.table?.activeScene,
            previous = floorsOf(campaign),
            onTable = previous.some((f) => f.sceneId === target)
        // Ativar a cena que já está ativa não muda nada, mesmo que a mesa tenha avançado desde a leitura.
        const already = action === "activate" && prior?.sceneId === target
        reaches = resolving || (action === "edit" && onTable)
        let seeded = false
        let version = campaign.table?.version ?? 0
        // Mostrar outro andar do lugar que já está na mesa: só muda o inicial, e ninguém é movido.
        const shift = action === "activate" && onTable && !already
        const publish = (action === "activate" && !onTable) || (action === "delete" && prior?.sceneId === target)
        if ((publish || shift || resolving || action === "delete") && String(version) !== expected) throw conflict()
        // Entre andares só a seleção diz se o pedido é antigo; sem ela, não há como saber.
        if (action === "activate" && !already && (shift || selection) && String(selectionOf(campaign)) !== selection) throw conflict()
        if (resolving && !onTable) throw conflict()
        if (action === "edit" && onTable && String(version) !== expected) throw sceneOnTable()
        if (action === "delete" && previous.length > 1 && onTable)
            throw new DomainError(409, "Esta cena é um andar que está na mesa. Ative outra cena antes de excluí-la.", "PLACE_LIVE")
        // Disputa a mesma escrita que remoções, alterações de mapas e arquivamento.
        campaign.revision++
        await campaign.save({ session, timestamps: false })
        const source = target ? await Scenes.findOne({ _id: target, campaignId }).session(session) : null
        if (target && (!source || (!already && source.revision !== revision))) throw conflict()
        const link = input ?? source
        if (!link) throw invalid()
        const { mapId, mapVersionId } = link
        const creating = action === "duplicate" || action === "create"
        const scene = creating ? new Scenes({ campaignId, createdBy: actor, revision: 0 }) : source!
        const id = String(scene._id)
        if (action === "duplicate" && source?.drawingRevision) scene.drawingRevision = 1
        // Um leitor por tentativa da transação, o mesmo para todos os andares do lugar.
        const readCast = currentCast(campaignId, session)
        const place = action === "activate" ? await Places.findOne({ campaignId, "floors.sceneId": id }).session(session).lean() : null
        const going = publish && action === "activate" ? entering(id, place, previous.map((f) => f.sceneId)) : []
        if (target && !already && !shift && !resolving) {
            await sceneTokens(campaignId, target, action, id, campaign.revision, session, false, readCast)
            await sceneBarriers({ campaignId, sceneId: target }, action, id, session, campaign.revision)
            await sceneDrawings(campaignId, target, action, id, session)
        }
        if (action === "delete" && target) await retire({ campaignId, sceneId: target }, session, true)
        if (publish) await closeTable(campaignId, action === "delete" ? [] : previous, version, actor, session)
        if (action === "delete") await detachScene(campaignId, id, session)
        if (action === "delete") await (await import("./exploration")).forget({ campaignId, sceneId: id }, session)
        if (action === "delete") await MapPlaybacks.deleteMany({ campaignId, sceneId: id }, { session })
        let moved = false,
            remapped = false
        const before = floorAt(campaign, id)?.name
        if (action === "delete") await scene.deleteOne({ session })
        else if (resolving) {
            if (action === "apply") await calibrated(campaignId, mapId, mapVersionId, false, session)
            else await discardPending(campaign, scene, session, readCast)
            scene.set({ updatedBy: actor, revision: scene.revision + 1 })
            if (action === "apply") {
                moved = await applyPending(campaign, scene, actor, { confirmed, publication: seen }, session, readCast)
                await (await import("./exploration")).exploreFloors(campaign, session)
            }
            await scene.save({ session })
            await campaign.save({ session, timestamps: false })
        } else if (!already && !shift) {
            const newLink = !!input && (source?.mapVersionId !== mapVersionId || source.mapId !== mapId)
            remapped = action === "edit" && newLink
            if (action === "edit" && onTable) await requireSettledMap(campaign, scene, session)
            else if (action === "edit" && newLink && (await Barriers.exists({ campaignId, sceneId: id, baseMap: { $exists: true } }).session(session)))
                throw new DomainError(
                    409,
                    "Antes de trocar o mapa ou a versão, descarte o rascunho em Paredes e portas ou ative a cena com a preparação atual.",
                    "SCENE_MAP_PENDING",
                )
            const grid = await calibrated(campaignId, mapId, mapVersionId, newLink, session)
            if (editing || creating) {
                scene.set({
                    mapId,
                    mapVersionId,
                    grid,
                    name: input?.name ?? `Cópia de ${link.name}`.slice(0, 120),
                    updatedBy: actor,
                    revision: scene.revision + 1,
                })
                await scene.save({ session })
            }
            if (action === "create") seeded = await seedBattlemap(campaign, scene, actor, realUserId, session)
            if (action === "edit" && onTable) {
                moved = await putOnTable(campaign, scene, actor, { confirmed, publication: seen }, session)
                if (moved) await (await import("./exploration")).exploreFloors(campaign, session)
                await campaign.save({ session, timestamps: false })
            }
        }
        if (publish) {
            version++
            const publication = (s: Pick<typeof scene, "revision" | "name" | "mapId" | "mapVersionId" | "grid">, sceneId: string) => {
                const last = previous.find((f) => f.sceneId === sceneId)
                return {
                    sceneId,
                    sceneRevision: s.revision,
                    name: s.name,
                    mapId: s.mapId,
                    mapVersionId: s.mapVersionId,
                    grid: s.grid,
                    imageRevision: last?.mapVersionId === s.mapVersionId ? last.imageRevision : version,
                }
            }
            // Ativar um andar leva o lugar inteiro. Se o lugar já está na mesa, só o andar novo entra, e os outros ficam como estão.
            const floors: Floor[] = []
            const present = (sceneId: string) => previous.find((f) => f.sceneId === sceneId)
            if (place && place.floors.length > 1)
                for (const { sceneId, name, elevation } of place.floors) {
                    const kept = present(sceneId)
                    if (kept) {
                        floors.push({ ...entryOf(kept), label: name, elevation, skipped: 0 })
                        continue
                    }
                    if (!going.includes(sceneId)) continue
                    const row = sceneId === id ? scene : await Scenes.findOne({ _id: sceneId, campaignId }).session(session)
                    if (!row) throw missing()
                    if (sceneId !== id) {
                        await sceneTokens(campaignId, sceneId, "activate", sceneId, campaign.revision, session, false, readCast)
                        await sceneBarriers({ campaignId, sceneId }, "activate", sceneId, session, campaign.revision)
                    }
                    const grid = await calibrated(campaignId, row.mapId, row.mapVersionId, false, session)
                    floors.push({ ...publication({ ...row.toObject(), grid: row.grid ?? grid }, sceneId), label: name, elevation, skipped: 0 })
                }
            if (action === "activate")
                await requireExposed(
                    campaignId,
                    going.map((sceneId) => ({ sceneId, mapVersionId: floors.find((f) => f.sceneId === sceneId)?.mapVersionId ?? scene.mapVersionId })),
                    { confirmed, publication: seen },
                    session,
                )
            campaign.set("table", {
                version,
                selection: selectionOf(campaign) + 1,
                publishedAt: new Date(),
                publishedBy: actor,
                activeScene: action === "delete" ? null : publication(scene, id),
                ...(floors.length > 1 ? { placeId: String(place!._id), unit: place!.unit, floors } : {}),
            })
            await campaign.save({ session })
            // O mestre vai para o andar que ativou. Os jogadores continuam onde estão os personagens deles.
            if (floors.length > 1) await seatOwner(campaign, id, session)
            await (await import("./exploration")).exploreFloors(campaign, session)
        }
        let seat: string | undefined
        if (shift) {
            campaign.set("table.activeScene", entryOf(floorAt(campaign, id)!))
            campaign.set("table.selection", selectionOf(campaign) + 1)
            await campaign.save({ session })
            seat = await seatOwner(campaign, id, session)
        }
        await within?.(id, session)
        await new SceneOperations({
            campaignId,
            operation,
            command,
            sceneId: id,
            revision: scene.revision,
            version: campaign.table?.version ?? 0,
        }).save({ session })
        return {
            changed: !already,
            id,
            revision: scene.revision,
            version: campaign.table?.version ?? 0,
            publish: publish || moved,
            seeded,
            seat,
            shift,
            // A cena na mesa mudou sem trocar de mapa: a sala relê o que está em jogo, sem fechar.
            live: !moved && ((action === "edit" && onTable) || action === "apply"),
            remapped,
            renamed: before !== undefined && before !== floorAt(campaign, id)?.name,
        }
    })
    const settled = () => measure(attempt, (value) => "repeated" in value)
    const result = await (action === "activate" && !measured ? measureCampaign("scene.activate", settled, { skip: (value) => "repeated" in value, ignore: (error) => activationCounted(campaignId, operation, error) }) : settled())
    // O mestre confirmou que o mapa "Só mestre" vai para a mesa. Desistir da pergunta chega por `dismiss`.
    if (action === "activate" && confirmed && !("repeated" in result)) countCampaign("scene.expose", "ok")
    const created = result.changed && ["create", "duplicate"].includes(action)
    if (result.changed) {
        if ("publish" in result && result.publish) {
            clearTokenGestures(campaignId, result.version)
            clearTools(campaignId, result.version)
        }
        await recordAudit({
            userId: actor,
            entidade: "CenaCampanha",
            entidadeId: result.id,
            acao: created ? "CRIAR" : action === "delete" ? "EXCLUIR" : "ATUALIZAR",
            depois: {
                campaignId,
                action,
                revision: result.revision,
                version: result.version,
                realUserId,
                ...("seeded" in result && result.seeded ? { barriers: "battlemap" } : {}),
            },
        })
        await notifyScenes(campaignId, actor, "publish" in result && result.publish ? result.version : undefined)
        if ("shift" in result && result.shift) await announceShift(campaignId, result.seat, result.id)
        if ("live" in result && result.live) await announceScene(campaignId, result.id, result.renamed)
        // O mapa da cena mudou, ou ela saiu: quem estava nela procura lugar de novo.
        if (action === "delete" || ("remapped" in result && result.remapped)) await requestDistribution(campaignId, actor)
    }
    return result
}
/** Comando que não corresponde a nenhum pedido: um que chegue depois com o mesmo identificador é recusado. */
const CANCELLED = "cancelled"
/**
 * O desfecho deste pedido de ativação já foi contado? O cancelamento gravado vale pela recusa que chega depois dele; nos outros casos,
 * conta quem marcar o pedido primeiro.
 */
export async function activationCounted(campaignId: string, operation: string, error: unknown) {
    const cancelled = campaignFailure(error) !== "error" && (await SceneOperations.exists({ campaignId: campaignId.toLowerCase(), operation, command: CANCELLED }).catch(() => null))
    return !!cancelled || !(await firstOutcome("scene", campaignId, operation))
}
/**
 * O desfecho de um pedido que ficou sem resposta (DND-159). Se ele ainda não valeu, o identificador fica inutilizado na mesma escrita:
 * `applied: false` quer dizer que não valeu nem vai valer, mesmo que ainda esteja a caminho.
 */
async function settleOperation(id: string, actor: string, operation: string): Promise<{ applied: boolean }> {
    const { applied, cancelled } = await mongoose.connection.transaction(async (session) => {
        const campaign = await requireReadingOwner(id, actor, session),
            campaignId = String(campaign._id)
        const old = await SceneOperations.findOne({ campaignId, operation }).session(session).lean()
        if (old) return { applied: old.command !== CANCELLED, cancelled: false }
        // Disputa a mesma escrita que o pedido: um dos dois espera o outro.
        campaign.revision++
        await campaign.save({ session, timestamps: false })
        await new SceneOperations({ campaignId, operation, command: CANCELLED, sceneId: CANCELLED, revision: 0, version: campaign.table?.version ?? 0 }).save({ session })
        return { applied: false, cancelled: true }
    })
    if (cancelled && (await firstOutcome("scene", id, operation))) countCampaign("scene.activate", "cancelled")
    return { applied }
}
/** O que identifica a cena na mesa, sem o que é só do andar. */
const entryOf = ({ sceneId, sceneRevision, name, mapId, mapVersionId, grid, imageRevision }: Floor) => ({ sceneId, sceneRevision, name, mapId, mapVersionId, grid, imageRevision })

async function seatOwner(campaign: Awaited<ReturnType<typeof requireCampaignOwner>>, sceneId: string, session: ClientSession) {
    const campaignId = String(campaign._id)
    const owner = await MemberModel.findOne({ campaignId, userId: campaign.ownerId, status: "joined" }).select("_id").session(session).lean()
    if (!owner) return
    await FloorSeats.updateOne({ campaignId, memberId: String(owner._id) }, { $set: { sceneId } }, { session, upsert: true })
    return String(owner._id)
}
import { retire } from "./table-history"
import { requirePlayable } from "./adventures/playable"
