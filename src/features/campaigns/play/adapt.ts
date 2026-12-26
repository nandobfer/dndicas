import type { PlanContent } from "../plan/types"
import { coinsText, hasCoins } from "../rewards/rules"
import { RESOURCE_KIND_LABELS, type PrepResource } from "../session-prep/resources"
import { sameRef, refsOf } from "../session-prep/types"
import type { PrepContent, PrepRef } from "../session-prep/schema"
import { broken } from "../session-routes/check"
import type { EditableRoute, RouteKey } from "../session-routes/constants"
import { cluePlaces, clueScenes, cluesOf, fixedBy, pendingExtras, routeScenes, scenePrint, skippedIn } from "../session-routes/effective"
import { emptyRoute, type Route, type RouteClue, type RouteExtra, type RoutePlan, type RouteScene, type RouteScript } from "../session-routes/types"
import { timeOf, type PaceAdvice, type PaceReading, type PaceRow } from "./pacing"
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
/** Uma parte de um ajuste já aplicado, em nomes. */
export interface AdaptItem {
    type: AdaptType | "clue"
    title: string
}
/** Um ajuste aplicado: como cada linha do caminho estava e como ficou. É o que permite desfazer só o que ele mudou. */
export interface AdaptRecord {
    /** A operação que o aplicou. */
    id: string
    /** A partida ainda não tinha sido adaptada. */
    first: boolean
    scenes: { id: string; title: string; type: AdaptType; before: RouteScene | null; after: RouteScene | null }[]
    clues: { id: string; title: string; before: RouteClue | null; after: RouteClue | null }[]
}
/** O que desfazer o último ajuste faria agora. */
export interface AdaptUndo {
    id: string
    made: AdaptItem[]
    back: AdaptItem[]
    /** O que não volta mais, com o motivo. */
    kept: (AdaptItem & { why: string })[]
    problem: string | null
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
    /** Onde dá para descobri-la agora, e a cena em que o Escudo a mostra. */
    homes: string[]
    at: string | null
    /** Só parte do grupo a descobriu: quem já sabe e quem ainda não. Nulo: ninguém descobriu. */
    partial: ClueKnown | null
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
    undo: AdaptUndo | null
}
/** Nomes dos jogadores. Só do mestre. */
export interface ClueKnown {
    by: string[]
    missing: string[]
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
    /** Cenas e trechos que o mestre travou na preparação de agora: a trava vale mesmo que a partida use uma cópia anterior. */
    locked: ReadonlySet<string>
    /** Pistas que só parte do grupo conhece, pelo diário. */
    partial: ReadonlyMap<string, ClueKnown>
    /** O último ajuste que ainda vale. */
    last: AdaptRecord | null
}
type Board = Omit<AdaptBoard, "basis">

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
/** O grupo todo já tem a pista. A que só parte dele descobriu ainda precisa de lugar para os demais. */
export const clueSettled = (clues: PlayState["clues"], partial: AdaptInput["partial"]) => (id: string) => !!clues[id]?.found && !partial.has(id)
/** As pistas por descobrir que tinham lugar em `before` e não têm em `after`. */
export const strandedClues = (before: { homes: Map<string, string[]>; open: ReadonlySet<string> }, after: { homes: Map<string, string[]>; open: ReadonlySet<string> }, settled: (id: string) => boolean) =>
    [...before.homes].flatMap(([id, homes]) => (!settled(id) && homes.some((home) => before.open.has(home)) && !after.homes.get(id)?.some((home) => after.open.has(home)) ? [id] : []))

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/**
 * A pista que mudou de lugar aparece numa cena que ainda pode acontecer: é o mesmo alcance que `clueNeeds` confere. Sem isto, ela iria para a
 * primeira forma de descobrir do roteiro, mesmo que a cena já tenha acabado. Fica gravado no caminho: uma marca feita depois não a move.
 * `stays`: a que já foi descoberta ou que o mestre travou, agora ou antes da partida.
 */
export function reachableRoute(before: { script: RouteScript; route: Route }, script: RouteScript, route: Route, open: ReadonlySet<string>, stays: (id: string) => boolean): Route {
    const [places, homes] = [cluePlaces(script, route), clueHomes(script, route)]
    const [then, old] = [cluePlaces(before.script, before.route), clueHomes(before.script, before.route)]
    const known = new Set(script.scenes.map((scene) => scene.id))
    const pins = cluesOf(script.blocks).flatMap(({ id, sceneId, locked, content: clue }): RouteClue[] => {
        const at = places.get(id)!.sceneId
        if (locked || stays(id) || (at && open.has(at))) return []
        if (at === (then.get(id)?.sceneId ?? null) && same(homes.get(id), old.get(id))) return []
        const home = homes.get(id)!.find((row) => open.has(row))
        const way = clue.ways.find((row) => (row.sceneId && known.has(row.sceneId) ? row.sceneId : sceneId) === home)
        return home ? [{ id, sceneId: home, text: way?.text || clue.reveals || clue.title, source: way?.source ?? null }] : []
    })
    if (!pins.length) return route
    const plan = route.plan ?? emptyRoute()
    return { ...route, plan: { ...plan, clues: [...plan.clues.filter((row) => !pins.some((pin) => pin.id === row.id)), ...pins] } }
}

/** A trava da pista: a da cópia da partida ou a da preparação de agora. */
function lockedClues({ script, locked }: Pick<AdaptInput, "script" | "locked">): (id: string) => boolean {
    const fixed = new Set(cluesOf(script.blocks).flatMap((clue) => (clue.locked || locked.has(clue.id) ? [clue.id] : [])))
    return (id) => fixed.has(id)
}
/** Última cena que o grupo já alcançou. */
const reached = ({ script, state }: Pick<AdaptInput, "script" | "state">, seen: ReadonlySet<string>) => script.scenes.findLastIndex(({ id }) => seen.has(id) || state.scenes[id]?.mark === "done")
/**
 * O primeiro item que deixaria de se cumprir. Conta o que a mesa já decidiu: a cena vivida aconteceu, a pulada não cumpre mais nada, e a
 * adiada não serve a outra cena desta noite.
 */
function lostBy({ script, state, content }: Pick<AdaptInput, "script" | "state" | "content">, before: ReadonlySet<string>, after: ReadonlySet<string>) {
    const seen = visited(state)
    const markOf = (id: string) => state.scenes[id]?.mark
    const here = new Set(script.scenes.map((scene) => scene.id))
    const lived = new Set([...here].filter((id) => markOf(id) === "done" || (seen.has(id) && !markOf(id))))
    const nodes = content.nodes.map((node) => (lived.has(node.id) ? { ...node, requires: [] } : node))
    const lost = (out: (id: string) => boolean) => {
        const marked = [...here].filter(out)
        const gone = (route: ReadonlySet<string>) => new Set([...route, ...marked].filter((id) => !lived.has(id)))
        return broken({ nodes }, gone(after), gone(before))
    }
    return [...lost((id) => markOf(id) === "skipped"), ...lost((id) => markOf(id) === "skipped" || markOf(id) === "postponed").filter(({ node }) => here.has(node.id))][0] ?? null
}

/** As mudanças possíveis agora, na ordem em que devem ser oferecidas. Nada aqui depende do relógio. */
export function adaptBoard(input: AdaptInput): Board {
    const { script, route, drafts, added, state, gone, locked: held, partial } = input
    const seen = visited(state)
    const views = new Map(routeScenes(script, route).map((scene) => [scene.id, scene]))
    const open = openScenes(script, route, state)
    const climax = state.pace?.settings?.climax ?? null
    const last = reached(input, seen)
    /** A proposta do caminho para a cena, se foi escrita para o texto que ela tem nesta partida. */
    const rowOf = (key: EditableRoute, id: string) => {
        const scene = script.scenes.find((row) => row.id === id)!
        return drafts[key].scenes.find((row) => row.id === id && (!row.print || row.print === scenePrint(scene, script.blocks))) ?? null
    }
    const shorter = (next: number | null, now: number | null) => next === null || now === null || next < now
    const before = skippedIn(script, route)
    const problem = (id: string) => {
        const row = lostBy(input, before, new Set([...before, id]))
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
        const free = fixedBy(scene, script.blocks) !== "locked" && !held.has(id)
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
    const places = cluePlaces(script, route)
    const settled = clueSettled(state.clues, partial)
    const isLocked = lockedClues(input)
    const dead = (source: PrepRef | null) => source?.type === "entry" && gone.has(source.id)
    const present = (scene: RouteScript["scenes"][number], ref: PrepRef, clueId: string) =>
        (ref.type === "entry" && scene.involved.includes(ref.id)) || script.blocks.some((block) => !block.removed && block.sceneId === scene.id && block.id !== clueId && refsOf(block.content).some((other) => sameRef(other, ref)))
    const clues = cluesOf(script.blocks).flatMap(({ id, sceneId, content: clue }): AdaptClue[] => {
        if (settled(id)) return []
        const locked = isLocked(id)
        const prepared = (["essential", "extended"] as const).flatMap((key) => drafts[key].clues.filter((row) => row.id === id && !dead(row.source)))
        const sources = clue.ways.flatMap(({ text, source }) => (source && !dead(source) ? script.scenes.flatMap((scene) => (present(scene, source, id) ? [{ id, sceneId: scene.id, text, source }] : [])) : []))
        const mine = homes.get(id)!
        const from = mine.length ? mine : [sceneId]
        const stray = !mine.some((home) => open.has(home)) && from.some((home) => state.scenes[home]?.mark === "skipped")
        return [{ id, title: clue.title, important: clue.important, locked, homes: mine, at: places.get(id)!.sceneId, partial: partial.get(id) ?? null, stray, known: locked ? [] : [...prepared, ...sources], text: clue.reveals || clue.truth || clue.title }]
    })
    return { scenes: script.scenes.map(({ id, title }) => ({ id, title, open: open.has(id) })), options: all.map(({ option }) => option), clues, undo: undoOf(input) }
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
const cutBy = (board: Pick<AdaptBoard, "options">, choices: readonly string[]) => new Set(chosen(board, choices).flatMap(({ type, sceneId }) => (type === "skip" ? [sceneId] : [])))
/** Cenas que ainda podem acontecer com o que está marcado. */
export function placesAfter(board: Pick<AdaptBoard, "options" | "scenes">, choices: readonly string[]): { id: string; title: string }[] {
    const cut = cutBy(board, choices)
    const back = chosen(board, choices).filter(({ type }) => type === "restore" || type === "extra")
    return [...board.scenes.filter(({ id, open }) => (open && !cut.has(id)) || back.some((option) => option.sceneId === id)), ...back.filter(({ sceneId }) => !board.scenes.some(({ id }) => id === sceneId)).map(({ sceneId, title }) => ({ id: sceneId, title }))].map(({ id, title }) => ({ id, title }))
}
/** O corte tira a pista de uma cena, e ela não aparece em nenhuma que ainda possa acontecer. */
const leaves = ({ homes, at }: AdaptClue, cut: ReadonlySet<string>, here: { has: (id: string) => boolean }) => homes.some((home) => cut.has(home)) && !(at && here.has(at))
export function clueNeeds(board: Board, choices: readonly string[]): ClueNeed[] {
    const cut = cutBy(board, choices)
    const places = placesAfter(board, choices)
    const here = new Set(places.map((place) => place.id))
    const now = new Set(board.scenes.flatMap(({ id, open }) => (open ? [id] : [])))
    return board.clues.flatMap((clue): ClueNeed[] => {
        // A bloqueada não muda de cena nem quando sobra outra forma de descobri-la: o corte que pediria essa mudança não vale.
        const stuck = clue.locked && leaves(clue, cut, here)
        if (!stuck && clue.homes.some((home) => here.has(home))) return []
        const must = stuck || clue.homes.some((home) => now.has(home))
        if (!must && !clue.stray) return []
        return [{ clue, must, places: clue.locked ? [] : places, suggested: clue.known.find((row) => here.has(row.sceneId))?.sceneId ?? null }]
    })
}
/** As pistas que saem de uma cena cortada e continuam noutra que já as tinha: nada a escolher, mas o mestre vê onde. A mesma regra de `reachableRoute`. */
export function clueMoves(board: Board, choices: readonly string[]): { clue: AdaptClue; place: { id: string; title: string } }[] {
    const cut = cutBy(board, choices)
    const places = new Map(placesAfter(board, choices).map((place) => [place.id, place]))
    return board.clues.flatMap((clue) => {
        if (clue.locked || !leaves(clue, cut, places)) return []
        const home = clue.homes.find((id) => places.has(id))
        return home ? [{ clue, place: places.get(home)! }] : []
    })
}

export interface ResourceFate {
    label: string
    kind: string
    /** Outra cena por jogar que também o tem. Nulo: fica de fora com a cena. */
    at: string | null
}
type Resourced = { id: string; title: string; sceneId: string | null; imageId: string | null; resources: readonly PrepResource[] }
/**
 * O que acontece com os recursos e as recompensas de uma cena, se ela sair. `after`: as cenas por jogar sem ela. Moedas e prêmios narrativos não
 * são recursos a preparar, mas saem com a cena do mesmo jeito.
 */
export function resourceFates(scenes: readonly Resourced[], blocks: readonly { sceneId: string | null; content: PrepContent }[], sceneId: string, after: readonly { id: string }[]): ResourceFate[] {
    const here = new Set(after.map((place) => place.id))
    const visual = ({ kind }: PrepResource) => kind === "scene" || kind === "image"
    // Dois mapas podem ter o mesmo nome: o que os distingue é o vínculo da cena.
    const keyOf = (scene: Resourced, row: PrepResource) => (visual(row) ? `${row.kind}:${row.kind === "scene" ? scene.sceneId : scene.imageId}` : row.key)
    // Mapa e imagem só contam quando existem de fato.
    const real = (rows: readonly PrepResource[]) => rows.filter((row) => (visual(row) ? row.state === "linked" : row.state !== "none"))
    const prizes = blocks.flatMap(({ sceneId: at, content }) =>
        at === sceneId && content.kind === "reward" ? [...content.items.flatMap(({ name, type }) => (type === "narrative" ? [name] : [])), ...(hasCoins(content.coins) ? [coinsText(content.coins)] : [])] : [],
    )
    const cut = scenes.find((scene) => scene.id === sceneId)
    const resources = (cut ? real(cut.resources) : []).map((row) => ({
        label: row.label,
        kind: RESOURCE_KIND_LABELS[row.kind],
        at: scenes.find((scene) => scene.id !== sceneId && here.has(scene.id) && real(scene.resources).some((other) => keyOf(scene, other) === keyOf(cut!, row)))?.title ?? null,
    }))
    return [...resources, ...prizes.map((label) => ({ label, kind: "Recompensa", at: null }))]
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
export function adaptRoute(input: AdaptInput, board: Board, { choices, clues }: AdaptChange): { route: Route; extras: RouteExtra[]; record: Omit<AdaptRecord, "id"> } | { problem: string } {
    const { script, route, drafts, added, state, partial } = input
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
    const [settled, isLocked] = [clueSettled(state.clues, partial), lockedClues(input)]
    const kept = (route.plan?.clues ?? []).filter(({ id }) => places.get(id)?.ways[0]?.id === id && !targets.has(id) && (isLocked(id) || !original.get(id)?.some((home) => back.has(home))))
    const moved = needs.flatMap(({ clue }): RouteClue[] => {
        const sceneId = targets.get(clue.id)
        return sceneId ? [clue.known.find((row) => row.sceneId === sceneId) ?? { id: clue.id, sceneId, text: clue.text, source: null }] : []
    })
    const extras = pendingExtras(script, { key: "extended", plan: drafts.extended, added }).filter((extra) => picked.some((option) => option.sceneId === extra.id))
    const base: Route = { key: route.key, plan: { ...(route.plan ?? emptyRoute()), scenes: [...rows.values()], clues: [...kept, ...moved] }, added: [...new Set([...route.added, ...extras.map((extra) => extra.id)])], adapted: true }
    // Duas saídas que sozinhas não quebram nada podem quebrar juntas.
    const lost = lostBy(input, skippedIn(script, route), skippedIn(script, base))
    if (lost) return { problem: `“${lost.node.title || "Sem nome"}” depende de “${lost.need?.title ?? "algo que saiu"}”, que não aconteceria mais.` }
    const open = openScenes(script, base, state)
    if (!open.size && !extras.length) return { problem: "Nenhuma cena continuaria por jogar. Mantenha ao menos uma." }
    const next = reachableRoute({ script, route }, script, base, open, (id) => settled(id) || isLocked(id))
    return { route: next, extras, record: recordOf(script, route, next, picked) }
}
const byId = <T extends { id: string }>(rows: readonly T[] | undefined) => new Map(rows?.map((row) => [row.id, row]))
function recordOf(script: RouteScript, before: Route, after: Route, picked: readonly AdaptOption[]): Omit<AdaptRecord, "id"> {
    const [oldRows, newRows, oldClues, newClues] = [byId(before.plan?.scenes), byId(after.plan?.scenes), byId(before.plan?.clues), byId(after.plan?.clues)]
    // No Estendido, a cena acrescentada só sai de novo com uma linha que diga isso.
    const absent = ({ type, sceneId }: AdaptOption): RouteScene | null => (type === "extra" && before.key === "extended" ? { id: sceneId, mode: "skip", minutes: null, how: "", transition: "", locked: false, print: "" } : null)
    return {
        first: !before.adapted,
        scenes: picked.map((option) => ({ id: option.sceneId, title: option.title, type: option.type, before: oldRows.get(option.sceneId) ?? absent(option), after: newRows.get(option.sceneId) ?? null })),
        clues: cluesOf(script.blocks).flatMap(({ id, content: { title } }) => {
            const [was, now] = [oldClues.get(id) ?? null, newClues.get(id) ?? null]
            return same(was, now) ? [] : [{ id, title, before: was, after: now }]
        }),
    }
}

/* ------------------------------------------------------------------ desfazer */

/**
 * O caminho sem o último ajuste, linha a linha. Continua como está o que a mesa já viveu ou marcou, o que mudou depois e o que a trava do
 * mestre protege. Nada além do caminho é devolvido: marcas, descobertas e texto não entram aqui.
 */
export function undoRoute(input: AdaptInput): { route: Route | null; undo: AdaptUndo } | null {
    const { script, route, state, locked, partial, last } = input
    if (!last) return null
    const made: AdaptItem[] = [...last.scenes.map(({ type, title }) => ({ type, title })), ...last.clues.map(({ title }) => ({ type: "clue" as const, title }))]
    const back: AdaptItem[] = []
    const kept: AdaptUndo["kept"] = []
    const refuse = (problem: string) => ({ route: null, undo: { id: last.id, made, back: [], kept, problem } })
    const seen = visited(state)
    const passed = reached(input, seen)
    const plan = route.plan ?? emptyRoute()

    const rows = byId(plan.scenes)
    for (const { id, title, type, before, after } of last.scenes) {
        const index = script.scenes.findIndex((scene) => scene.id === id)
        const shrinks = type === "extra" || before?.mode === "skip" || before?.mode === "condense"
        const why =
            index < 0 ? "ela saiu do roteiro"
            : state.scenes[id]?.mark || seen.has(id) ? "a cena já foi jogada ou marcada"
            : !same(rows.get(id) ?? null, after) ? "ela mudou depois"
            : type === "skip" && index < passed ? "a história já passou desse ponto"
            : shrinks && (locked.has(id) || fixedBy(script.scenes[index]!, script.blocks) === "locked") ? "a cena tem um trecho bloqueado"
            : null
        if (why) kept.push({ type, title, why })
        else {
            back.push({ type, title })
            if (before) rows.set(id, before)
            else rows.delete(id)
        }
    }

    const settled = clueSettled(state.clues, partial)
    const blocks = byId(cluesOf(script.blocks))
    const isLocked = lockedClues(input)
    const scenes = new Set(script.scenes.map((scene) => scene.id))
    const now = byId(plan.clues)
    let clues = last.clues.filter(({ id, title, before, after }) => {
        const why =
            settled(id) ? "a pista já foi encontrada"
            : !blocks.has(id) || (before && !scenes.has(before.sceneId)) ? "o roteiro mudou"
            : !same(now.get(id) ?? null, after) ? "ela mudou depois"
            : isLocked(id) ? "a pista está bloqueada"
            : null
        if (why) kept.push({ type: "clue", title, why })
        return !why
    })
    const build = (): Route => {
        const lines = new Map(now)
        for (const { id, before } of clues) {
            if (before) lines.set(id, before)
            else lines.delete(id)
        }
        return { ...route, plan: { ...plan, scenes: [...rows.values()], clues: [...lines.values()] } }
    }
    const sight = (of: Route) => ({ homes: clueHomes(script, of), open: openScenes(script, of, state) })
    let next = build()
    let lost = new Set(strandedClues(sight(route), sight(next), settled))
    // A pista cuja cena não volta fica onde o ajuste a pôs.
    if (clues.some(({ id }) => lost.has(id))) {
        for (const { id, title } of clues) if (lost.has(id)) kept.push({ type: "clue", title, why: "a cena de antes não vai mais acontecer" })
        clues = clues.filter(({ id }) => !lost.has(id))
        next = build()
        lost = new Set(strandedClues(sight(route), sight(next), settled))
    }
    back.push(...clues.map(({ title }) => ({ type: "clue" as const, title })))
    if (!back.length) return refuse("Nada deste ajuste pode mais ser desfeito.")
    const [stuck] = lost
    if (stuck) return refuse(`Sem este ajuste, a pista “${blocks.get(stuck)!.content.title}” ficaria sem uma cena por jogar.`)
    // O mesmo que `clueNeeds` diz de um corte: a bloqueada não troca a cena que sai por outra.
    const [was, will] = [sight(route), sight(next)]
    const [then, places] = [cluePlaces(script, route), cluePlaces(script, next)]
    const held = [...blocks.keys()].find((id) => {
        const [from, to] = [then.get(id)!.sceneId, places.get(id)!.sceneId]
        return isLocked(id) && !settled(id) && was.homes.get(id)!.some((home) => was.open.has(home) && !will.open.has(home)) && !(from !== null && from === to && will.open.has(from))
    })
    if (held) return refuse(`A pista “${blocks.get(held)!.content.title}” está bloqueada no roteiro, e sem este ajuste mudaria de cena.`)
    const needs = lostBy(input, skippedIn(script, route), skippedIn(script, next))
    if (needs) return refuse(`“${needs.node.title || "Sem nome"}” depende do que este ajuste trouxe.`)
    const { open } = will
    if (!open.size) return refuse("Nenhuma cena continuaria por jogar.")

    const undo = { id: last.id, made, back, kept, problem: null }
    // Tudo de volta: a partida deixa de estar adaptada.
    if (last.first && !kept.length) {
        const { adapted: _, ...original } = next
        return { route: { ...original, plan: route.key === "planned" ? null : next.plan }, undo }
    }
    return { route: reachableRoute({ script, route }, script, next, open, (id) => settled(id) || isLocked(id)), undo }
}
const undoOf = (input: AdaptInput) => undoRoute(input)?.undo ?? null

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
export function adviceOf(reading: PaceReading): PaceAdvice | null {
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
/** Os tipos de mudança das opções à vista que dá para usar. */
export const offeredTypes = (rows: readonly Pick<AdaptOption, "type" | "blocked">[]): AdaptType[] => ADAPT_TYPES.filter((type) => rows.some((option) => option.type === type && !option.blocked))
/** Os tipos de mudança de um ajuste já aplicado, ou do que voltou ao desfazê-lo. */
export const itemTypes = (items: readonly Pick<AdaptItem, "type">[]) => ([...ADAPT_TYPES, "clue"] as const).filter((type) => items.some((item) => item.type === type))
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
