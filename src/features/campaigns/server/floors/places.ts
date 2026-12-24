import mongoose, { type ClientSession } from "mongoose"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { ok } from "@/lib/api/responses"
import { DomainError, withRoute } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { CAMPAIGNS_PLAY_PERMISSION } from "../../constants"
import { PASSAGE_LIMIT, passageInput, placeInput, type Passage, type Place } from "../../floors/schema"
import { Passages, Places, type PassageRow, type PlaceRow } from "../../models/floors"
import { Characters } from "../../models/preparation"
import { Scenes } from "../../models/scenes"
import { Tokens } from "../../models/tokens"
import { objectId } from "../../scenes/schema"
import { missing, requireCampaignOwner, requireReadingOwner } from "../access"
import { snapshot } from "../maps"
import { privateHeaders } from "../table"
import { notifyScenes } from "../table-realtime"
import { notifyTokens } from "../token-realtime"
import { notifyFloors } from "./realtime"
import { advance, floorAt, floorsOf, type Floor } from "./access"

type Stored<T> = T & { _id: unknown }
const conflict = () => new DomainError(409, "O lugar mudou. Confira a versão atual antes de tentar novamente.", "PLACE_CONFLICT")
const invalid = (message = "Confira os dados do lugar.") => new DomainError(400, message)

/** O andar como veio do banco, sem o que o Mongoose acrescenta. */
const plain = (floor: Floor & { toObject?: () => Floor }): Floor => floor.toObject?.() ?? floor

/** Personagens com token em mais de um andar do lugar: a troca deles é recusada na chegada. */
async function repeatedIn(campaignId: string, floors: { sceneId: string }[], session: ClientSession | null = null) {
    const rows = await Tokens.find({ campaignId, sceneId: { $in: floors.map((f) => f.sceneId) }, "live.kind": "character" })
        .select("sceneId live")
        .session(session)
        .lean()
    const at = new Map<string, { name: string; scenes: Set<string> }>()
    for (const { sceneId, live } of rows)
        if (live?.kind === "character") {
            const found = at.get(live.characterId) ?? { name: live.name, scenes: new Set() }
            found.scenes.add(sceneId)
            at.set(live.characterId, found)
        }
    const twice = [...at].filter(([, v]) => v.scenes.size > 1)
    const active = twice.length
        ? (await Characters.distinct("_id", { campaignId, active: true, _id: { $in: twice.map(([id]) => id) } }).session(session)).map(String)
        : []
    return twice.filter(([id]) => active.includes(id)).map(([, v]) => v.name)
}
const passageDto = ({ _id, kind, name, mode, direction, locked, secret, a, b, revision }: Stored<PassageRow>): Passage => ({
    id: String(_id),
    kind,
    name,
    mode,
    direction,
    locked,
    secret,
    a: { sceneId: a.sceneId, x: a.x, y: a.y },
    b: { sceneId: b.sceneId, x: b.x, y: b.y },
    revision,
})
async function read(campaignId: string) {
    const places = await Places.find({ campaignId }).sort({ name: 1, _id: 1 }).lean(),
        passages = await Passages.find({ campaignId }).sort({ _id: 1 }).lean()
    return Promise.all(
        (places as Stored<PlaceRow>[]).map(
            async (p): Promise<Place> => ({
                id: String(p._id),
                revision: p.revision,
                name: p.name,
                unit: p.unit,
                floors: p.floors.map(({ sceneId, name, elevation }) => ({ sceneId, name, elevation })),
                passages: (passages as Stored<PassageRow>[]).filter((i) => i.placeId === String(p._id)).map(passageDto),
                repeated: await repeatedIn(campaignId, p.floors),
            }),
        ),
    )
}
/** Retira a cena excluída do lugar dela, com as passagens que levavam a ela. */
export async function detachScene(campaignId: string, sceneId: string, session: ClientSession) {
    const place = await Places.findOne({ campaignId, "floors.sceneId": sceneId }).session(session)
    if (!place) return
    await Passages.deleteMany({ campaignId, $or: [{ "a.sceneId": sceneId }, { "b.sceneId": sceneId }] }, { session })
    if (place.floors.length === 1) return void (await place.deleteOne({ session }))
    place.set(
        "floors",
        place.floors.filter((f) => f.sceneId !== sceneId),
    )
    place.revision++
    await place.save({ session })
}

/** `places`, `places/:id`, `places/:id/passages` e `places/:id/passages/:id`. */
export const placeRoute = withRoute<{ id: string }>(async ({ req, params }) => {
    const { id: actor, realUserId } = await requirePermissionActor(CAMPAIGNS_PLAY_PERMISSION)
    const path = (params as { path?: string[] }).path ?? [],
        [placeId, kind, passageId] = path
    if (path.length > 3 || (kind && kind !== "passages") || [placeId, passageId].some((i) => i && !objectId.safeParse(i).success)) throw missing()
    if (req.method === "GET") {
        if (path.length) throw missing()
        return ok(await read(String((await requireReadingOwner(params.id, actor))._id)), { headers: privateHeaders })
    }
    const target = kind ? passageId : placeId,
        creating = req.method === "POST",
        removing = req.method === "DELETE"
    if (creating === !!target) throw missing()
    const operation = z.uuid().safeParse(req.headers.get("X-Operation")).data,
        revision = Number(req.headers.get("If-Match"))
    if (!operation || (target && (!Number.isSafeInteger(revision) || revision < 1))) throw invalid()
    const body = removing ? undefined : await req.json().catch(() => null)
    const campaignId = String((await requireCampaignOwner(params.id, actor))._id)
    const result = await mongoose.connection.transaction(async (session) => {
        const campaign = await requireCampaignOwner(campaignId, actor, session)
        const place = placeId ? await Places.findOne({ _id: placeId, campaignId }).session(session) : null
        if (placeId && !place) throw missing()
        const published = !!place && campaign.table?.placeId === String(place._id)
        if (kind) {
            const old = await Passages.findOne(creating ? { campaignId, operation } : { _id: passageId, campaignId, placeId }).session(session)
            if (creating && old) return { id: String(old._id), repeated: true }
            if (!creating && old?.revision !== revision) throw conflict()
            const scenes: string[] = old ? [old.a.sceneId, old.b.sceneId] : []
            let id = String(old?._id)
            if (removing) await old!.deleteOne({ session })
            else {
                const input = passageInput.safeParse(body).data
                if (!input) throw invalid("Confira os dados da passagem.")
                for (const end of [input.a, input.b]) {
                    if (!place!.floors.some((f) => f.sceneId === end.sceneId)) throw invalid("A passagem precisa ligar andares deste lugar.")
                    const scene = await Scenes.findOne({ _id: end.sceneId, campaignId }).session(session).lean()
                    if (!scene) throw missing()
                    const { asset } = await snapshot(campaignId, scene.mapId, scene.mapVersionId, session)
                    if (end.x > asset.width || end.y > asset.height) throw invalid("Marque a passagem dentro do mapa.")
                    scenes.push(end.sceneId)
                }
                if (creating && (await Passages.countDocuments({ campaignId, placeId }).session(session)) >= PASSAGE_LIMIT)
                    throw invalid(`Um lugar pode ter até ${PASSAGE_LIMIT} passagens.`)
                const row = old ?? new Passages({ campaignId, placeId, operation, revision: 0 })
                row.set({ ...input, revision: row.revision + 1, updatedBy: actor })
                await row.save({ session })
                id = String(row._id)
            }
            // A passagem de um lugar na mesa vale na hora: os andares ligados por ela releem o que mostram.
            const live = published ? [...new Set(scenes)].filter((s) => floorAt(campaign, s)) : []
            if (live.length) advance(campaign, ...live)
            else campaign.revision++
            await campaign.save({ session, timestamps: false })
            return { id, live }
        }
        if (creating) {
            const old = await Places.findOne({ campaignId, operation }).session(session)
            if (old) return { id: String(old._id), repeated: true }
        } else if (place!.revision !== revision) throw conflict()
        let id = String(place?._id),
            relabelled = false
        if (removing) {
            if (published) throw new DomainError(409, "Este lugar está na mesa. Ative outra cena antes de excluí-lo.", "PLACE_LIVE")
            await Passages.deleteMany({ campaignId, placeId }, { session })
            await place!.deleteOne({ session })
        } else {
            const input = placeInput.safeParse(body).data
            if (!input) throw invalid()
            const ids = input.floors.map((f) => f.sceneId)
            if ((await Scenes.countDocuments({ campaignId, _id: { $in: ids } }).session(session)) !== ids.length) throw missing()
            if (await Places.exists({ campaignId, "floors.sceneId": { $in: ids }, ...(placeId ? { _id: { $ne: placeId } } : {}) }).session(session))
                throw new DomainError(409, "Uma das cenas já é andar de outro lugar.", "PLACE_SCENE")
            const gone = place?.floors.filter((f) => !ids.includes(f.sceneId)).map((f) => f.sceneId) ?? []
            if (published && gone.some((s) => floorAt(campaign, s)))
                throw new DomainError(409, "Este andar está na mesa. Ative outra cena antes de retirá-lo do lugar.", "PLACE_LIVE")
            if (gone.length)
                await Passages.deleteMany({ campaignId, placeId, $or: [{ "a.sceneId": { $in: gone } }, { "b.sceneId": { $in: gone } }] }, { session })
            const row = place ?? new Places({ campaignId, operation, revision: 0 })
            row.set({ ...input, revision: row.revision + 1, updatedBy: actor })
            await row.save({ session })
            id = String(row._id)
            // Nome, ordem e altura dos andares que já estão na mesa valem na hora. Um andar novo só entra quando o mestre o ativar.
            if (published && campaign.table?.floors?.length) {
                const order = new Map(input.floors.map((floor, i) => [floor.sceneId, { ...floor, i }]))
                const floors = floorsOf(campaign).map((floor) => ({ ...plain(floor), label: order.get(floor.sceneId)!.name, elevation: order.get(floor.sceneId)!.elevation }))
                campaign.set("table.floors", floors.sort((a, b) => order.get(a.sceneId)!.i - order.get(b.sceneId)!.i))
                campaign.set("table.unit", input.unit)
                relabelled = true
            }
        }
        // Disputa a mesma escrita que a publicação e a exclusão de cenas.
        campaign.revision++
        await campaign.save({ session, timestamps: false })
        return { id, relabelled }
    })
    if (!("repeated" in result)) {
        await recordAudit({
            userId: actor,
            entidade: kind ? "PassagemCampanha" : "LugarCampanha",
            entidadeId: result.id,
            acao: creating ? "CRIAR" : removing ? "EXCLUIR" : "ATUALIZAR",
            depois: { campaignId, realUserId, ...(kind ? { placeId } : {}) },
        })
        for (const sceneId of result.live ?? []) await notifyTokens(campaignId, undefined, false, sceneId)
        if (result.relabelled) await notifyFloors(campaignId)
        await notifyScenes(campaignId, actor)
    }
    const saved = (await read(campaignId)).find((p) => p.id === (placeId ?? result.id))
    return ok({ id: result.id, place: saved ?? null }, { status: creating ? 201 : 200, headers: privateHeaders })
})
