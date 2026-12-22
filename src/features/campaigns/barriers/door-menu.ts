import type { Point } from "../maps/geometry"
import type { View } from "../tokens/schema"
import type { Action } from "../table/editor/commands"
import { at, diff, length } from "./geometry"
import { doorCandidates } from "./doors"
import { TOUCH_REACH } from "../table/touch"
import type { DraftCommand, Graph, Portal, Projection } from "./schema"

/** Raio do ícone da porta em pixels de tela, o mesmo do clique e do menu de contexto. */
export const DOOR_ICON_RADIUS = 13

/** Porta cujo ícone está sob o ponteiro. */
export function doorAt(doors: Portal[], p: Point, zoom: number, radius = DOOR_ICON_RADIUS) {
    const away = (d: Portal) => length(diff(at(d, 0.5), p)) * zoom
    return doors.filter((d) => away(d) <= radius).sort((a, b) => (radius > DOOR_ICON_RADIUS ? away(a) - away(b) : 0))[0]
}

/** Porta sob o dedo: o ícone exato vence; a área maior nunca toma o toque de um token. */
export function touchDoor(doors: Portal[], p: Point, zoom: number, occupied?: (p: Point) => boolean) {
    return doorAt(doors, p, zoom) ?? (occupied?.(p) ? undefined : doorAt(doors, p, zoom, TOUCH_REACH))
}

export type DoorChange = "open" | "close" | "lock" | "unlock" | "secret"

/** Grafo com a alteração do mestre em uma porta. Trancar também fecha, como no painel de propriedades. */
export function doorChange(g: Graph, id: string, change: DoorChange): Graph {
    const next = structuredClone(g),
        d = next.doors.find((o) => o.id === id)
    if (!d) return next
    if (change === "open") d.open = true
    else if (change === "close") d.open = false
    else if (change === "lock") Object.assign(d, { locked: true, open: false })
    else if (change === "unlock") d.locked = false
    else d.secret = !d.secret
    return next
}

/** Tokens do participante que alcançam a porta, com os selecionados primeiro. */
export function doorOperators(items: View[], enabled: boolean, door: Portal, size: number, selection: View[]) {
    const selected = (t: View) => Number(selection.some((s) => s.id === t.id))
    return doorCandidates(items, enabled, door, size).tokens.sort((a, b) => selected(b) - selected(a))
}

export type DoorMenu = {
    door: Portal
    view: Projection
    items: View[]
    selection: View[]
    size: number
    owner: boolean
    /** Mestre em "Ver como": a sala recusa comandos. */
    observing?: boolean
    send: (cmd: DraftCommand) => void
}

/**
 * Token em nome do qual o mestre age no menu da porta, só para a auditoria. Sai da seleção que o menu
 * preserva (o botão direito volta à ferramenta Selecionar), com a regra de `nextActing`: um único token
 * selecionado age; nenhum ou vários voltam a "mestre". Não lê `room.acting`, que só se alinha num efeito
 * posterior à troca de ferramenta.
 */
export function doorActing(selection: View[]) {
    return selection.length === 1 ? selection[0].id : undefined
}

/** Ações da porta no menu de contexto da mesa, por papel e estado (DND-119). */
export function doorActions({ door, view, items, selection, size, owner, observing, send }: DoorMenu): Action[] {
    if (owner) {
        const as = doorActing(selection)
        const g = view.graph,
            d = g?.doors.find((o) => o.id === door.id)
        if (!g || !d) return []
        const action = (label: string, change: DoorChange): Action => ({
            label,
            run: () => send({ action: "replace", stamp: view.stamp, graph: doorChange(g, d.id, change), ...(as ? { as } : {}) }),
        })
        const out: Action[] = []
        if (d.open) out.push(action("Fechar", "close"))
        else if (!d.locked) out.push(action("Abrir", "open"))
        out.push(d.locked ? action("Destrancar", "unlock") : action("Trancar", "lock"))
        out.push(action(d.secret ? "Revelar" : "Tornar secreta", "secret"))
        return out
    }
    const label = door.open ? "Fechar" : "Abrir",
        unavailable = (reason: string): Action[] => [{ label, reason }]
    if (observing) return unavailable("Indisponível em Ver como")
    if (!view.enabled) return unavailable("Interação com portas desligada")
    if (door.locked) return unavailable("Porta trancada")
    if (!items.some((t) => t.canMove && (t.kind === "character" || t.kind === "npc")))
        return unavailable("Nenhum personagem seu pode operar a porta")
    // O servidor manda em `reach` quem alcança a porta sem outra parede no caminho; sem ele, só a distância.
    const tokens = doorOperators(items, view.enabled, door, size, selection).filter((t) => !door.reach || door.reach.includes(t.id))
    if (!tokens.length) return unavailable("Nenhum personagem perto da porta")
    const operate = (t: View) => () =>
        send({
            action: "operate",
            stamp: view.stamp,
            door: door.id,
            revision: door.revision,
            token: { id: t.id, revision: t.revision },
            open: !door.open,
        })
    if (tokens.length === 1) return [{ label, run: operate(tokens[0]) }]
    return [{ label, children: tokens.map((t) => ({ label: t.name, run: operate(t) })) }]
}
