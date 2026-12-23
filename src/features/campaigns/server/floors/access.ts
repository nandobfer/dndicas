import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { Grid } from "../../maps/schema"
import { CampaignModel, MemberModel } from "../../models"
import { Characters, Npcs } from "../../models/preparation"
import { FloorSeats } from "../../models/floors"
import { Tokens } from "../../models/tokens"
import { visible } from "../../tokens/permissions"
import { missing, type requireCampaignMember } from "../access"

type Access = Awaited<ReturnType<typeof requireCampaignMember>>
type Campaign = Pick<Access["campaign"], "_id" | "ownerId" | "table">
type Member = Pick<Access["member"], "_id" | "role" | "userId">
/** Cena publicada na mesa. `skipped` conta as alterações da campanha que foram só de outros andares. */
export type Floor = {
    sceneId: string
    sceneRevision?: number | null
    name?: string | null
    mapId: string
    mapVersionId: string
    grid: Grid
    imageRevision?: number | null
    label?: string | null
    elevation?: number | null
    skipped?: number | null
}
type Published = Pick<Campaign, "table">

export const FLOOR_CHANGED = "FLOOR_CHANGED"
export const moved = () => new DomainError(409, "Você mudou de andar.", FLOOR_CHANGED)

/** Andares publicados, na ordem do lugar. A mesa de uma cena só tem um. */
export function floorsOf({ table }: Published): Floor[] {
    if (table?.floors?.length) return table.floors as Floor[]
    return table?.activeScene ? [table.activeScene as Floor] : []
}
export const floorAt = (campaign: Published, sceneId: string) => floorsOf(campaign).find((f) => f.sceneId === sceneId)
export const multi = (campaign: Published) => floorsOf(campaign).length > 1

/**
 * Contador do andar: `campaign.revision` sem as alterações que foram só dos outros. Com uma cena só, é a própria
 * revisão da campanha. As alterações comuns (membros, fichas, permissões) contam em todos sem escrita adicional.
 */
export const sequenceOf = (campaign: Published & { revision: number }, sceneId: string) =>
    campaign.revision - (floorAt(campaign, sceneId)?.skipped ?? 0)
/** Registra uma alteração que só existe nestes andares. Quem chama grava a campanha na própria transação. */
export function advance(campaign: Published & { revision: number }, ...sceneIds: string[]) {
    campaign.revision++
    const floors = floorsOf(campaign)
    if (floors.length > 1) for (const f of floors) if (!sceneIds.includes(f.sceneId)) f.skipped = (f.skipped ?? 0) + 1
}

/** Tokens do participante (personagem próprio ou NPC delegado) em cada andar publicado. */
async function presence(campaign: Campaign, memberId: string, session: ClientSession | null) {
    const campaignId = String(campaign._id),
        own = { campaignId, active: true }
    const chars = await Characters.distinct("_id", { ...own, memberId }).session(session)
    const npcs = await Npcs.distinct("_id", { ...own, controllerMemberId: memberId }).session(session)
    const rows = await Tokens.find({
        campaignId,
        sceneId: { $in: floorsOf(campaign).map((f) => f.sceneId) },
        $or: [{ "live.characterId": { $in: chars.map(String) } }, { "live.npcId": { $in: npcs.map(String) } }],
    })
        .select("sceneId live")
        .session(session)
        .lean()
    const found = new Map<string, { hero: boolean; shown: boolean }>()
    for (const { sceneId, live } of rows) {
        if (!live) continue
        const at = found.get(sceneId) ?? { hero: false, shown: false }
        found.set(sceneId, { hero: at.hero || live.kind === "character", shown: at.shown || visible(live) })
    }
    return found
}
/**
 * Andar gravado do participante e os que ele pode abrir. O jogador só abre andares com personagem próprio ou NPC
 * delegado; sem nenhum, fica no inicial. Um token oculto não oferece um andar novo, mas não tira ninguém do atual.
 */
export async function seating(campaign: Campaign, member: Member, session: ClientSession | null = null) {
    const floors = floorsOf(campaign),
        initial = floors.find((f) => f.sceneId === campaign.table?.activeScene?.sceneId) ?? floors[0]
    if (!initial) return
    if (floors.length === 1) return { current: initial, options: floors }
    const campaignId = String(campaign._id),
        memberId = String(member._id)
    const seat = (await FloorSeats.findOne({ campaignId, memberId }).session(session).lean())?.sceneId,
        seated = floors.find((f) => f.sceneId === seat)
    if (member.role === "owner" && member.userId === campaign.ownerId) return { current: seated ?? initial, options: floors }
    const found = await presence(campaign, memberId, session)
    const options = floors.filter((f) => found.get(f.sceneId)?.shown || (f === seated && found.has(f.sceneId)))
    if (!options.length) return { current: initial, options: [initial] }
    if (seated && options.includes(seated)) return { current: seated, options }
    // Sem andar gravado, o inicial tem preferência quando o personagem está nele.
    const heroes = options.filter((f) => found.get(f.sceneId)?.hero),
        pick = heroes.length ? heroes : options
    return { current: pick.find((f) => f === initial) ?? pick[0], options }
}
/**
 * Único ponto que decide de qual andar é um pedido. O cliente informa a cena que está mostrando: se ela não for mais a
 * dele, o pedido é recusado em vez de cair em outro mapa. O mestre pode pedir qualquer andar publicado.
 */
export async function requireFloor(campaign: Campaign, member: Member, wanted?: string | null, session: ClientSession | null = null) {
    const seat = await seating(campaign, member, session)
    if (!seat) throw missing()
    if (!wanted || wanted === seat.current.sceneId) return seat.current
    const found = member.role === "owner" && member.userId === campaign.ownerId && seat.options.find((f) => f.sceneId === wanted)
    if (!found) throw moved()
    return found
}
/** Vínculos que estão no andar, ou `undefined` na mesa de uma cena só, em que todos estão. */
export async function seatedAt(campaign: Campaign, sceneId: string, session: ClientSession | null = null) {
    if (!multi(campaign)) return
    const members = await MemberModel.find({ campaignId: campaign._id, status: "joined" }).select("userId role").session(session).lean()
    const seated: { id: string; userId: string }[] = []
    // Uma transação não aceita consultas em paralelo.
    for (const m of members)
        if ((await seating(campaign, m as unknown as Member, session))?.current.sceneId === sceneId) seated.push({ id: String(m._id), userId: m.userId })
    return seated
}
/** A publicação continua a mesma e nada mudou neste andar desde `sequence`. */
export async function unchanged(filter: Record<string, unknown>, sceneId: string, sequence: number) {
    const row = await CampaignModel.findOne(filter).select("revision table").read("primary").lean()
    return !!row && !!floorAt(row, sceneId) && sequenceOf(row, sceneId) === sequence
}
/** Cena informada pelo cliente: cabeçalho nas chamadas da mesa, `scene` nos endereços de arquivo. */
export function wantedScene(req: Pick<Request, "headers"> & { url?: string }) {
    const header = req.headers.get("X-Scene")
    if (header) return header
    return req.url ? new URL(req.url).searchParams.get("scene") : null
}
