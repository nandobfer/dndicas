import type { PlanContent } from "../plan/types"
import { sameRef, refsOf } from "../session-prep/types"
import type { PrepRef } from "../session-prep/schema"
import { broken } from "../session-routes/check"
import type { EditableRoute, RouteKey } from "../session-routes/constants"
import { cluePlaces, clueScenes, cluesOf, fixedBy, pendingExtras, routeScenes, scenePrint, skippedIn } from "../session-routes/effective"
import { emptyRoute, type Route, type RouteClue, type RouteExtra, type RoutePlan, type RouteScene, type RouteScript } from "../session-routes/types"
import { timeOf, type PaceReading, type PaceRow } from "./pacing"
import type { PlayState } from "./types"

/**
 * Adaptar o restante da partida (DND-178): o que dá para tirar, encurtar ou acrescentar daqui em diante, só com o que o mestre já preparou.
 * O que o grupo viveu não muda. Módulo puro: a tela e o servidor fazem a mesma conta.
 */

const MINUTE = 60_000
/** De quantos minutos em diante o Escudo sugere. Estimativa de mesa não é cronômetro. */
export const ADAPT_FROM = { late: 5, spare: 15 } as const

export const ADAPT_TYPES = ["condense", "skip", "restore", "expand", "extra"] as const
export type AdaptType = (typeof ADAPT_TYPES)[number]
export const ADAPT_LABELS: Record<AdaptType, string> = { condense: "Condensar", skip: "Pular", restore: "Devolver", expand: "Ampliar", extra: "Acrescentar" }
const GAINS: ReadonlySet<AdaptType> = new Set<AdaptType>(["condense", "skip"])

export interface AdaptOption {
    /** `tipo:cena`. */
    id: string
    type: AdaptType
    sceneId: string
    title: string
    /** De que caminho preparado ela vem. */
    source: RouteKey
    /** Duração da cena com a mudança; nula sem estimativa, ou quando ela sai. */
    minutes: number | null
    how: string
    transition: string
    /** Por que não dá para usar. */
    blocked: string | null
}
export interface AdaptScene {
    id: string
    title: string
    /** Ainda pode acontecer nesta partida: é onde uma pista pode ficar. */
    open: boolean
}
export interface AdaptClue {
    id: string
    title: string
    important: boolean
    /** Bloqueada no roteiro: não muda de cena. */
    locked: boolean
    /** Onde dá para descobri-la agora. */
    homes: string[]
    /** A cena dela já foi pulada na mesa: vale oferecer outro lugar. */
    stray: boolean
    /** Destinos conhecidos, do preparado num caminho às cenas em que a mesma fonte aparece. */
    known: RouteClue[]
    /** O que o grupo descobre, para quando o mestre escolhe a cena. */
    text: string
}
/** O que a tela recebe. `basis` diz sobre o que a conta foi feita: se mudou, a sugestão venceu. */
export interface AdaptBoard {
    basis: string
    scenes: AdaptScene[]
    options: AdaptOption[]
    clues: AdaptClue[]
}

export interface AdaptInput {
    /** O roteiro que a partida usa, com o caminho dela. */
    script: RouteScript
    route: Route
    /** Os caminhos preparados, e as cenas do Estendido que já viraram cenas do plano. */
    drafts: Record<EditableRoute, RoutePlan>
    added: readonly string[]
    state: Pick<PlayState, "current" | "scenes" | "clues" | "pace">
    content: Pick<PlanContent, "nodes">
    /** Registros mortos, desaparecidos ou destruídos no Diário: não levam mais a uma pista. */
    gone: ReadonlySet<string>
}

/** Cenas em que o grupo já esteve. O relógio não entra: a em jogo conta desde que começou. */
function visited({ current, pace }: AdaptInput["state"]): Set<string> {
    const seen = new Set(pace ? timeOf(pace, pace.track.at(-1)!.at).scenes.keys() : [])
    if (current.sceneId) seen.add(current.sceneId)
    return seen
}
/** Cenas que ainda podem acontecer. */
export function openScenes(script: RouteScript, route: Route, { scenes }: Pick<AdaptInput["state"], "scenes">): Set<string> {
    const out = skippedIn(script, route)
    return new Set(script.scenes.flatMap(({ id }) => (out.has(id) || scenes[id]?.mark ? [] : [id])))
}
/** Em que cenas o caminho deixa descobrir cada pista. */
export function clueHomes(script: RouteScript, route: Route): Map<string, string[]> {
    const places = cluePlaces(script, route)
    const known = new Set(script.scenes.map((scene) => scene.id))
    return new Map(
        cluesOf(script.blocks).map(({ id, sceneId }) => {
            const place = places.get(id)!
            if (place.lost || !place.sceneId) return [id, []]
            return [id, place.ways.length ? [...new Set(place.ways.map((way) => (way.sceneId && known.has(way.sceneId) ? way.sceneId : sceneId)))] : [place.sceneId]]
        }),
    )
}
/** As pistas por descobrir que tinham lugar em `before` e não têm em `after`. */
export const strandedClues = (before: { homes: Map<string, string[]>; open: ReadonlySet<string> }, after: { homes: Map<string, string[]>; open: ReadonlySet<string> }, clues: PlayState["clues"]) =>
    [...before.homes].flatMap(([id, homes]) => (!clues[id]?.found && homes.some((home) => before.open.has(home)) && !after.homes.get(id)?.some((home) => after.open.has(home)) ? [id] : []))

/** As mudanças possíveis agora, na ordem em que devem ser oferecidas. Nada aqui depende do relógio. */
export function adaptBoard(input: AdaptInput): Omit<AdaptBoard, "basis"> {
    const { script, route, drafts, added, state, content, gone } = input
    const seen = visited(state)
    const views = new Map(routeScenes(script, route).map((scene) => [scene.id, scene]))
    const open = openScenes(script, route, state)
    const climax = state.pace?.settings?.climax ?? null
    const last = script.scenes.findLastIndex(({ id }) => seen.has(id) || state.scenes[id]?.mark === "done")
    /** A proposta do caminho para a cena, se foi escrita para o texto que ela tem nesta partida. */
    const rowOf = (key: EditableRoute, id: string) => {
        const scene = script.scenes.find((row) => row.id === id)!
        return drafts[key].scenes.find((row) => row.id === id && (!row.print || row.print === scenePrint(scene, script.blocks))) ?? null
    }
    const shorter = (next: number | null, now: number | null) => next === null || now === null || next < now
    const before = skippedIn(script, route)
    const problem = (id: string) => {
        const [row] = broken(content, new Set([...before, id]), before)
        return row ? `“${row.node.title || "Sem nome"}” depende desta cena.` : null
    }

    const options = script.scenes.flatMap((scene, index): AdaptOption[] => {
        const { id, title } = scene
        if (state.scenes[id]?.mark || seen.has(id)) return []
        const view = views.get(id)!
        const option = (type: AdaptType, source: RouteKey, row: Partial<Pick<RouteScene, "minutes" | "how" | "transition">> = {}): AdaptOption => ({ id: `${type}:${id}`, type, sceneId: id, title, source, minutes: row.minutes || null, how: row.how ?? "", transition: row.transition ?? "", blocked: null })
        if (view.out) return index > last ? [route.added.includes(id) ? option("extra", "extended", { minutes: view.before }) : option("restore", "planned", { minutes: view.before })] : []
        const short = rowOf("essential", id)
        const long = rowOf("extended", id)
        const free = fixedBy(scene, script.blocks) !== "locked"
        const list: AdaptOption[] = []
        if (free && short?.mode === "condense" && view.mode !== "condense" && shorter(short.minutes, view.minutes)) list.push(option("condense", "essential", short))
        const cut = short?.mode === "skip"
        if (free && id !== climax && (cut || !view.required)) list.push({ ...option("skip", cut ? "essential" : "planned", cut ? { transition: short.transition } : {}), blocked: problem(id) })
        if (long?.mode === "expand" && view.mode !== "expand" && shorter(view.minutes, long.minutes)) list.push(option("expand", "extended", long))
        return list
    })
    const at = (extra: RouteExtra) => (extra.after === null ? 0 : script.scenes.findIndex((scene) => scene.id === extra.after) + 1 || script.scenes.length)
    const fresh = pendingExtras(script, { key: "extended", plan: drafts.extended, added }).flatMap((extra): AdaptOption[] =>
        at(extra) > last ? [{ id: `extra:${extra.id}`, type: "extra", sceneId: extra.id, title: extra.title, source: "extended", minutes: extra.minutes || null, how: extra.summary, transition: "", blocked: null }] : [],
    )
    // Antes o que menos mexe na história: encurtar, tirar o opcional e só depois o que o Essencial tira.
    const rank = ({ type, source }: AdaptOption) => ADAPT_TYPES.indexOf(type) * 2 + Number(type === "skip" && source === "essential")
    const all = [...options, ...fresh].map((option, index) => ({ option, index })).sort((a, b) => rank(a.option) - rank(b.option) || a.index - b.index)

    const homes = clueHomes(script, route)
    const dead = (source: PrepRef | null) => source?.type === "entry" && gone.has(source.id)
    const present = (scene: RouteScript["scenes"][number], ref: PrepRef, clueId: string) =>
        (ref.type === "entry" && scene.involved.includes(ref.id)) || script.blocks.some((block) => !block.removed && block.sceneId === scene.id && block.id !== clueId && refsOf(block.content).some((other) => sameRef(other, ref)))
    const clues = cluesOf(script.blocks).flatMap(({ id, sceneId, locked, content: clue }): AdaptClue[] => {
        if (state.clues[id]?.found) return []
        const prepared = (["essential", "extended"] as const).flatMap((key) => drafts[key].clues.filter((row) => row.id === id && !dead(row.source)))
        const sources = clue.ways.flatMap(({ text, source }) => (source && !dead(source) ? script.scenes.flatMap((scene) => (present(scene, source, id) ? [{ id, sceneId: scene.id, text, source }] : [])) : []))
        const mine = homes.get(id)!
        const from = mine.length ? mine : [sceneId]
        const stray = !mine.some((home) => open.has(home)) && from.some((home) => state.scenes[home]?.mark === "skipped")
        return [{ id, title: clue.title, important: clue.important, locked, homes: mine, stray, known: locked ? [] : [...prepared, ...sources], text: clue.reveals || clue.truth || clue.title }]
    })
    return { scenes: script.scenes.map(({ id, title }) => ({ id, title, open: open.has(id) })), options: all.map(({ option }) => option), clues }
}

/* ------------------------------------------------------------------ o que o mestre marcou */

const chosen = ({ options }: Pick<AdaptBoard, "options">, choices: readonly string[]) => options.filter((option) => choices.includes(option.id))
/** Marca ou desmarca. Cada cena tem uma mudança só. */
export function toggleChoice(board: Pick<AdaptBoard, "options">, choices: readonly string[], id: string): string[] {
    if (choices.includes(id)) return choices.filter((other) => other !== id)
    const scene = board.options.find((option) => option.id === id)?.sceneId
    return [...choices.filter((other) => board.options.find((option) => option.id === other)?.sceneId !== scene), id]
}
/** Tudo o que troca o restante da noite por um caminho preparado. O que não dá para usar fica de fora. */
export const switchTo = ({ options }: Pick<AdaptBoard, "options">, key: EditableRoute): string[] =>
    options.flatMap(({ id, type, source, blocked }) => (!blocked && (key === "essential" ? source === "essential" : !GAINS.has(type)) ? [id] : []))

export interface ClueNeed {
    clue: AdaptClue
    /** A escolha tira a pista de onde ela estava: sem outro lugar, não dá para aplicar. */
    must: boolean
    places: { id: string; title: string }[]
    /** O destino que o roteiro já dá. Nulo: o mestre escolhe. */
    suggested: string | null
}
export function clueNeeds(board: Omit<AdaptBoard, "basis">, choices: readonly string[]): ClueNeed[] {
    const picked = chosen(board, choices)
    const cut = new Set(picked.flatMap(({ type, sceneId }) => (type === "skip" ? [sceneId] : [])))
    const back = picked.filter(({ type }) => type === "restore" || type === "extra")
    const places = [...board.scenes.filter(({ id, open }) => (open && !cut.has(id)) || back.some((option) => option.sceneId === id)), ...back.filter(({ sceneId }) => !board.scenes.some(({ id }) => id === sceneId)).map(({ sceneId, title }) => ({ id: sceneId, title }))].map(({ id, title }) => ({ id, title }))
    const here = new Set(places.map((place) => place.id))
    const now = new Set(board.scenes.flatMap(({ id, open }) => (open ? [id] : [])))
    return board.clues.flatMap((clue): ClueNeed[] => {
        if (clue.homes.some((home) => here.has(home))) return []
        const must = clue.homes.some((home) => now.has(home))
        if (!must && !clue.stray) return []
        return [{ clue, must, places: clue.locked ? [] : places, suggested: clue.known.find((row) => here.has(row.sceneId))?.sceneId ?? null }]
    })
}
/** Para onde cada pista vai: a escolha do mestre, se ainda serve, ou o destino que o roteiro já dá. A que só foi pulada na mesa espera ele pedir. */
export const clueTargets = (needs: readonly ClueNeed[], picks: Readonly<Record<string, string>>) =>
    needs.flatMap(({ clue, must, places, suggested }) => {
        const pick = picks[clue.id]
        const sceneId = pick && places.some((place) => place.id === pick) ? pick : must ? suggested : null
        return sceneId ? [{ id: clue.id, sceneId }] : []
    })

export interface AdaptChange {
    choices: string[]
    clues: { id: string; sceneId: string }[]
}
/** O caminho da partida com o que o mestre escolheu, conferido de novo. `extras`: as cenas do Estendido que o plano ainda não tem. */
export function adaptRoute(input: AdaptInput, board: Omit<AdaptBoard, "basis">, { choices, clues }: AdaptChange): { route: Route; extras: RouteExtra[] } | { problem: string } {
    const { script, route, drafts, added, content } = input
    const picked = chosen(board, choices)
    if (picked.length !== new Set(choices).size || new Set(picked.map((option) => option.sceneId)).size !== picked.length) return { problem: "Uma das mudanças escolhidas não existe mais. Confira e tente de novo." }
    if (!picked.length && !clues.length) return { problem: "Escolha ao menos uma mudança." }
    const stuck = picked.find((option) => option.blocked)
    if (stuck) return { problem: `Não dá para pular “${stuck.title}”: ${stuck.blocked}` }

    const needs = clueNeeds(board, choices)
    const targets = new Map(clues.map((row) => [row.id, row.sceneId]))
    for (const { clue, must, places } of needs) {
        const target = targets.get(clue.id)
        if (target ? !places.some((place) => place.id === target) : must) return { problem: clue.locked ? `A pista “${clue.title}” está bloqueada no roteiro e não muda de cena.` : `Escolha onde o grupo ainda pode descobrir “${clue.title}”.` }
    }
    if (clues.some((row) => !needs.some((need) => need.clue.id === row.id))) return { problem: "Uma das pistas não precisa mais mudar de lugar. Confira e tente de novo." }

    const print = (id: string) => {
        const scene = script.scenes.find((row) => row.id === id)
        return scene ? scenePrint(scene, script.blocks) : ""
    }
    const rows = new Map(route.plan?.scenes.map((row) => [row.id, row]))
    for (const { type, sceneId, source, minutes, how, transition } of picked) {
        const mode = type === "restore" || type === "extra" ? "keep" : type
        const own = mode === "condense" || mode === "expand" ? drafts[source as EditableRoute].scenes.find((row) => row.id === sceneId) : undefined
        rows.set(sceneId, own ? { ...own, locked: false } : { id: sceneId, mode, minutes: mode === "keep" ? null : minutes, how: mode === "keep" ? "" : how, transition, locked: false, print: print(sceneId) })
    }
    // Só continua o destino que já valia: com o caminho adaptado, uma linha esquecida passaria a mover a pista.
    const places = cluePlaces(script, route)
    const known = new Set(script.scenes.map((scene) => scene.id))
    const back = new Set(picked.flatMap(({ type, sceneId }) => (type === "restore" ? [sceneId] : [])))
    const original = new Map(cluesOf(script.blocks).map((clue) => [clue.id, clueScenes(clue, known)]))
    const kept = (route.plan?.clues ?? []).filter(({ id }) => places.get(id)?.ways[0]?.id === id && !targets.has(id) && !original.get(id)?.some((home) => back.has(home)))
    const moved = needs.flatMap(({ clue }): RouteClue[] => {
        const sceneId = targets.get(clue.id)
        return sceneId ? [clue.known.find((row) => row.sceneId === sceneId) ?? { id: clue.id, sceneId, text: clue.text, source: null }] : []
    })
    const extras = pendingExtras(script, { key: "extended", plan: drafts.extended, added }).filter((extra) => picked.some((option) => option.sceneId === extra.id))
    const next: Route = { key: route.key, plan: { ...(route.plan ?? emptyRoute()), scenes: [...rows.values()], clues: [...kept, ...moved] }, added: [...new Set([...route.added, ...extras.map((extra) => extra.id)])], adapted: true }
    // Duas saídas que sozinhas não quebram nada podem quebrar juntas.
    const [lost] = broken(content, skippedIn(script, next), skippedIn(script, route))
    if (lost) return { problem: `“${lost.node.title || "Sem nome"}” depende de “${lost.need?.title ?? "algo que saiu"}”, que não aconteceria mais.` }
    if (!openScenes(script, next, input.state).size && !extras.length) return { problem: "Nenhuma cena continuaria por jogar. Mantenha ao menos uma." }
    return { route: next, extras }
}

/** O caminho adaptado sobre um roteiro mais novo: fica o que ainda tem onde valer. `added`: as cenas do Estendido que o plano tem agora. */
export function carriedRoute(route: Route, script: RouteScript, added: readonly string[]): Route {
    const scenes = new Set(script.scenes.map((scene) => scene.id))
    const blocks = new Set(script.blocks.flatMap((block) => (block.removed ? [] : [block.id])))
    return { ...route, plan: route.plan && { ...route.plan, scenes: route.plan.scenes.filter((row) => scenes.has(row.id)), clues: route.plan.clues.filter((row) => blocks.has(row.id) && scenes.has(row.sceneId)) }, added: [...new Set([...route.added, ...added])] }
}

/* ------------------------------------------------------------------ o tempo */

/** Quanto a noite passa (positivo) ou sobra (negativo) com tudo o que falta, em ms. `null`: sem término combinado ou sem previsão. */
export function driftOf({ closed, end, projected, withOptional }: Pick<PaceReading, "closed" | "end" | "projected" | "withOptional">): { ms: number; missing: number } | null {
    const projection = withOptional ?? projected
    return closed || end === null || !projection ? null : { ms: projection.at - end, missing: projection.missing }
}
/** O que o Escudo sugere sozinho. Faltando estimativa, o término é no mínimo o previsto: pode passar, mas não se sabe se sobra. */
export function adviceOf(reading: PaceReading): "late" | "spare" | null {
    const drift = driftOf(reading)
    if (!drift) return null
    if (drift.ms >= ADAPT_FROM.late * MINUTE) return "late"
    return !drift.missing && drift.ms <= -ADAPT_FROM.spare * MINUTE ? "spare" : null
}
/** Quanto a mudança acrescenta (positivo) ou tira (negativo), em ms. `null`: falta estimativa. O tempo guardado pelo mestre vale mais do que o do caminho. */
export function impactOf({ type, sceneId, minutes }: Pick<AdaptOption, "type" | "sceneId" | "minutes">, rows: readonly Pick<PaceRow, "id" | "left" | "reserve">[]): number | null {
    const row = rows.find((item) => item.id === sceneId)
    const now = row ? row.left : 0
    const next = type === "skip" ? 0 : row && row.reserve !== null ? row.left : minutes === null ? null : minutes * MINUTE
    return now === null || next === null ? null : next - now
}
/** As opções que servem para o tempo de agora: as que ganham tempo e as que cabem na folga. */
export function offeredOptions({ options }: Pick<AdaptBoard, "options">, reading: PaceReading): { gain: AdaptOption[]; add: AdaptOption[] } {
    const drift = driftOf(reading)
    const unsure = reading.rows.some((row) => !row.resolved && row.left === null)
    const spare = adviceOf(reading) === "spare"
    return {
        gain: options.filter((option) => GAINS.has(option.type) && !spare && (impactOf(option, reading.rows) ?? -MINUTE) <= -MINUTE),
        add: options.filter((option) => {
            if (GAINS.has(option.type) || unsure) return false
            const impact = impactOf(option, reading.rows)
            return impact === null ? !drift : impact > 0 && (!drift || impact <= -drift.ms)
        }),
    }
}
/** O término com o que está marcado, e quantas mudanças ficaram sem conta. */
export function previewOf(board: Pick<AdaptBoard, "options">, choices: readonly string[], reading: PaceReading): { at: number; missing: number } | null {
    const projection = reading.withOptional ?? reading.projected
    if (!projection) return null
    let { at, missing } = projection
    for (const option of chosen(board, choices)) {
        const impact = impactOf(option, reading.rows)
        const blind = reading.rows.some((row) => row.id === option.sceneId && row.left === null)
        if (impact !== null) at += impact
        // Tirar uma cena sem estimativa também tira a dúvida; as outras a deixam.
        else if (option.type === "skip") missing = Math.max(0, missing - 1)
        else if (!blind) missing++
        else if (option.minutes !== null) {
            missing = Math.max(0, missing - 1)
            at += option.minutes * MINUTE
        }
    }
    return { at, missing }
}
