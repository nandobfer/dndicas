import { controller } from "@/features/hocuspocus/server/controller"
import { resolveAccess, requirePermissions } from "@/features/perfix/server/access"
import { currentSessionVersion } from "@/features/auth/auth-options"
import { requireActiveCampaign, requireCampaignMember, missing } from "../access"
import { tokenService } from "../tokens"
import { drawingService } from "../drawings"
import { Gestures, packet } from "./gestures"
import type { Board, View } from "../../tokens/schema"
import type { Drawing } from "../../drawings/schema"
import { command } from "../../drawings/schema"
import { move } from "../../tokens/schema"
import { add } from "../../maps/geometry"
import { DomainError } from "@/lib/api/route"
import { ZodError } from "zod"

type Identity = { id: string; realUserId: string; viewAs: string; expires: number; sessionVersion: unknown }
type Scope = { id: string; sceneId: string; version: number; accessVersion: number }
type Peer = { actor: Identity; member: string; owner: boolean; active: boolean; until: number; board: Board; checked: number }
type Position = Pick<View, "id" | "position" | "revision">
async function check(s: Scope, a: Identity) {
    if (a.expires <= Date.now() || (await currentSessionVersion(a.realUserId)) !== (a.sessionVersion ?? 0)) throw missing()
    const access = await resolveAccess(a.realUserId, a.viewAs)
    requirePermissions(access, "campaigns.play")
    const { campaign, member } = await requireCampaignMember(s.id, a.id)
    requireActiveCampaign(campaign.status)
    if (
        access.userId !== a.id ||
        campaign.table?.version !== s.version ||
        campaign.table.activeScene?.sceneId !== s.sceneId ||
        campaign.accessVersion !== s.accessVersion
    )
        throw missing()
    return { member: String(member._id), owner: campaign.ownerId === a.id && member.role === "owner", revision: campaign.revision }
}
async function execute(s: Scope, a: Identity, kind: "tokens" | "drawings", operation?: string, cmd?: unknown) {
    const params = { id: s.id, path: operation ? ["commands"] : [] }
    const req = {
        url: "",
        method: operation ? "POST" : "GET",
        json: async () => cmd,
        headers: new Headers({
            "If-Match": String(s.version),
            "X-Access-Version": String(s.accessVersion),
            ...(operation ? { "X-Operation": operation } : {}),
        }),
    }
    const response = await (kind === "tokens" ? tokenService(false, params, req, a, true) : drawingService(params, req, a, true))
    return (await response.json()).data
}
export function allowedPositions(board: Board, items: Position[]) {
    return items.filter((i) => board.items.some((t) => t.id === i.id))
}
async function open(s: Scope, first: Identity, remove: () => void) {
    const peers = new Map<string, Peer>(),
        gestures = new Gestures()
    let closed = false,
        timer: ReturnType<typeof setInterval> | undefined,
        idle = Date.now(),
        pending = 0,
        chain = Promise.resolve(),
        bytes = 0
    const link = await controller(
        s.id,
        (event) => {
            if (closed) return
            if (pending > 256) {
                link.revoke(event.id)
                return
            }
            pending++
            chain = chain
                .then(() => handle(event))
                .catch(() => link.close())
                .finally(() => {
                    pending--
                })
        },
        () => {
            closed = true
            clearInterval(timer)
            remove()
        },
    )
    const drawings = link.doc.getMap<Drawing>("drawings"),
        meta = link.doc.getMap("metadata")
    link.doc.on("update", (update: Uint8Array) => {
        bytes += update.length
        if (bytes > 12 * 1024 * 1024) link.close()
    })
    const valid = (p: Peer) => p.active && Date.now() < Math.min(p.actor.expires, p.checked + 10000)
    function roster() {
        const members = Array.from(peers)
            .filter(([, p]) => valid(p))
            .map(([id, p]) => ({ id, member: p.member }))
        for (const { id } of members) link.send(id, { type: "roster", members })
    }
    function drop(id: string) {
        peers.delete(id)
        gestures.orders.delete(id)
        link.revoke(id)
        roster()
    }
    async function verify(p: Peer) {
        const current = await check(s, p.actor)
        if (current.member !== p.member || current.owner !== p.owner) throw missing()
        p.checked = Date.now()
    }
    async function handle({ type, id, payload }: { type: string; id: string; payload: string }) {
        const p = peers.get(id)
        if (!p) return
        if (type === "leave") return drop(id)
        if (type === "join") {
            try {
                await verify(p)
                p.board = await execute(s, p.actor, "tokens")
                p.active = true
                // O quadro completo pode ultrapassar o limite stateless. A fila da sala
                // mantém os lotes contíguos até a entrega da última parte.
                const { items, ...header } = p.board
                let batch: View[] = [],
                    size = 0
                for (const item of items) {
                    const length = Buffer.byteLength(JSON.stringify(item))
                    if (size + length > 24000 && batch.length) {
                        link.send(id, { type: "boardPart", part: batch })
                        batch = []
                        size = 0
                    }
                    batch.push(item)
                    size += length
                }
                link.send(id, { type: "board", board: { ...header, items: batch } })
                roster()
            } catch {
                drop(id)
            }
            return
        }
        if (type !== "message" || !valid(p) || Buffer.byteLength(payload) > 65536) return
        if (!gestures.allowed(p.member)) return drop(id)
        let parsed: unknown
        try {
            parsed = JSON.parse(payload)
        } catch {
            return drop(id)
        }
        const m = packet.safeParse(parsed).data
        if (!m) return drop(id)
        if (m.type === "command") {
            const { operation, kind } = m
            const finishing = kind === "drawings" && m.finish && gestures.accept(p.member, id, m.finish.session, m.finish.sequence, true)
            const notifyPreview = (type: "finishing" | "discard") => {
                if (!finishing) return
                for (const [peer, q] of peers)
                    if (valid(q) && q.member !== p.member)
                        link.send(peer, { type, member: p.member, operation, session: m.finish?.session })
            }
            notifyPreview("finishing")
            try {
                await verify(p)
                if (closed || !valid(p) || peers.get(id) !== p) return notifyPreview("discard")
                const cmd = kind === "tokens" ? move.parse(m.cmd) : command.parse(m.cmd)
                const result = await execute(s, p.actor, kind, operation, cmd)
                if (closed) return
                if (result.repeated) {
                    notifyPreview("discard")
                    link.send(id, { type: "ack", operation, result: { revision: result.revision, synced: true } })
                    return
                }
                if (kind === "tokens") {
                    if (!result.moved) return link.close()
                    for (const [peer, q] of peers) {
                        if (!valid(q)) continue
                        const items = allowedPositions(q.board, result.moved)
                        if (!items.length) continue
                        for (const item of items)
                            Object.assign(
                                q.board.items.find((i) => i.id === item.id)!,
                                item,
                            )
                        link.send(peer, {
                            type: "move",
                            items,
                            member: p.member,
                            revision: result.revision,
                            operation: p.member === q.member ? operation : undefined,
                        })
                    }
                } else {
                    if (result.revision !== Number(meta.get("revision")) + 1) return link.close()
                    link.doc.transact(() => {
                        if (result.item) drawings.set(result.item.id, result.item)
                        else if (cmd.action === "delete") drawings.delete(cmd.id)
                        else if (cmd.action === "clear")
                            for (const [key, d] of drawings) if (cmd.all || d.author === p.member) drawings.delete(key)
                        meta.set("revision", result.revision)
                        meta.set("operation", operation)
                    })
                    await link.flush()
                }
                link.send(id, { type: "ack", operation, result: { revision: result.revision, item: result.item, synced: true } })
            } catch (error) {
                notifyPreview("discard")
                // Em falhas de infraestrutura o commit pode já ter ocorrido.
                // A reconexão consulta o UUID antes de tentar novamente.
                if (error instanceof DomainError || error instanceof ZodError) link.send(id, { type: "refused", operation })
                else link.close()
            }
            return
        }
        if (m.type === "reserve") {
            try {
                await verify(p)
            } catch {
                return drop(id)
            }
            if (closed || peers.get(id) !== p) return
            const session = gestures.reserve(p.member, id, m.requestId, m.order)
            if (session) link.send(id, { type: "reserved", requestId: m.requestId, session })
            return
        }
        const pulse = m.type === "frame" && "kind" in m.value && ["focus", "ping"].includes(m.value.kind)
        if (!gestures.accept(p.member, id, m.session, m.sequence, m.type === "cancel" || pulse)) return
        const value = m.type === "frame" ? m.value : null
        let moved: Position[] | undefined
        if (value && "action" in value) {
            const group = value.targets.map((ref) => p.board.items.find((i) => i.id === ref.id && i.canMove && i.revision === ref.revision))
            if (group.some((i) => !i)) return
            const delta = add(value.position, group[0]!.position, -1)
            moved = group.map((i) => ({ id: i!.id, revision: i!.revision, position: add(i!.position, delta) }))
        } else if (value && ((value.kind === "focus" && !p.owner) || (value.kind === "preview" && value.shape.text))) return
        for (const [peer, q] of peers) {
            if (!valid(q) || q.member === p.member) continue
            const items = moved && allowedPositions(q.board, moved)
            if (items && !items.length) continue
            link.send(peer, {
                type: "frame",
                member: p.member,
                session: m.session,
                sequence: m.sequence,
                items,
                visual: moved ? undefined : value,
            })
        }
    }
    try {
        const start = await check(s, first)
        const board = await execute(s, first, "drawings")
        for (const d of board.items) drawings.set(d.id, d)
        meta.set("version", s.version)
        meta.set("revision", board.revision)
        await link.flush()
        if ((await check(s, first)).revision !== start.revision || closed) throw missing()
    } catch (e) {
        link.close()
        throw e
    }
    timer = setInterval(() => {
        if (peers.size) idle = Date.now()
        if (Date.now() - idle > 35000) link.close()
        for (const [id, p] of peers) {
            if (p.actor.expires <= Date.now() || (!p.active && p.until <= Date.now()) || Date.now() - p.checked >= 10000) drop(id)
            else if (Date.now() - p.checked >= 5000) void verify(p).catch(() => drop(id))
        }
    }, 1000)
    return async (a: Identity, clientId: number, cursor: boolean) => {
        const current = await check(s, a)
        const board = await execute(s, a, "tokens")
        if (closed || peers.size >= 128) throw missing()
        const g = await link.grant(clientId, cursor)
        if (closed || peers.size >= 128 || a.expires <= Date.now()) {
            link.revoke(g.id)
            throw missing()
        }
        peers.set(g.id, { ...current, actor: a, board, active: false, checked: Date.now(), until: g.until })
        return g
    }
}
const globalRooms = globalThis as typeof globalThis & { __campaignRooms?: Map<string, ReturnType<typeof open>> }
const rooms = (globalRooms.__campaignRooms ??= new Map<string, ReturnType<typeof open>>())
export async function admit(s: Scope, a: Identity, clientId: number, cursor: boolean) {
    await check(s, a)
    const key = JSON.stringify(s)
    let room = rooms.get(key)
    if (!room) {
        if (rooms.size >= 64) throw missing()
        const remove = () => {
            if (rooms.get(key) === room) rooms.delete(key)
        }
        room = open(s, a, remove).catch((e) => {
            remove()
            throw e
        })
        rooms.set(key, room)
    }
    return (await room)(a, clientId, cursor)
}
