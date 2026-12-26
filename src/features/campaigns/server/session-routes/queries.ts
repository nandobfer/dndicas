import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { routeRuns, type RouteRunDoc } from "../../models/session-routes"
import { resourcesOf } from "../../session-prep/resources"
import { refsOf } from "../../session-prep/types"
import { clueAlternatives } from "../../session-routes/alternatives"
import { checkRoute } from "../../session-routes/check"
import { isEditableRoute, ROUTE_FAILURES, ROUTE_KEYS, routeTarget, type EditableRoute } from "../../session-routes/constants"
import { planStarted, type RouteDto, type RouteEstimateDto, type RouteRunDto, type SessionRoutesDto } from "../../session-routes/dto"
import { routeScenes, routeTiming } from "../../session-routes/effective"
import { draftRoute } from "../../session-routes/types"
import { castPlaces } from "../cast/places"
import type { Master } from "../materials/access"
import { citedIn, stockOf } from "../session-prep/queries"
import { settleBudget } from "../structure/capacity"
import { CHARS_PER_TOKEN, priceOf } from "../structure/costs"
import { checkInputOf, chosenProblem, loadRouteContext } from "./context"
import { expireRoutes } from "./draft"
import { inputOf } from "./input"
import { fittedRequest } from "./prompts"

/** Leituras dos caminhos de duração (DND-175). Nenhuma cria nada: uma sessão nunca aberta aqui segue sem registro. */

function runDto(doc: RouteRunDoc | undefined): RouteRunDto {
    const job = doc?.job ?? null
    return {
        operation: job?.operation ?? null,
        running: job ? (job.clueId ? "clue" : "route") : null,
        clueId: job?.clueId ?? null,
        failure: doc?.failure ? { text: ROUTE_FAILURES[doc.failure.code], clueId: doc.failure.clueId } : null,
        options: doc?.options ?? null,
        shortened: doc?.shortened ?? false,
    }
}

export async function readRoutes(master: Master, sessionId: string): Promise<SessionRoutesDto> {
    const { campaignId } = master
    await expireRoutes(sessionId)
    const [context, { settings }] = await Promise.all([loadRouteContext(campaignId, sessionId), loadCampaignStructurer()])
    const { doc, script, node, minutes, oneShot, happened, playing } = context
    const { scenes, blocks } = script
    const extras = doc.routes.extended.extras
    const refs = blocks.flatMap((block) => refsOf(block.content))
    const [ai, runs, cited, cast] = await Promise.all([
        structurerAvailability(settings),
        routeRuns().find({ campaignId, sessionId }).toArray(),
        citedIn(master, [], refs, [...scenes.flatMap((scene) => scene.involved), ...extras.flatMap((extra) => extra.involved)]),
        castPlaces(campaignId, sessionId),
    ])
    const stock = { ...(await stockOf(campaignId, cited.docs)), cast }
    // O mesmo que o roteiro mostra em "Recursos da mesa": só o que ainda não existe conta como falta.
    const pending = new Map(scenes.map((scene) => [scene.id, resourcesOf(scene, blocks, stock).flatMap((row) => (row.state === "pending" ? [row.label.toLocaleLowerCase("pt-BR")] : []))]))
    const input = checkInputOf(context, pending)
    const named = (id: string | null, rows: typeof stock.scenes) => rows.find((row) => row.id === id) ?? null
    const people = (id: string, involved: readonly string[]) => [...new Set([...involved, ...blocks.flatMap((block) => (block.sceneId === id ? refsOf(block.content).flatMap((ref) => (ref.type === "entry" ? [ref.id] : [])) : []))])]
    const applied = doc.applied

    return {
        campaignId,
        canEdit: master.status === "active" && !happened,
        revision: doc.revision,
        session: { id: node.id, title: node.title },
        closed: happened ? "Esta sessão já aconteceu: os caminhos ficam só para consulta." : playing ? "Há uma partida em andamento nesta sessão. Encerre-a para trocar o caminho." : null,
        ai: { available: ai.available, reason: ai.available ? null : ROUTE_FAILURES.unavailable },
        minutes,
        chosen: applied?.key ?? "planned",
        stale: !!applied && JSON.stringify(applied.plan) !== JSON.stringify(doc.routes[applied.key]),
        blocked: chosenProblem(context),
        routes: ROUTE_KEYS.map((key): RouteDto => {
            const route = draftRoute(doc, key)
            const issues = checkRoute(input, route)
            const view = routeScenes(script, route)
            return {
                key,
                started: key === "planned" || planStarted(doc.routes[key]),
                target: isEditableRoute(key) ? (doc.routes[key].target ?? routeTarget(key, minutes)) : minutes,
                timing: routeTiming(script, route, { minutes }, oneShot),
                scenes: view,
                issues,
                alternatives: Object.fromEntries([...new Set([...issues.flatMap((issue) => issue.clueId ?? []), ...view.flatMap((scene) => scene.lost.map((clue) => clue.id))])].flatMap((clueId) => {
                    const found = clueAlternatives(script, route, clueId)
                    return found ? [[clueId, found]] : []
                })),
                run: isEditableRoute(key) ? runDto(runs.find((row) => row.route === key)) : null,
            }
        }),
        links: Object.fromEntries([
            ...scenes.map((scene) => [scene.id, { people: people(scene.id, scene.involved), map: named(scene.sceneId, stock.scenes), image: named(scene.imageId, stock.images) }] as const),
            ...extras.filter((extra) => !scenes.some((scene) => scene.id === extra.id)).map((extra) => [extra.id, { people: extra.involved, map: named(extra.sceneId, stock.scenes), image: named(extra.imageId, stock.images) }] as const),
        ]),
        entries: cited.entries,
        maps: [...stock.scenes],
        images: [...stock.images],
    }
}

/** Tokens de resposta: cada cena ocupa poucas frases, e o Estendido ainda escreve as novas. */
const ANSWER: Record<EditableRoute, { base: number; scene: number }> = { essential: { base: 600, scene: 220 }, extended: { base: 2200, scene: 220 } }

export async function estimateRoute(master: Master, sessionId: string, { route, minutes }: { route: EditableRoute; minutes: number }): Promise<RouteEstimateDto> {
    const [{ settings }, input] = await Promise.all([loadCampaignStructurer(), inputOf(master, sessionId, route, minutes)])
    const { request } = fittedRequest(settings.structurer.instructions, input, await settleBudget(undefined, settings))
    const { base, scene } = ANSWER[route]
    const [usd = null] = await priceOf(settings, [[{ input: Math.ceil((request.instructions.length + request.prompt.length) / CHARS_PER_TOKEN), output: base + scene * input.script.scenes.length }]])
    return { route, calls: 1, usd }
}
