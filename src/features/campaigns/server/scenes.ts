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
import { objectId, sceneInput, type Scene, type SceneInput } from "../scenes/schema"
import { floorsOf } from "./floors/access"
import { detachScene } from "./floors/places"
import { FloorSeats, Places, Transitions } from "../models/floors"
import { missing, requireCampaignOwner, requireReadingOwner } from "./access"
import { requireExposed } from "./exposure"
import { snapshot, videoOf } from "./maps"
import { privateHeaders } from "./table"
import { notifyScenes } from "./table-realtime"
import { clearTokenGestures } from "./token-realtime"
import { sceneTokens } from "./token-scenes"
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
            const a = target ? null : campaign.table?.activeScene
            const links = a ? [...rows, a] : rows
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
            const items = rows.map((r): Scene => {
                const map = maps.find((m) => String(m._id) === r.mapId)
                const v = versions.find((v) => String(v._id) === r.mapVersionId && v.mapId === r.mapId)
                const asset = assets.find((a) => String(a._id) === v?.assetId)
                if (!map || !v || !asset) throw missing()
                const base = withBasePath(`/api/campaigns/${campaignId}/maps/${r.mapId}/versions/${r.mapVersionId}`)
                return {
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
                }
            })
            const publishedMap = a && maps.find((m) => String(m._id) === a.mapId)
            const publishedVersion = a && versions.find((v) => String(v._id) === a.mapVersionId && v.mapId === a.mapId)
            if (a && (!publishedMap || !publishedVersion)) throw missing()
            return {
                version: campaign.table?.version ?? 0,
                published: floorsOf(campaign).map((f) => f.sceneId),
                active:
                    a && publishedMap && publishedVersion
                        ? {
                              id: a.sceneId,
                              name: a.name,
                              revision: a.sceneRevision,
                              mapName: publishedMap.name,
                              mapVersion: publishedVersion.version,
                              thumbnail: withBasePath(`/api/campaigns/${campaignId}/maps/${a.mapId}/versions/${a.mapVersionId}/thumbnail`),
                          }
                        : null,
                items,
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
 * privada, na mesma transação (DND-117). A publicação continua sendo a ativação explícita da cena.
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
    if (path.length > 2 || (path.length && !objectId.safeParse(target).success)) throw missing()
    const reading = req.method === "GET"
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
    if (!action || (suffix && !["duplicate", "activate"].includes(suffix))) throw missing()
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data
    const revision = Number(req.headers.get("If-Match")),
        expected = req.headers.get("X-Table-Version")
    if (!operation || (target && (!Number.isSafeInteger(revision) || revision < 1))) throw invalid()
    const editing = action === "create" || action === "edit"
    const input = editing ? sceneInput.safeParse(await req.json().catch(() => null)).data : undefined
    if (editing && !input) throw invalid()
    const confirmed = req.headers.get("X-Confirm-Exposure") === "true"
    const publication = req.headers.get("X-Publication")
    const result = await runSceneCommand({ campaignId, actor, realUserId, action, target, revision, expected, input, operation, confirmed, publication })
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
    input?: SceneInput
    operation: string
    /** O mestre confirmou que os jogadores podem ver um mapa marcado como "Só mestre" (DND-136). */
    confirmed?: boolean
    /** Andares, versões e marcas que a tela mostrou ao pedir a confirmação. Sem isso, `confirmed` não vale. */
    publication?: string | null
    /** Grava na mesma transação o que depende da cena (DND-140): se falhar, nem a cena fica. A repetição não o chama de novo. */
    within?: (sceneId: string, session: ClientSession) => Promise<void>
}
/** Comando de uma cena, uma vez por `operation`. Usado pela rota e pela preparação do lugar (DND-136). */
export async function runSceneCommand({ campaignId, actor, realUserId, action, target, revision, expected, input, operation, confirmed, publication: seen, within }: SceneCommand) {
    const editing = action === "create" || action === "edit"
    const command = JSON.stringify([actor, realUserId, action, target, revision, expected, input])
    const result = await mongoose.connection.transaction(async (session) => {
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
                publish: false,
            }
        }
        const prior = campaign.table?.activeScene,
            previous = floorsOf(campaign)
        let seeded = false
        let version = campaign.table?.version ?? 0
        const publish = action === "activate" || (action === "delete" && prior?.sceneId === target)
        if ((publish || action === "delete") && String(version) !== expected) throw conflict()
        if (action === "delete" && previous.length > 1 && previous.some((f) => f.sceneId === target))
            throw new DomainError(409, "Esta cena é um andar que está na mesa. Publique outra cena antes de excluí-la.", "PLACE_LIVE")
        // Disputa a mesma escrita que remoções, alterações de mapas e arquivamento.
        campaign.revision++
        await campaign.save({ session, timestamps: false })
        const source = target ? await Scenes.findOne({ _id: target, campaignId }).session(session) : null
        if (target && source?.revision !== revision) throw conflict()
        const link = input ?? source
        if (!link) throw invalid()
        const { mapId, mapVersionId } = link
        const creating = action === "duplicate" || action === "create"
        const scene = creating ? new Scenes({ campaignId, createdBy: actor, revision: 0 }) : source!
        const id = String(scene._id)
        if (action === "duplicate" && source?.drawingRevision) scene.drawingRevision = 1
        // Um leitor por tentativa da transação, o mesmo para todos os andares do lugar.
        const readCast = currentCast(campaignId, session)
        if (target) await sceneTokens(campaignId, target, action, id, campaign.revision, session, previous.some((f) => f.sceneId === target), readCast)
        if (target) await sceneBarriers({ campaignId, sceneId: target }, action, id, session, campaign.revision)
        if (target) await sceneDrawings(campaignId, target, action, id, session)
        if (action === "delete" && target) await retire({ campaignId, sceneId: target }, session, true)
        if (action === "activate") for (const f of previous) await retire({ campaignId, sceneId: f.sceneId, version }, session)
        if (action === "delete") await detachScene(campaignId, id, session)
        if (action === "delete") await (await import("./exploration")).forget({ campaignId, sceneId: id }, session)
        if (action === "delete") await MapPlaybacks.deleteMany({ campaignId, sceneId: id }, { session })
        if (action === "delete") await scene.deleteOne({ session })
        else {
            const newLink = !!input && (source?.mapVersionId !== mapVersionId || source.mapId !== mapId)
            if (action === "edit" && newLink && (await Barriers.exists({ campaignId, sceneId: id, baseMap: { $exists: true } }).session(session)))
                throw new DomainError(
                    409,
                    "Antes de trocar o mapa ou a versão, descarte o rascunho em Paredes e portas ou publique a preparação atual.",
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
            // Ativar um andar publica o lugar inteiro: os demais andares confirmam a própria preparação junto.
            const place = action === "activate" ? await Places.findOne({ campaignId, "floors.sceneId": id }).session(session).lean() : null
            const floors = []
            if (place && place.floors.length > 1)
                for (const { sceneId, name, elevation } of place.floors) {
                    const row = sceneId === id ? scene : await Scenes.findOne({ _id: sceneId, campaignId }).session(session)
                    if (!row) throw missing()
                    if (sceneId !== id) {
                        await sceneTokens(campaignId, sceneId, "activate", sceneId, campaign.revision, session, previous.some((f) => f.sceneId === sceneId), readCast)
                        await sceneBarriers({ campaignId, sceneId }, "activate", sceneId, session, campaign.revision)
                    }
                    const grid = await calibrated(campaignId, row.mapId, row.mapVersionId, false, session)
                    floors.push({ ...publication({ ...row.toObject(), grid: row.grid ?? grid }, sceneId), label: name, elevation, skipped: 0 })
                }
            if (action === "activate") await requireExposed(campaignId, floors.length ? floors : [{ sceneId: id, mapVersionId: scene.mapVersionId }], { confirmed, publication: seen }, session)
            campaign.set("table", {
                version,
                publishedAt: new Date(),
                publishedBy: actor,
                activeScene: action === "delete" ? null : publication(scene, id),
                ...(floors.length ? { placeId: String(place!._id), unit: place!.unit, floors } : {}),
            })
            await campaign.save({ session })
            // O mestre vai para o andar que publicou. Os jogadores continuam onde estão os personagens deles.
            if (floors.length) {
                const owner = await MemberModel.findOne({ campaignId, userId: campaign.ownerId, status: "joined" }).select("_id").session(session).lean()
                if (owner)
                    await FloorSeats.updateOne({ campaignId, memberId: String(owner._id) }, { $set: { sceneId: id } }, { session, upsert: true })
            }
            await Transitions.updateMany(
                { campaignId, status: "pending" },
                { $set: { status: "cancelled", closedBy: actor, closedAt: new Date() } },
                { session },
            )
            await (await import("./exploration")).exploreFloors(campaign, session)
        }
        await within?.(id, session)
        await new SceneOperations({
            campaignId,
            operation,
            command,
            sceneId: id,
            revision: scene.revision,
            version,
        }).save({ session })
        return { changed: true, id, revision: scene.revision, version, publish, seeded }
    })
    const created = result.changed && ["create", "duplicate"].includes(action)
    if (result.changed) {
        if (result.publish) clearTokenGestures(campaignId, result.version)
        if (result.publish) clearTools(campaignId, result.version)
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
        await notifyScenes(campaignId, actor, result.publish ? result.version : undefined)
        // O mapa da cena mudou, ou ela saiu: quem estava nela procura lugar de novo.
        if (action === "update" || action === "delete") await requestDistribution(campaignId, actor)
    }
    return result
}
import { retire } from "./table-history"
import { requirePlayable } from "./adventures/playable"
