"use client"

import { createContext, useContext, useMemo, useState } from "react"
import { Timer, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { useSessionRoutes } from "../../../hooks/useSessionRoutes"
import { timeText } from "../../../session-prep/timing"
import { ROUTE_LABELS, ROUTE_MODE_LABELS, type RouteKey, type RouteMode } from "../../../session-routes/constants"
import { isDifferent } from "../../../session-routes/diff"
import type { SessionRoutesDto } from "../../../session-routes/dto"
import { usePreparationNavigation } from "../preparation-navigation"
import { ROUTE_MODE_TONES, RouteModeBadge, RouteSelector } from "../routes/routes-ui"
import { useTimelineActions } from "./timeline-context"
import { Section } from "./timeline-ui"
import { cn } from "@/lib/utils"

/** Um caminho de duração visto por cima do plano (DND-175): só marcas, sem mexer nos itens nem na câmera. */
interface TimelineRoutes {
    dto: SessionRoutesDto | undefined
    failed: boolean
    key: RouteKey
    view: (key: RouteKey) => void
    marks: ReadonlyMap<string, RouteMode>
}
const Context = createContext<TimelineRoutes | null>(null)
export const TimelineRoutesProvider = Context.Provider
const NO_MARKS: ReadonlyMap<string, RouteMode> = new Map()

/** `sessionId`: a sessão do item aberto. A escolha de caminho vale enquanto ele estiver dentro dela. */
export function useTimelineRoutes(campaignId: string, sessionId: string | null): TimelineRoutes {
    const { data: dto, isError } = useSessionRoutes(campaignId, sessionId)
    const [viewed, view] = useState<{ sessionId: string; key: RouteKey } | null>(null)
    if (viewed && viewed.sessionId !== sessionId) view(null)
    const key = viewed?.sessionId === sessionId ? viewed!.key : (dto?.chosen ?? "planned")
    return useMemo(() => {
        const scenes = dto?.routes.find((row) => row.key === key)?.scenes ?? []
        return {
            dto,
            failed: isError && !dto,
            key,
            view: (next) => sessionId && view({ sessionId, key: next }),
            marks: scenes.length ? new Map(scenes.filter((scene) => isDifferent(scene) && scene.mode !== "keep").map((scene) => [scene.id, scene.mode])) : NO_MARKS,
        }
    }, [dto, isError, key, sessionId])
}

export function useRouteMarks() {
    return useContext(Context)?.marks ?? NO_MARKS
}
/** O mesmo que as marcas, para quem ouve a tela. */
export const routeText = (marks: ReadonlyMap<string, RouteMode>, ids: readonly string[]) => [...new Set(ids.flatMap((id) => marks.get(id) ?? []))].map((mode) => `, ${ROUTE_MODE_LABELS[mode].toLowerCase()} neste caminho`).join("")

export function RouteMark({ id }: { id: string }) {
    const mode = useRouteMarks().get(id)
    return mode ? <RouteModeBadge mode={mode} /> : null
}

/** Num ponto da Linha só cabe um sinal: o texto está no nome dele e na prévia. */
export function RoutePoint({ items }: { items: readonly string[] }) {
    const marks = useRouteMarks()
    const mode = items.flatMap((id) => marks.get(id) ?? [])[0]
    return mode ? <span aria-hidden data-route-mode={mode} className={cn("absolute bottom-0 right-0 size-2.5 rounded-full border-2 pointer-coarse:bottom-2 pointer-coarse:right-2", ROUTE_MODE_TONES[mode])} /> : null
}

/** Troca o caminho mostrado no plano e leva à comparação. */
export function RoutesSection() {
    const routes = useContext(Context)
    const navigation = usePreparationNavigation()
    const { open } = useTimelineActions()
    if (!routes) return null
    const { dto, key, view, failed } = routes
    if (failed) return <Section title="Caminhos de duração" hint="Não foi possível carregar os caminhos desta sessão.">{null}</Section>
    const planned = dto?.routes.find((row) => row.key === "planned")
    if (!dto || !planned?.scenes.length) return null
    const row = dto.routes.find((route) => route.key === key)!
    // As cenas novas ainda não estão no plano: aqui elas só podem ser citadas.
    const ahead = row.scenes.filter((scene) => scene.extra)
    const missing = row.started ? row.issues.filter((issue) => issue.kind === "resource") : []
    return (
        <Section title="Caminhos de duração" hint="Veja nas cenas do plano o que cada caminho muda.">
            <RouteSelector
                value={key}
                chosen={dto.chosen}
                timeOf={(of) => {
                    const { started, timing } = dto.routes.find((route) => route.key === of)!
                    const total = timing.required + timing.optional
                    return started ? (total ? timeText(total) : "sem duração") : null
                }}
                onChange={view}
            />
            {!row.started && <p className="text-xs text-white/60">O {ROUTE_LABELS[key]} ainda não foi montado.</p>}
            {ahead.length > 0 && <p className="break-words text-xs text-white/70">Cenas novas, que entram no plano se você usar o {ROUTE_LABELS[key]}: {ahead.map((scene) => scene.title).join(", ")}.</p>}
            {missing.length > 0 && (
                <ul aria-label={`Falta preparar no ${ROUTE_LABELS[key]}`} className="space-y-1.5 text-xs text-amber-100">
                    {missing.map((issue) => (
                        <li key={issue.key} className="flex items-start gap-1.5">
                            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                            <span className="min-w-0 flex-1 break-words">{issue.text}</span>
                            {issue.sceneId && !ahead.some((scene) => scene.id === issue.sceneId) && (
                                <button type="button" className="shrink-0 rounded underline underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:py-2" onClick={() => open(issue.sceneId)}>
                                    Ver cena
                                </button>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {navigation && (
                <Button type="button" size="sm" variant="outline" onClick={() => navigation.go({ area: "sessoes", script: dto.session.id, routes: key, cast: false, ready: false, encounter: null })}>
                    <Timer aria-hidden /> Comparar caminhos
                </Button>
            )}
        </Section>
    )
}
