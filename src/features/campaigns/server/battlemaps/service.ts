import { reconcile } from "../../battlemaps/reconciliation"
import { Types, type ClientSession } from "mongoose"
import { isDeepStrictEqual as same } from "node:util"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { setup, source, edits, apply, brief, isApproved, analyzed, MANUAL_ISSUE, type Draft, type Content } from "../../battlemaps/schema"
import { validate } from "../../battlemaps/validation"
import { fingerprint } from "../../battlemaps/alignment"
import { emptyGraph } from "../../barriers/schema"
import { wallsOf } from "../../barriers/geometry"
import { initialGrid } from "../../maps/schema"
import { Maps, MapVersions } from "../../models/maps"
import { Scenes } from "../../models/scenes"
import { snapshot } from "../maps"
import { missing, requireCampaignOwner } from "../access"
import { floorAt } from "../floors/access"
import { conflict, type Actor } from "../media/access"
import { writePrivateBarrier } from "../barriers"
import { editedGeometry, requireSettledMap, sceneOnTable, writeLiveBarrier } from "../scene-table"
import { calibrated } from "../scenes"
export const invalid = (message = "Confira os dados da preparação.") => new DomainError(400, message)
export async function create(a: Actor, input: unknown, s: ClientSession): Promise<Draft> {
    const value = z.union([source, setup]).safeParse(input).data
    if (!value) throw invalid()
    const id = String(new Types.ObjectId()),
        current: Content = { graph: emptyGraph(), lights: [], issues: [], resolved: [], checked: false, rejected: [] },
        revision = 0
    if ("columns" in value) {
        const { columns, rows, distance, unit } = value,
            size = Math.min(70, Math.floor(8192 / Math.max(columns, rows)), Math.floor(Math.sqrt(32000000 / (columns * rows))))
        return {
            id,
            revision,
            current,
            settings: value,
            grid: { ...initialGrid, size, distance, unit },
            width: size * columns,
            height: size * rows,
            upload: false,
        }
    }
    const { mapId, versionId, sceneId } = value,
        { campaignId } = a
    const map = await Maps.findOne({ _id: mapId, campaignId, status: "active" }).session(s)
    if (!map) throw missing()
    const { v, asset } = await snapshot(campaignId, mapId, versionId, s),
        { width, height } = asset,
        grid = v.grid
    if (!v.calibrated || !grid.enabled) throw invalid("Calibre e ative a grade antes de detectar paredes.")
    current.asset = v.assetId
    const d: Draft = {
        id,
        revision,
        current,
        mapId,
        versionId,
        grid,
        width,
        height,
        upload: true,
        settings: {
            name: map.name,
            description: "",
            style: "",
            columns: width / grid.size,
            rows: height / grid.size,
            distance: grid.distance,
            unit: grid.unit,
        },
    }
    if (sceneId) {
        const scene = await Scenes.findOne({ _id: sceneId, campaignId, mapId, mapVersionId: versionId }).session(s)
        if (!scene) throw missing()
        const { graph, stamp } = await editedGeometry(await requireCampaignOwner(campaignId, a.userId, s), { campaignId, sceneId }, s)
        current.graph = graph
        d.original = current.graph
        d.scene = sceneId
        d.sceneRevision = scene.revision
        d.stamp = stamp
    }
    d.accepted = current
    return d
}
export function edit(d: Draft, input: unknown) {
    const change = edits.safeParse(input).data
    if (!change) throw invalid()
    const old = d.current,
        next: Content = { ...old, ...change }
    delete next.approval
    const problem = validate(d, next)
    if (problem) throw invalid(problem)
    const rejected = new Set([...old.rejected, ...old.issues.filter((i) => change.resolved.includes(i.key)).map((i) => i.key)])
    const lines = wallsOf(change.graph)
    for (const [id, s] of wallsOf(old.graph)) {
        const t = lines.get(id)
        if (!t || fingerprint(s) !== fingerprint(t)) rejected.add(fingerprint(s))
    }
    next.rejected = [...rejected]
    if (old.asset && !same(change.graph, old.graph)) {
        next.stale = true
        // Sem análise visual, a edição manual do upload vira uma pendência a conferir. `checked` continua falso: nenhuma
        // conferência por IA aconteceu (DND-115).
        if (d.upload && !old.checked) {
            next.issues = [
                { key: MANUAL_ISSUE, message: "Confira a geometria editada manualmente.", a: { x: 0, y: 0 }, b: { x: d.width, y: d.height } },
            ]
            next.resolved = []
        }
    }
    d.current = next
    delete d.saved
}
/**
 * Ajusta o pedido sem recomeçar (DND-154): texto, estilo e ambiente. Planta, arte, mapa salvo e cena vinculada continuam como
 * estão; só a próxima geração usa o pedido novo.
 */
export function describe(d: Draft, input: unknown) {
    const change = brief.safeParse(input).data
    if (!change || d.upload) throw invalid()
    const { description, style } = d.settings
    if (d.current.plan) d.planned ??= { description, style }
    d.settings = { ...d.settings, ...change }
}
export function approve(d: Draft) {
    const c = d.current,
        problem = validate(d, c)
    if (problem) throw invalid(problem)
    if (!c.asset && !c.plan) throw invalid("Gere a planta antes de aprovar.")
    // A análise por IA é opcional (DND-115): só as pendências de uma análise já feita precisam de decisão.
    if (c.issues.some((i) => !c.resolved.includes(i.key))) throw invalid("Decida as pendências antes de aprovar.")
    if (c.stale) delete c.stale
    if (c.asset) c.approval = analyzed(c) ? "ai" : "manual"
    d.accepted = c
}
export async function save(d: Draft, { campaignId, userId }: Actor, operation: string, session: ClientSession) {
    const c = d.current
    if (!c.asset || !d.accepted || JSON.stringify(c) !== JSON.stringify(d.accepted) || !isApproved(c)) throw conflict()
    approve(d)
    const map = d.mapId
        ? await Maps.findOne({ _id: d.mapId, campaignId, status: "active" }).session(session)
        : new Maps({ campaignId, operation, createdBy: userId, status: "active", revision: 0, name: d.settings.name })
    if (!map) throw missing()
    if (d.upload) {
        const { v } = await snapshot(campaignId, d.mapId!, d.versionId!, session)
        if (v.assetId !== c.asset) throw conflict()
    } else if (!d.saved) {
        if (d.mapId && map.currentVersionId !== d.versionId) throw conflict()
        map.updatedBy = userId
        map.revision++
        d.mapId = String(map._id)
        const version = await new MapVersions({
            operation,
            command: "battlemap",
            campaignId,
            createdBy: userId,
            mapId: d.mapId,
            assetId: c.asset,
            version: map.revision,
            grid: d.grid,
            calibrated: true,
        }).save({ session })
        d.versionId = map.currentVersionId = String(version._id)
        await map.save({ session })
    }
    d.saved = d.revision + 1
    d.lastSaved = c
    d.savedAt = new Date().toISOString()
}
export async function refreshSceneBase(d: Draft, input: unknown, session: ClientSession, { campaignId, userId }: Actor) {
    const choice = apply.safeParse(input).data
    if (!choice?.sceneId || choice.sceneId !== d.scene || !d.saved) throw invalid()
    const scene = await Scenes.findOne({ campaignId, _id: choice.sceneId }).session(session)
    const { graph, stamp } = await editedGeometry(await requireCampaignOwner(campaignId, userId, session), { campaignId, sceneId: choice.sceneId }, session)
    if (!scene || scene.revision !== choice.revision || stamp !== choice.stamp) throw conflict()
    d.sceneRevision = scene.revision
    d.stamp = stamp
    d.original = graph
}

/** Devolve a cena e, se ela estava na mesa, se o mapa em jogo trocou. */
export async function applyToScene(d: Draft, input: unknown, a: Actor, operation: string, signature: string, session: ClientSession): Promise<{ sceneId: string; live: boolean; moved?: number }> {
    const choice = apply.safeParse(input).data
    if (!choice || !d.saved || !d.mapId || !d.versionId) throw invalid()
    const { campaignId, userId: actor, memberId } = a,
        campaign = await requireCampaignOwner(campaignId, actor, session)
    if (!(await Maps.exists({ campaignId, _id: d.mapId, status: "active" }).session(session))) throw missing()
    const { v } = await snapshot(campaignId, d.mapId, d.versionId, session)
    if (choice.sceneId && choice.sceneId === d.scene && (d.sceneRevision !== choice.revision || d.stamp !== choice.stamp)) throw conflict()
    if (v.assetId !== d.current.asset || validate(d, d.current)) throw conflict()
    const scene = choice.sceneId
        ? await Scenes.findOne({ _id: choice.sceneId, campaignId }).session(session)
        : new Scenes({ campaignId, createdBy: actor, revision: 0, name: choice.name })
    if (!scene) throw missing()
    const sceneId = String(scene._id),
        { graph: before, stamp, onTable } = await editedGeometry(campaign, { campaignId, sceneId }, session)
    // A cena entrou na mesa com a janela aberta: o mestre precisa saber que o grupo verá o resultado na hora.
    if (onTable && !choice.live) throw sceneOnTable()
    if (
        choice.sceneId &&
        (choice.revision !== scene.revision || choice.stamp !== stamp || (!choice.replace && scene.mapVersionId !== d.versionId))
    )
        throw conflict()
    const { graph, conflicts } = reconcile(before, d.current.graph, choice.replace)
    if (conflicts || validate(d, { ...d.current, graph }))
        throw invalid("Há conflitos com a geometria da cena. Revise as paredes antes de aplicar.")
    const maps =
        choice.sceneId && scene.mapVersionId !== d.versionId
            ? {
                  before: { mapId: scene.mapId, mapVersionId: scene.mapVersionId, grid: scene.grid },
                  after: { mapId: d.mapId, mapVersionId: d.versionId, grid: v.grid },
              }
            : undefined
    if (onTable) await requireSettledMap(campaign, scene, session)
    scene.mapId = d.mapId
    scene.mapVersionId = d.versionId
    scene.grid = await calibrated(campaignId, d.mapId, d.versionId, !choice.sceneId || !!maps, session)
    const who = { actor, campaignId, memberId, sceneId }
    let moved: number | undefined
    if (onTable) {
        const written = await writeLiveBarrier({ campaign, scene, who, stamp, graph, operation, signature, session, remap: true, confirmed: choice.confirmed, publication: choice.publication })
        if (written.moved) moved = campaign.table!.version
    } else await writePrivateBarrier({ maps, campaign, scene, who: { ...who, version: -1 }, cmd: { action: "replace", stamp, graph }, operation, signature, session })
    d.scene = sceneId
    d.sceneRevision = scene.revision
    d.stamp = (await editedGeometry(campaign, { campaignId, sceneId }, session)).stamp
    return { sceneId, live: !!floorAt(campaign, sceneId), moved }
}
