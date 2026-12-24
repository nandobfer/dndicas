import { Types } from "mongoose"
import { isDeepStrictEqual } from "node:util"
import type { Grid } from "../maps/schema"
import { newToken, point, type Command, type Token } from "../tokens/schema"
import { normalizeFraming, resolveTokenOrder, snapTokenPosition, translateTokenGroup } from "../tokens/geometry"
import { add } from "../maps/geometry"
import { clusterPositions } from "../tokens/arrange"
import { GROUP_LIMIT, canGroup, followers, joined, leaders, membersOf, withoutGroup } from "../tokens/groups"
import { exclusion } from "../tokens/visibility"
import { DomainError } from "@/lib/api/route"
import { conflict } from "./token-scenes"
import { forbidden, invalid } from "./preparation"
import type { tokenAccess } from "./token-access"
import type { Change } from "../models/tokens"
const uuid = () => String(new Types.ObjectId())
/** `items`: tokens que quem age pode usar como alvo. `scene`: todos os da cena, para o grupo levar os membros ocultos. */
export function executeCommand(
    cmd: Command,
    items: Map<string, Token>,
    access: Awaited<ReturnType<typeof tokenAccess>>,
    owner: boolean,
    grid: Grid,
    revision: number,
    scene = items,
): Change[] {
    const all = [...items.values()].sort(resolveTokenOrder)
    const order = 1 + Math.max(0, ...all.map((t) => t.order))
    const refs = "targets" in cmd ? cmd.targets : "target" in cmd ? [cmd.target] : []
    const selected = refs.map((ref) => {
        const t = items.get(ref.id)
        if (!t || ref.revision !== t.revision) throw conflict()
        return t
    })
    const inserted = (after: Token) => ({ id: after.id, before: null, after })
    const update = (before: Token, patch: Partial<Omit<Token, "kind">>) => ({ id: before.id, before, after: { ...before, ...patch } })
    const t = selected[0]
    if (cmd.action === "move") {
        const picked = leaders(selected)
        if (picked.some((item) => !access(item).view.canMove)) throw forbidden()
        const moved = translateTokenGroup(picked, grid, cmd.position, cmd.free),
            delta = add(moved[0].position, t.position, -1)
        return [
            ...moved.map((after, i) => update(picked[i], { position: point.parse(after.position) })),
            ...followers(scene.values(), picked).map((item) => ({
                ...update(item, { position: point.parse(add(item.position, delta)) }),
                carried: true,
            })),
        ]
    }
    if (cmd.action === "frame") {
        if (!access(t).view.canFrame) throw forbidden()
        return [update(t, { framing: normalizeFraming(cmd.framing) })]
    }
    if (!owner) throw forbidden()
    switch (cmd.action) {
        case "replaceImage": {
            if (t.kind !== "image" || !access({ ...t, assetId: cmd.assetId }).asset) throw invalid()
            return [
                { id: t.id, before: t, after: { ...t, assetId: cmd.assetId, framing: cmd.framing ? normalizeFraming(cmd.framing) : t.framing } },
            ]
        }
        case "create": {
            const tok = newToken(cmd.origin, uuid(), revision, cmd.position, order),
                link = access(tok)
            if (link.missing || (tok.sight?.member && tok.sight.member !== link.responsible)) throw invalid()
            if (link.asset) tok.size.height = Math.max(0.1, Math.min(100, link.asset.ratio))
            if (tok.kind === "image") tok.framing = normalizeFraming(tok.framing)
            tok.position = snapTokenPosition(grid, cmd.position, tok.size, cmd.free)
            return [inserted(tok)]
        }
        case "place": {
            const present = new Set([...scene.values()].flatMap((item) => (item.kind === "npc" ? [item.npcId] : [])))
            const wanted = [...new Map(cmd.items.map((item) => [item.npcId, item])).values()].filter((item) => !present.has(item.npcId))
            const spots = clusterPositions(wanted.map((item) => item.side), grid, cmd.position)
            return wanted.map(({ npcId, name, side, hidden }, i) => {
                const tok: Token = { ...newToken({ kind: "npc", npcId, name }, uuid(), revision, spots[i]!, order + i), size: { width: side, height: side }, hidden }
                if (access(tok).missing) throw invalid()
                return inserted({ ...tok, position: point.parse(snapTokenPosition(grid, tok.position, tok.size, false)) })
            })
        }
        case "edit":
            return selected.map((item, index) => {
                // A posição pela alça de tamanho segue a mesma trava do movimento; o resto do inspetor vale em token bloqueado.
                if (cmd.patch.position && !access(item).view.canMove) throw forbidden()
                if (cmd.patch.sight) {
                    const { member } = cmd.patch.sight
                    if (item.kind === "npc" ? member && member !== access(item).responsible : item.kind !== "character" || member)
                        throw invalid()
                }
                const next = update(item, cmd.patch)
                if (item.layer !== next.after.layer) next.after.order = order + index
                if (
                    (item.kind === "pseudo" && (!next.after.hidden || next.after.layer !== "master")) ||
                    (item.kind !== "image" && !next.after.circle)
                )
                    throw invalid()
                return next
            })
        case "visibility": {
            const eligible = (item: Token) => !exclusion(item, access(item).missing)
            if (cmd.group) {
                // A revisão dos outros membros não muda quando alguém entra, sai ou troca de camada: confira quem abriu
                // o menu, a composição inteira e, dentro dela, quem é elegível.
                const { from, members } = cmd.group,
                    opener = items.get(from.id)
                if (!opener || opener.revision !== from.revision) throw conflict()
                const current = membersOf(all, opener),
                    wanted = new Set(members),
                    able = current.filter(eligible)
                if (current.length !== wanted.size || !current.every((item) => wanted.has(item.id))) throw conflict()
                if (able.length !== selected.length || !able.every((item) => selected.includes(item))) throw conflict()
            } else if (!selected.every(eligible)) throw invalid()
            return selected.filter((item) => item.hidden !== cmd.hidden).map((item) => update(item, { hidden: cmd.hidden }))
        }
        case "group": {
            const members = joined(all, selected)
            if (!canGroup(selected)) throw invalid()
            if (members.length > GROUP_LIMIT) throw new DomainError(400, `Um grupo pode ter até ${GROUP_LIMIT} tokens.`)
            const groupId = uuid()
            return members.map((item) => update(item, { groupId }))
        }
        case "ungroup":
            return joined(all, selected).flatMap((before) =>
                before.groupId ? [{ id: before.id, before, after: withoutGroup(before) }] : [],
            )
        case "delete": {
            const rest = all.filter((item) => !selected.includes(item))
            // Um grupo não existe com um só membro: o último sobrevivente sai dele na mesma operação.
            const alone = rest.filter(
                (item) => selected.some((s) => s.groupId && s.groupId === item.groupId) && !membersOf(rest, item).length,
            )
            return [
                ...selected.map((before) => ({ id: before.id, before, after: null })),
                ...alone.map((before) => ({ id: before.id, before, after: withoutGroup(before) })),
            ]
        }
        case "duplicate": {
            // Só o grupo copiado inteiro vira outro grupo; a cópia de uma parte fica solta.
            const groups = new Map<string, string>()
            for (const { groupId } of selected)
                if (groupId && !groups.has(groupId)) {
                    const members = membersOf(all, { id: "", groupId })
                    if (members.length && members.every((item) => selected.includes(item))) groups.set(groupId, uuid())
                }
            return selected.map((item, i) => {
                if (access(item).missing) throw invalid()
                const groupId = item.groupId && groups.get(item.groupId)
                return inserted({
                    ...withoutGroup(item),
                    ...(groupId ? { groupId } : {}),
                    id: uuid(),
                    order: order + i,
                    position: { x: item.position.x + grid.size, y: item.position.y + grid.size },
                })
            })
        }
        case "order": {
            const group = all.filter((a) => a.layer === t.layer),
                i = group.indexOf(t),
                d = cmd.direction
            if (d === "front" || d === "back") return [update(t, { order: d === "front" ? order : group[0].order - 1 })]
            const neighbor = group[i + (d === "up" ? 1 : -1)]
            if (neighbor && group.some((item, j) => item.order === group[j - 1]?.order)) {
                const j = group.indexOf(neighbor)
                group[i] = neighbor
                group[j] = t
                return group.flatMap((item, index) => (item.order === index + 1 ? [] : [update(item, { order: index + 1 })]))
            }
            return neighbor ? [update(t, { order: neighbor.order }), update(neighbor, { order: t.order })] : []
        }
        default:
            throw invalid()
    }
}
export function authorizeChanges(changes: Change[], owner: boolean, access: Awaited<ReturnType<typeof tokenAccess>>) {
    if (owner) return
    for (const { before, after, carried } of changes) {
        if (before && after && carried) {
            // O acompanhante pode estar oculto ou travado: só a posição muda.
            if (!isDeepStrictEqual({ ...before, revision: after.revision, position: after.position }, after)) throw forbidden()
            continue
        }
        if (!before || !after || !access(before).public) throw forbidden()
        const { canFrame, canMove } = access(before).view
        const allowed = {
            ...before,
            revision: after.revision,
            position: canMove ? after.position : before.position,
            framing: canFrame ? after.framing : before.framing,
        }
        if (!isDeepStrictEqual(allowed, after)) throw forbidden()
    }
}
