import type { PlanPacing } from "../chapters/types"
import type { PrepContentOf } from "../session-prep/schema"
import { emptyBlock, type PrepBlock } from "../session-prep/types"
import { timingOf, type PrepTiming } from "../session-prep/timing"
import type { Route, RouteClue, RouteClueView, RouteExtra, RouteScene, RouteSceneView, RouteScript, ScriptBlock, ScriptScene } from "./types"

/**
 * O roteiro como um caminho o deixa (DND-175). Roteiro, linha do tempo, Conferência, ritmo e Escudo leem daqui: nenhuma tela faz a sua
 * própria conta. Módulo puro.
 */

const alive = (blocks: readonly ScriptBlock[]) => blocks.filter((block) => !block.removed)
type Clue = ScriptBlock & { sceneId: string; content: PrepContentOf<"clue"> }
export const cluesOf = (blocks: readonly ScriptBlock[]) => alive(blocks).filter((block): block is Clue => block.sceneId !== null && block.content.kind === "clue")
export function paceOf(blocks: readonly ScriptBlock[], sceneId: string): PrepContentOf<"pace"> | null {
    const block = alive(blocks).find((row) => row.sceneId === sceneId && row.content.kind === "pace")
    return block ? (block.content as PrepContentOf<"pace">) : null
}

/** cyrb53: impressão curta que dá o mesmo na tela e no servidor. Não protege nada, só diz se o texto mudou. */
function hash(text: string): string {
    let a = 0xdeadbeef, b = 0x41c6ce57
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i)
        a = Math.imul(a ^ code, 2654435761)
        b = Math.imul(b ^ code, 1597334677)
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}
export const scenePrint = ({ id, title, summary }: ScriptScene, blocks: readonly ScriptBlock[]) =>
    hash(JSON.stringify([title, summary, ...alive(blocks).filter((block) => block.sceneId === id).sort((x, y) => x.order - y.order).map((block) => block.content)]))

/** A cena já jogada é a mesma em todo caminho; a que tem trecho bloqueado pelo mestre não é pulada nem condensada. */
export const fixedBy = (scene: ScriptScene, blocks: readonly ScriptBlock[]): RouteSceneView["fixed"] => (scene.played ? "played" : alive(blocks).some((block) => block.sceneId === scene.id && block.locked) ? "locked" : null)

/** O que vale de fato para a cena, mesmo que ela tenha sido jogada ou bloqueada depois da proposta. */
function rowOf(route: Route, id: string, fixed: RouteSceneView["fixed"]): RouteScene | null {
    const row = route.plan?.scenes.find((item) => item.id === id) ?? null
    if (!row || fixed === "played") return null
    return fixed === "locked" && (row.mode === "skip" || row.mode === "condense") ? null : row
}
const isOut = (script: RouteScript, route: Route, scene: ScriptScene) => {
    if (scene.played) return false
    const row = rowOf(route, scene.id, fixedBy(scene, script.blocks))
    // Adaptada durante a partida (DND-178), uma cena do Estendido entra em qualquer caminho: a linha dela diz isso.
    if (route.key !== "extended" && route.added.includes(scene.id) && !(route.adapted && row)) return true
    return row?.mode === "skip"
}
/** Cenas do roteiro que este caminho não usa. */
export const skippedIn = (script: RouteScript, route: Route) => new Set(script.scenes.flatMap((scene) => (isOut(script, route, scene) ? [scene.id] : [])))

/** As que o Estendido propõe e o plano ainda não tem. A que o mestre tirou do plano depois de criada não volta sozinha. */
export const pendingExtras = (script: Pick<RouteScript, "scenes">, route: Route): RouteExtra[] => (route.key === "extended" ? (route.plan?.extras ?? []).filter((extra) => !route.added.includes(extra.id) && !script.scenes.some((scene) => scene.id === extra.id)) : [])

/** Cenas em que o roteiro deixa descobrir a pista: a de cada forma, ou a dela. */
export function clueScenes({ sceneId, content }: Clue, known: ReadonlySet<string>): string[] {
    return content.ways.length ? [...new Set(content.ways.map((way) => (way.sceneId && known.has(way.sceneId) ? way.sceneId : sceneId)))] : [sceneId]
}

export interface CluePlace {
    /** Onde ela aparece neste caminho; nulo, em lugar nenhum. A bloqueada continua na cena dela. */
    sceneId: string | null
    ways: PrepContentOf<"clue">["ways"]
    /** Não há mais como descobri-la. */
    lost: boolean
}
/**
 * Onde cada pista fica: na cena dela, na cena de outra forma de descobrir, ou para onde o mestre a levou. A bloqueada não é levada, mesmo
 * que o bloqueio venha depois. Na partida adaptada (DND-178), a escolha do mestre vale mesmo com a cena dela mantida: ele pode tê-la pulado.
 */
export function cluePlaces(script: RouteScript, route: Route): Map<string, CluePlace> {
    const out = skippedIn(script, route)
    const extras = pendingExtras(script, route)
    const here = new Set([...script.scenes.flatMap((scene) => (out.has(scene.id) ? [] : [scene.id])), ...extras.map((extra) => extra.id)])
    const known = new Set(script.scenes.map((scene) => scene.id))
    return new Map(
        cluesOf(script.blocks).map(({ id, sceneId, content, locked }) => {
            const at = (way: (typeof content.ways)[number]) => (way.sceneId && known.has(way.sceneId) ? way.sceneId : sceneId)
            const ways = content.ways.filter((way) => here.has(at(way)))
            const kept = here.has(sceneId)
            const open = ways.length > 0 || (kept && !content.ways.length)
            const to: RouteClue | undefined = locked || (kept && open && !route.adapted) ? undefined : route.plan?.clues.find((row) => row.id === id && here.has(row.sceneId))
            if (to) return [id, { sceneId: to.sceneId, ways: [{ id, text: to.text, source: to.source, sceneId: to.sceneId }, ...ways.filter((way) => at(way) !== to.sceneId || way.text !== to.text)], lost: false }]
            return [id, { sceneId: kept || locked ? sceneId : ways.length ? at(ways[0]!) : null, ways, lost: !open }]
        }),
    )
}

/** As cenas do roteiro, e as novas, na ordem da história. As que ficam de fora continuam na lista, marcadas. */
export function routeScenes(script: RouteScript, route: Route): RouteSceneView[] {
    const { blocks } = script
    const places = cluePlaces(script, route)
    const clues = cluesOf(blocks)
    const view = (clue: Clue): RouteClueView => {
        const place = places.get(clue.id)!
        const way = place.ways[0]
        return { id: clue.id, title: clue.content.title, from: clue.sceneId, text: way?.text ?? clue.content.reveals, source: way?.source ?? null }
    }
    const cluesAt = (id: string) => ({
        moved: clues.filter((clue) => clue.sceneId !== id && places.get(clue.id)!.sceneId === id).map(view),
        lost: clues.filter((clue) => clue.sceneId === id && places.get(clue.id)!.lost).map(view),
    })
    const list = script.scenes.map((scene): RouteSceneView => {
        const fixed = fixedBy(scene, blocks)
        const row = rowOf(route, scene.id, fixed)
        const pace = paceOf(blocks, scene.id)
        const own = route.added.includes(scene.id)
        const mode = row?.mode ?? "keep"
        const out = isOut(script, route, scene)
        const before = pace?.minutes ?? null
        return {
            id: scene.id,
            title: scene.title,
            summary: scene.summary,
            mode: out ? "skip" : own && mode === "keep" ? "new" : mode,
            out,
            before,
            minutes: out ? null : mode === "condense" || mode === "expand" ? row!.minutes : before,
            required: pace?.required ?? true,
            how: row?.how ?? "",
            transition: row?.transition ?? "",
            locked: row?.locked ?? false,
            fixed,
            changed: Boolean(row?.print) && row!.mode !== "keep" && row!.print !== scenePrint(scene, blocks),
            ...cluesAt(scene.id),
            extra: null,
        }
    })
    // Várias novas depois da mesma cena ficam na ordem em que foram propostas.
    for (const extra of pendingExtras(script, route).toReversed()) {
        const at = extra.after === null ? 0 : list.findIndex((scene) => scene.id === extra.after) + 1 || list.length
        list.splice(at, 0, {
            id: extra.id, title: extra.title, summary: extra.summary, mode: "new", out: false, before: null, minutes: extra.minutes, required: false, how: "", transition: "",
            locked: extra.locked, fixed: null, changed: false, ...cluesAt(extra.id), lost: [], extra,
        })
    }
    return list
}

/** O trecho no lugar que o caminho lhe dá. O bloqueado fica como o mestre deixou. */
const placed = <B extends ScriptBlock>(block: B, sceneId: string, ways: CluePlace["ways"]): B => (block.locked ? block : { ...block, sceneId, content: { ...block.content, ways } })

/**
 * As cenas e os trechos que valem neste caminho, na forma de um roteiro comum. As cenas novas que ainda não estão no plano ficam de fora.
 * O que é da sessão inteira continua.
 */
export function effectiveScript<S extends ScriptScene, B extends ScriptBlock>(script: RouteScript<S, B>, route: Route): { scenes: S[]; blocks: B[] } {
    if (isPlain(route)) return { scenes: [...script.scenes], blocks: [...script.blocks] }
    const rows = new Map(routeScenes(script, route).map((scene) => [scene.id, scene]))
    const places = cluePlaces(script, route)
    const scenes = script.scenes.filter((scene) => !rows.get(scene.id)!.out)
    const here = new Set(scenes.map((scene) => scene.id))
    const blocks = script.blocks.flatMap((block): B[] => {
        const place = places.get(block.id)
        if (place && block.content.kind === "clue") return place.sceneId && here.has(place.sceneId) ? [placed(block, place.sceneId, place.ways)] : []
        if (block.sceneId && !here.has(block.sceneId)) return []
        const minutes = block.sceneId ? rows.get(block.sceneId)!.minutes : null
        return [block.content.kind === "pace" && block.sceneId && block.content.minutes !== minutes ? { ...block, content: { ...block.content, minutes } } : block]
    })
    return { scenes, blocks }
}

/** Os trechos com cada pista na cena em que este caminho a deixa. As cenas que ficam de fora continuam com o que é delas. */
export function placedBlocks<B extends ScriptBlock>(script: RouteScript<ScriptScene, B>, route: Route): B[] {
    const places = cluePlaces(script, route)
    return script.blocks.map((block) => {
        const place = places.get(block.id)
        return place?.sceneId && block.content.kind === "clue" ? placed(block, place.sceneId, place.ways) : block
    })
}
/** Sem nada que mude o roteiro: a sessão segue como antes de haver caminhos. */
export const isPlain = (route: Route) => !route.plan && !route.added.length

/** O tempo do caminho, pela mesma conta do roteiro. Conta também as cenas novas que ainda não estão no plano. */
export function routeTiming(script: RouteScript, route: Route, pacing: Pick<PlanPacing, "minutes">, oneShot: boolean): PrepTiming {
    const scenes = routeScenes(script, route).filter((scene) => !scene.out)
    const paces = scenes.map((scene) => ({ sceneId: scene.id, removed: false, content: { ...emptyBlock("pace"), required: scene.required, minutes: scene.minutes } }) as unknown as PrepBlock)
    return timingOf(scenes.map((scene) => scene.id), paces, { minutes: targetOf(route, pacing.minutes) }, oneShot)
}
/** Quanto a noite dura neste caminho. */
export const targetOf = (route: Route, planned: number | null) => route.plan?.target ?? planned
