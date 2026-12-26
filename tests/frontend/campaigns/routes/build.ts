import type { PlanContent } from "@/features/campaigns/plan/types"
import type { PrepBlock } from "@/features/campaigns/session-prep/types"
import { clueAlternatives } from "@/features/campaigns/session-routes/alternatives"
import { checkRoute } from "@/features/campaigns/session-routes/check"
import { ROUTE_KEYS, routeTarget } from "@/features/campaigns/session-routes/constants"
import { planStarted, type RouteRunDto, type SessionRoutesDto } from "@/features/campaigns/session-routes/dto"
import { routeScenes, routeTiming } from "@/features/campaigns/session-routes/effective"
import { chosenRoute, draftRoute, emptyRoute, type RouteState, type ScriptScene } from "@/features/campaigns/session-routes/types"
import { NIGHT } from "../../../backend/campaigns/session-routes/build"

export const NO_RUN: RouteRunDto = { operation: null, running: null, clueId: null, failure: null, options: null, shortened: false }
export const noRoutes = (): RouteState => ({ routes: { essential: emptyRoute(), extended: emptyRoute() }, added: [], applied: null })

interface Input {
    script: { scenes: ScriptScene[]; blocks: PrepBlock[] }
    content?: PlanContent
    minutes?: number | null
    /** O que falta na mesa, por cena. */
    pending?: ReadonlyMap<string, readonly string[]>
}
/** A resposta da comparação, montada pelas mesmas regras do servidor. */
export function routesDto({ script, content = { nodes: [], connections: [], arcs: [] } as unknown as PlanContent, minutes = 240, pending = new Map() }: Input, state: RouteState = noRoutes(), over: Partial<SessionRoutesDto> = {}): SessionRoutesDto {
    const input = { script, content, minutes, oneShot: true, others: [], pending }
    return {
        campaignId: "c1",
        canEdit: true,
        revision: 0,
        session: { id: NIGHT, title: "Noite 1" },
        closed: null,
        ai: { available: true, reason: null },
        minutes,
        chosen: state.applied?.key ?? "planned",
        stale: false,
        blocked: checkRoute(input, chosenRoute(state)).find((issue) => issue.level === "block")?.text ?? null,
        routes: ROUTE_KEYS.map((key) => {
            const route = draftRoute(state, key)
            const issues = checkRoute(input, route)
            const own = key === "planned" ? null : state.routes[key]
            const ids = new Set(issues.flatMap((issue) => issue.clueId ?? []))
            return {
                key,
                started: !own || planStarted(own),
                target: key === "planned" ? minutes : (own!.target ?? routeTarget(key, minutes)),
                timing: routeTiming(script, route, { minutes }, true),
                scenes: routeScenes(script, route),
                issues,
                alternatives: Object.fromEntries([...ids].flatMap((id) => [clueAlternatives(script, route, id)].flatMap((found) => (found ? [[id, found]] : [])))),
                run: own && { ...NO_RUN },
            }
        }),
        links: {},
        entries: [],
        maps: [],
        images: [],
        ...over,
    }
}
