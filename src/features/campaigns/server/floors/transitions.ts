import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { recordAudit } from "@/lib/db"
import { spatialIndex } from "../../barriers/collision"
import { arrive } from "../../floors/arrival"
import type { TransitionInput, TransitionResult } from "../../floors/schema"
import type { Point } from "../../maps/geometry"
import { MemberModel } from "../../models"
import { FloorSeats, Transitions, type TransitionRow } from "../../models/floors"
import { Scenes } from "../../models/scenes"
import { Changes } from "../../models/table-operations"
import { Tokens, type Row } from "../../models/tokens"
import { membersOf, withoutGroup } from "../../tokens/groups"
import type { Token } from "../../tokens/schema"
import { requireCampaignMember } from "../access"
import { readBarrierGeometry } from "../barrier-scenes"
import { markSeen } from "../encounters/seen"
import { exploreActive } from "../exploration"
import { snapshot } from "../maps"
import { retire } from "../table-history"
import { tokenAccess } from "../token-access"
import { projectScene } from "../vision-projection"
import { advance, floorAt, multi, requireFloor, seating, sequenceOf, type Floor } from "./access"
import { floorContext, passageViews } from "./passages"
import { announceMove, notifyFloors } from "./realtime"
import { requirePlayable } from "../adventures/playable"

type Campaign = Awaited<ReturnType<typeof requireCampaignMember>>["campaign"]
type Actor = { id: string; realUserId?: string }
type Ref = { id: string; revision?: number }
type Found = Row & { _id: unknown; live: Token }

const refused = (message: string, code = "PASSAGE_REFUSED") => new DomainError(409, message, code)
const stale = () => refused("A mesa mudou. Confira a posição atual e tente novamente.", "TABLE_STALE")
const quoted = (names: string[]) => names.join(", ")

async function pick(campaignId: string, sceneId: string, refs: Ref[], session: ClientSession) {
    const rows = await Tokens.find({ campaignId, sceneId, id: { $in: refs.map((r) => r.id) } }).session(session).lean()
    return refs.map((ref) => {
        const row = rows.find((r) => r.id === ref.id)
        if (!row?.live || (ref.revision !== undefined && row.live.revision !== ref.revision)) throw stale()
        return row as Found
    })
}
/** Vínculo responsável por cada token: dono do personagem ou controlador do NPC. */
async function responsibles(campaignId: string, tokens: Token[], session: ClientSession) {
    const access = await tokenAccess(campaignId, "", true, tokens, session, "", 0)
    return tokens.map((t) => access(t).responsible)
}

/**
 * Leva os mesmos registros de token para outro andar. PV, condições, controle e iniciativa ficam na ficha e na luta, que
 * não são por cena: nada disso é tocado. Ou todos chegam, ou ninguém se move.
 */
async function carry(campaign: Campaign, rows: Found[], from: Floor, to: Floor, at: Point[], session: ClientSession) {
    const campaignId = String(campaign._id),
        tokens = rows.map((r) => r.live),
        ids = tokens.map((t) => t.id)
    const there = (await Tokens.find({ campaignId, sceneId: to.sceneId }).session(session).lean()).flatMap((r) => (r.live ? [r.live] : []))
    const heroes = new Set(there.flatMap((t) => (t.kind === "character" ? [t.characterId] : [])))
    const twice = tokens.filter((t) => t.kind === "character" && (heroes.has(t.characterId) || !heroes.add(t.characterId)))
    if (twice.length)
        throw refused(`${quoted(twice.map((t) => t.name))} já tem um token no andar de chegada. Remova um deles antes.`, "FLOOR_REPEATED")
    const { asset } = await snapshot(campaignId, to.mapId, to.mapVersionId, session),
        { segments } = await readBarrierGeometry({ campaignId, sceneId: to.sceneId }, session)
    const room = { grid: to.grid, map: { width: asset.width, height: asset.height }, walls: spatialIndex(segments) }
    // Decoração, objetos e fontes de luz não ocupam lugar: só criaturas bloqueiam a chegada.
    const placed: Token[] = [],
        creatures = there.filter((t) => t.layer === "creatures" && t.kind !== "pseudo")
    for (const [i, token] of tokens.entries()) {
        const spot = arrive([token], at[i], { ...room, occupied: [...creatures, ...placed] })
        if (!spot) throw refused("Não há espaço livre na chegada. Abra espaço no outro andar e tente de novo.", "FLOOR_FULL")
        placed.push({ ...withoutGroup(token), position: spot[0] })
    }
    // Quem segue o token é lido antes da mudança, no andar em que cada um está agora.
    const members = await MemberModel.find({ campaignId, status: "joined", role: { $ne: "owner" } }).session(session).lean(),
        owners = await responsibles(campaignId, tokens, session)
    const travelers = []
    for (const m of members) {
        const mine = tokens.filter((_, i) => owners[i] === String(m._id))
        if (!mine.length || (await seating(campaign, m as never, session))?.current.sceneId !== from.sceneId) continue
        travelers.push({ id: String(m._id), userId: m.userId, hero: mine.some((t) => t.kind === "character") })
    }
    advance(campaign, from.sceneId, to.sceneId)
    const departure = sequenceOf(campaign, from.sceneId),
        arrival = sequenceOf(campaign, to.sceneId)
    for (const [i, row] of rows.entries()) {
        const live = { ...placed[i], revision: arrival }
        // A preparação pendente do token viaja com ele, junto da própria base: é a diferença entre as duas que diz o que o
        // mestre alterou nela e o que só mudou na mesa. Lugar e grupo são os da chegada nas três versões.
        const settle = (t: Token) => ({ ...withoutGroup(t), position: live.position })
        // A exclusão pendente perde o sentido no outro andar.
        const draft = row.draft ? { ...settle(row.draft), revision: arrival } : undefined
        const done = await Tokens.updateOne(
            { _id: row._id, sceneId: from.sceneId },
            draft
                ? { $set: { sceneId: to.sceneId, live, base: row.base ? settle(row.base) : null, draft } }
                : { $set: { sceneId: to.sceneId, live }, $unset: { base: 1, draft: 1 } },
            { session },
        )
        if (!done.matchedCount) throw stale()
    }
    await markSeen(campaignId, to.sceneId, ids, session)
    // Um grupo não existe com um só membro: quem sobrou sozinho sai dele na mesma troca.
    const rest = (await Tokens.find({ campaignId, sceneId: from.sceneId }).session(session).lean()).flatMap((r) => (r.live ? [r.live] : []))
    for (const t of rest)
        if (tokens.some((m) => m.groupId && m.groupId === t.groupId) && !membersOf(rest, t).length)
            await Tokens.updateOne(
                { campaignId, sceneId: from.sceneId, id: t.id },
                { $set: { live: { ...withoutGroup(t), revision: departure } } },
                { session },
            )
    // Desfazer na origem não pode trazer de volta um token que está em outro andar.
    const operations = await Changes.distinct("operation", { campaignId, "token.id": { $in: ids } }).session(session)
    if (operations.length)
        for (const { sceneId } of [from, to]) await retire({ campaignId, sceneId, operation: { $in: operations } }, session)
    await Scenes.updateOne({ campaignId, _id: from.sceneId }, { $set: { tokenRevision: departure } }, { session, timestamps: false })
    await Scenes.updateOne({ campaignId, _id: to.sceneId }, { $set: { tokenRevision: arrival } }, { session, timestamps: false })
    await campaign.save({ session, timestamps: false })
    for (const t of travelers) {
        // O pet que vai sozinho não tira o herói do jogador: ele só segue o próprio personagem ou o último token que tinha.
        const left = t.hero ? undefined : (await responsibles(campaignId, rest, session)).includes(t.id)
        if (left) continue
        await FloorSeats.updateOne({ campaignId, memberId: t.id }, { $set: { sceneId: to.sceneId } }, { session, upsert: true })
    }
    for (const floor of [from, to]) await exploreActive(campaignId, floor, session)
    return {
        moved: tokens.map((before) => ({ id: before.id, name: before.name, before })),
        floors: [
            { sceneId: from.sceneId, sequence: departure },
            { sceneId: to.sceneId, sequence: arrival },
        ],
        departure,
        members: travelers.map((t) => t.id),
        users: travelers.map((t) => t.userId),
    }
}
type Carried = Awaited<ReturnType<typeof carry>>

/** Passagem como quem pede a enxerga: a mesma projeção que monta o botão, refeita dentro da transação. */
async function passageFor(campaign: Campaign, floor: Floor, passage: string, viewer: { memberId: string; owner: boolean }, session: ClientSession) {
    const campaignId = String(campaign._id),
        scope = { campaignId, sceneId: floor.sceneId }
    const list = (await Tokens.find(scope).select("live").session(session).lean()).flatMap((r) => (r.live ? [r.live] : []))
    const access = await tokenAccess(campaignId, viewer.memberId, viewer.owner, list, session, "", 0),
        { graph, segments } = await readBarrierGeometry(scope, session),
        vision = projectScene(list, access, graph, floor.grid)(viewer.memberId, viewer.owner),
        context = (await floorContext(campaign, floor.sceneId, session))!
    const items = list.filter((t) => viewer.owner || vision.ids.has(t.id)).map((t) => access(t).view)
    const view = passageViews(context, items, floor.grid.size, segments, viewer.owner ? undefined : vision).find((p) => p.id === passage),
        end = context.ends.find((e) => e.id === passage)
    if (!view || !end || !end.usable) throw refused("Esta passagem não está disponível.")
    if (view.locked && !viewer.owner) throw refused("A passagem está trancada.", "PASSAGE_LOCKED")
    return { view, end }
}

export async function transition(
    id: string,
    { id: actor, realUserId }: Actor,
    { version, accessVersion, sceneId }: { version: number; accessVersion?: string | null; sceneId?: string | null },
    input: TransitionInput,
): Promise<TransitionResult> {
    const signature = JSON.stringify([actor, realUserId, input])
    const run = async (session: ClientSession) => {
        const { campaign, member } = await requireCampaignMember(id, actor, session)
        requirePlayable(campaign)
        const campaignId = String(campaign._id),
            memberId = String(member._id),
            owner = member.role === "owner" && campaign.ownerId === actor
        const finish = async (row: Pick<TransitionRow, "operation" | "status">, extra: { repeated?: boolean; carried?: Carried; users?: string[] } = {}) => ({
            campaignId,
            result: {
                operation: row.operation,
                status: row.status,
                ...(extra.repeated ? { repeated: true } : {}),
                sceneId: (await seating(campaign, member, session))!.current.sceneId,
            },
            ownerId: campaign.ownerId,
            carried: extra.carried,
            users: extra.users ?? [],
        })
        if (!multi(campaign)) throw stale()
        // A repetição do mesmo pedido devolve o resultado guardado, mesmo que a mesa já tenha seguido adiante.
        const known = await Transitions.findOne({ campaignId, operation: input.operation }).session(session).lean()
        if (known) {
            if (known.signature !== signature) throw stale()
            return finish(known, { repeated: true })
        }
        if (campaign.table!.version !== version || (accessVersion && String(campaign.accessVersion) !== accessVersion)) throw stale()
        const record = (data: Partial<TransitionRow>) =>
            new Transitions({ campaignId, version, memberId, actor, realUserId, signature, operation: input.operation, createdAt: new Date(), moved: [], ...data }).save({
                session,
            })

        if (input.action === "cross") {
            const from = await requireFloor(campaign, member, sceneId, session),
                { view, end } = await passageFor(campaign, from, input.passage, { memberId, owner }, session),
                rows = await pick(campaignId, from.sceneId, input.tokens, session)
            if (rows.some((r) => !view.reach.includes(r.live.id))) throw refused("Aproxime o token da passagem para atravessar.", "PASSAGE_FAR")
            const data = {
                passageId: view.id,
                passage: view.name,
                from: from.sceneId,
                to: end.to.sceneId,
                tokens: rows.map(({ live }) => ({ id: live.id, name: live.name })),
            }
            if (view.mode === "request" && !owner) {
                if (await Transitions.exists({ campaignId, memberId, status: "pending", version }).session(session))
                    throw refused("Você já tem um pedido esperando o mestre.", "PASSAGE_PENDING")
                await record({ ...data, status: "pending" })
                return finish({ operation: input.operation, status: "pending" }, { users: [campaign.ownerId, actor] })
            }
            const carried = await carry(campaign, rows, from, end.to, rows.map(() => end.far), session)
            await record({ ...data, status: "done", moved: carried.moved, departure: carried.departure })
            return finish({ operation: input.operation, status: "done" }, { carried, users: [actor] })
        }
        if (input.action === "transfer") {
            if (!owner) throw new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY")
            const from = await requireFloor(campaign, member, sceneId, session),
                to = floorAt(campaign, input.to)
            if (!to || to.sceneId === from.sceneId) throw stale()
            const rows = await pick(campaignId, from.sceneId, input.tokens, session)
            const carried = await carry(
                campaign,
                rows,
                from,
                to,
                rows.map((r) => input.position ?? r.live.position),
                session,
            )
            await record({
                status: "done",
                from: from.sceneId,
                to: to.sceneId,
                tokens: rows.map(({ live }) => ({ id: live.id, name: live.name })),
                moved: carried.moved,
                departure: carried.departure,
            })
            return finish({ operation: input.operation, status: "done" }, { carried })
        }
        const row = await Transitions.findOne({ campaignId, operation: input.target }).session(session)
        if (!row || (!owner && row.memberId !== memberId)) throw refused("Este pedido não existe mais.")
        if (!owner && input.action !== "cancel") throw new DomainError(403, "Somente o mestre pode fazer isso.", "OWNER_ONLY")
        const wanted = { approve: "done", refuse: "refused", cancel: "cancelled", return: "returned" } as const,
            status = wanted[input.action]
        if (row.status === status) return finish(row, { repeated: true })
        if (row.status !== (input.action === "return" ? "done" : "pending")) throw refused("Este pedido já foi respondido.")
        const requester = await MemberModel.findOne({ _id: row.memberId, campaignId, status: "joined" }).session(session)
        let carried: Carried | undefined
        if (input.action === "approve" || input.action === "return") {
            const from = floorAt(campaign, input.action === "approve" ? row.from : row.to),
                to = floorAt(campaign, input.action === "approve" ? row.to : row.from)
            if (row.version !== version || !from || !to) throw refused("A mesa mudou desde este pedido. Recuse e peça de novo.")
            const rows = await pick(campaignId, from.sceneId, row.tokens.map(({ id }) => ({ id })), session)
            if (input.action === "return") {
                carried = await carry(campaign, rows, from, to, rows.map((r) => row.moved.find((m) => m.id === r.id)?.before.position ?? r.live.position), session)
                row.returnDeparture = carried.departure
            } else {
                // Valem as regras de agora para quem pediu, as mesmas de um pedido novo: desde então a passagem pode ter sido
                // trancada ou escondida, e o personagem pode ter se afastado ou mudado de dono.
                if (!requester || !row.passageId) throw refused("Esta passagem não está mais disponível.")
                const { view, end } = await passageFor(campaign, from, row.passageId, { memberId: row.memberId, owner: false }, session)
                if (end.to.sceneId !== to.sceneId) throw refused("Esta passagem não está mais disponível.")
                if (rows.some((r) => !view.reach.includes(r.live.id)))
                    throw refused("O personagem não está mais junto da passagem.", "PASSAGE_FAR")
                carried = await carry(campaign, rows, from, to, rows.map(() => end.far), session)
                row.moved = carried.moved
                row.departure = carried.departure
            }
        }
        row.status = status
        row.closedBy = actor
        row.closedAt = new Date()
        await row.save({ session })
        return finish(row, { carried, users: [campaign.ownerId, ...(requester ? [requester.userId] : [])] })
    }
    const attempt = () => mongoose.connection.transaction(run, { readConcern: { level: "snapshot" } })
    // Outro pedido gravado ao mesmo tempo: a nova leitura o encontra e responde com a repetição ou a recusa dele.
    const done = await attempt().catch((err: { code?: unknown }) => {
        if (err.code !== 11000) throw err
        return attempt()
    })
    if (done.result.repeated) return done.result
    const { campaignId, carried } = done
    await recordAudit({
        userId: actor,
        entidade: "AndarCampanha",
        entidadeId: campaignId,
        acao: "ATUALIZAR",
        depois: {
            campaignId,
            realUserId,
            action: input.action,
            operation: done.result.operation,
            status: done.result.status,
            ...(carried ? { tokens: carried.moved.map((t) => t.id), scenes: carried.floors.map((f) => f.sceneId) } : {}),
        },
    })
    const users = [...new Set([...done.users, done.ownerId, ...(carried?.users ?? [])])]
    if (carried) await announceMove(campaignId, { ...carried, users })
    else await notifyFloors(campaignId, users)
    return done.result
}
