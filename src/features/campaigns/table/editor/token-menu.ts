import { Eye, EyeOff, Layers } from "lucide-react"
import { titles } from "../../components/tokens/TokenLayers"
import { resolveTokenOrder } from "../../tokens/geometry"
import { GROUP_LIMIT, canGroup, joined, membersOf } from "../../tokens/groups"
import { TARGET_LIMIT, layers, references, type Command, type View } from "../../tokens/schema"
import { exclusion, excludedText, visibilityLabel, visibilityOf } from "../../tokens/visibility"
import type { Action } from "./commands"

type Patch = Extract<Command, { action: "edit" }>["patch"]
type Scope = Extract<Command, { action: "visibility" }>["scope"]
export type TokenMenu = {
    /** Todos os tokens da cena, na ordem do mapa. */
    items: View[]
    /** Tokens da seleção. */
    tokens: View[]
    /** Quantos desenhos há na mesma seleção. */
    drawings: number
    owner: boolean
    /** "Selecionar sob o ponteiro", quando há mais de um item ali. */
    under?: Action
    /** Ficha e combate do token único. */
    sheet: Action[]
    floors?: { id: string; name: string }[]
    send: (cmd: Command) => void
    inspect: () => void
    select: (tokens: View[]) => void
    transfer?: (tokens: { id: string; revision: number }[], to: string) => void
}
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const hints = (...list: (string | undefined | false)[]) => list.filter(Boolean).join(". ") || undefined
/** Acima do limite do servidor a ação fica desabilitada com o motivo, sem dividir em lotes. */
const limited = (targets: View[], run: () => void): Pick<Action, "run" | "reason"> =>
    targets.length > TARGET_LIMIT ? { reason: `Até ${TARGET_LIMIT} tokens por vez. Reduza a seleção.` } : { run }

/** Estado da seleção no topo do menu, só para o mestre. */
export function tokenMenuTitle(tokens: View[], drawings: number) {
    if (!tokens.length) return undefined
    if (tokens.length === 1 && !drawings) return `${tokens[0].name} · ${visibilityLabel(tokens[0])}`
    const { hidden, shown, eligible, excluded } = visibilityOf(tokens),
        state = !eligible.length ? excludedText(excluded) : [hidden && count(hidden, "oculto", "ocultos"), shown && count(shown, "visível", "visíveis")].filter(Boolean).join(", ")
    return [count(tokens.length + drawings, "selecionado", "selecionados"), state].filter(Boolean).join(" · ")
}
function visibilityActions({ items, tokens, drawings, send }: TokenMenu): Action[] {
    const single = tokens.length === 1 && !drawings,
        [t] = tokens,
        members = single ? membersOf(items, t) : []
    const change = (list: View[], scope: Scope, hidden: boolean, label: string, hint?: string): Action => ({
        label,
        icon: hidden ? EyeOff : Eye,
        hint,
        affects: list.map((item) => item.id),
        ...limited(list, () =>
            send({
                action: "visibility",
                scope,
                hidden,
                targets: references(list),
                // Quem abriu o menu e o grupo inteiro, com os que ficam de fora: o servidor confere os dois.
                ...(scope === "group" ? { group: { from: references([t])[0], members: members.map((item) => item.id) } } : {}),
            }),
        ),
    })
    /** Mostrar e Ocultar de um conjunto; o comando que não mudaria nada não aparece. */
    const both = (list: View[], scope: Scope, name: string, note?: string) => {
        const { eligible, excluded, hidden, shown } = visibilityOf(list),
            hint = hints(excludedText(excluded), note)
        return [
            ...(hidden ? [change(eligible, scope, false, `Mostrar ${name} (${eligible.length})`, hint)] : []),
            ...(shown ? [change(eligible, scope, true, `Ocultar ${name} (${eligible.length})`, hint)] : []),
        ]
    }
    if (!single) return both(tokens, "selection", "selecionados", drawings ? "Desenhos não são afetados" : undefined)
    const group = visibilityOf(members).eligible,
        own = exclusion(t)
            ? []
            : [change([t], "single", !t.hidden, t.hidden ? "Mostrar aos jogadores" : "Ocultar dos jogadores", members.length ? "Só este token" : undefined)]
    return [...own, ...(group.some((item) => item !== t) ? both(members, "group", "grupo") : [])]
}
/** O que a troca de camada muda para os jogadores: `hidden: false` na camada Mestre aparece na hora ao sair dela. */
function layerHint(list: View[], to: View["layer"]) {
    const seen = (t: View, layer: View["layer"]) => !t.hidden && !exclusion({ ...t, layer }),
        revealed = list.filter((t) => !seen(t, t.layer) && seen(t, to)).length,
        gone = list.filter((t) => seen(t, t.layer) && !seen(t, to)).length
    const say = (n: number, one: string, many: string) => (!n ? undefined : list.length === 1 ? one[0].toUpperCase() + one.slice(1) : `${n} ${n === 1 ? one : many}`)
    return hints(
        say(revealed, "ficará visível aos jogadores", "ficarão visíveis aos jogadores"),
        say(gone, "sairá da tela dos jogadores", "sairão da tela dos jogadores"),
    )
}
/** Os alvos seguem a ordem do mapa: o servidor empilha na nova camada nessa mesma ordem. */
function layerActions(tokens: View[], send: TokenMenu["send"], to: readonly View["layer"][]): Action[] {
    const sorted = [...tokens].sort(resolveTokenOrder)
    return to.map((layer) => {
        const moving = sorted.filter((t) => t.layer !== layer)
        return {
            label: titles[layer],
            ...(moving.length
                ? {
                      hint: layerHint(moving, layer),
                      ...limited(moving, () => send({ action: "edit", targets: references(moving), patch: { layer } })),
                  }
                : { reason: tokens.length > 1 ? "Já estão nesta camada" : "Já está nesta camada" }),
        }
    })
}
function editActions(menu: TokenMenu): Action[] {
    const { items, tokens, drawings, floors, send, inspect, transfer } = menu,
        single = tokens.length === 1 && !drawings,
        [t] = tokens,
        targets = references(tokens),
        physical = tokens.filter((item) => item.kind !== "pseudo"),
        hint = drawings ? "Só os tokens" : undefined
    const patch = (list: View[], change: Patch) => limited(list, () => send({ action: "edit", targets: references(list), patch: change }))
    const actions: Action[] = [{ label: single ? "Propriedades" : "Propriedades da seleção", hint, safe: true, ...limited(tokens, inspect) }]
    if (single && t.canFrame) actions.push({ label: "Enquadrar", safe: true, run: inspect })
    const loose = tokens.filter((item) => !item.locked),
        fixed = tokens.filter((item) => item.locked),
        mixed = loose.length && fixed.length
    if (loose.length) actions.push({ label: mixed ? "Bloquear todos" : "Bloquear", hint, ...patch(loose, { locked: true }) })
    if (fixed.length) actions.push({ label: mixed ? "Desbloquear todos" : "Desbloquear", hint, ...patch(fixed, { locked: false }) })
    if (physical.length) {
        const left = physical.length < tokens.length ? excludedText({ pseudo: tokens.length - physical.length }) : undefined
        actions.push({ label: "Alterar camada", hint: hints(left, hint), children: layerActions(physical, send, layers) })
        const plain = physical.filter((item) => !item.flipX),
            flipped = physical.filter((item) => item.flipX)
        if (plain.length)
            actions.push({
                label: flipped.length ? "Espelhar todos horizontalmente" : "Espelhar horizontalmente",
                hint: hints(left, hint),
                ...patch(plain, { flipX: true }),
            })
        if (flipped.length)
            actions.push({ label: plain.length ? "Desfazer todos os espelhamentos" : "Desfazer espelhamento", hint: hints(left, hint), ...patch(flipped, { flipX: false }) })
    }
    if (single)
        actions.push({
            label: "Ordenar",
            children: (["front", "up", "down", "back"] as const).map((direction, i) => ({
                label: ["Para a frente", "Avançar", "Recuar", "Para trás"][i],
                run: () => send({ action: "order", target: targets[0], direction }),
            })),
        })
    if (canGroup(tokens)) {
        const reason = drawings
            ? "Tire os desenhos da seleção para agrupar."
            : joined(items, tokens).length > GROUP_LIMIT
              ? `Um grupo pode ter até ${GROUP_LIMIT} tokens.`
              : undefined
        actions.push({ label: "Agrupar", ...(reason ? { reason } : { run: () => send({ action: "group", targets }) }) })
    }
    if (tokens.some((item) => membersOf(items, item).length))
        actions.push({ label: "Desagrupar", ...limited(tokens, () => send({ action: "ungroup", targets })) })
    if (floors?.length && !drawings)
        actions.push({ label: "Levar para o andar", children: floors.map((f) => ({ label: f.name, ...limited(tokens, () => transfer?.(targets, f.id)) })) })
    return actions
}
/** Ações da seleção com tokens, em seções: visibilidade, alvo, edição, ficha e combate. O jogador não recebe a primeira. */
export function tokenMenu(menu: TokenMenu): Action[] {
    const { items, tokens, drawings, owner, under, sheet, send, inspect, select } = menu,
        target: Action[] = under ? [under] : []
    let visibility: Action[] = [],
        edition: Action[] = tokens.length === 1 && !drawings && tokens[0].canFrame ? [{ label: "Enquadrar", safe: true, run: inspect }] : []
    if (owner) {
        const master = tokens.filter((t) => exclusion(t) === "master"),
            whole = joined(items, tokens)
        visibility = visibilityActions(menu)
        if (master.length)
            visibility.push({
                label: `Tirar da camada Mestre (${master.length})`,
                icon: Layers,
                children: layerActions(
                    master,
                    send,
                    layers.filter((layer) => layer !== "master"),
                ),
            })
        if (whole.length > tokens.length) target.push({ label: "Selecionar grupo", keep: true, run: () => select(whole) })
        edition = editActions(menu)
    }
    return [visibility, target, edition, sheet.map((action) => ({ ...action, safe: true }))].flatMap((section) => section.map((action, i) => (i ? action : { ...action, divide: true })))
}
