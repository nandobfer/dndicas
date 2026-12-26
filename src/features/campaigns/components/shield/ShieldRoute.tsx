"use client"

import { Timer } from "lucide-react"
import { timeText } from "../../session-prep/timing"
import { ROUTE_LABELS } from "../../session-routes/constants"
import { minutesText, RouteModeBadge } from "../preparation/routes/routes-ui"
import { useShield } from "./shield-context"

/** O caminho de duração em que a noite começou (DND-175), e se o mestre já adaptou o restante (DND-178). Escolher outro caminho inteiro é na preparação. */
export function ShieldRoute() {
    const { route } = useShield().script
    if (!route) return null
    return (
        <p data-testid="shield-route" className="flex items-center gap-1.5 text-xs text-white/70">
            <Timer className="size-3.5 shrink-0" aria-hidden />
            <span>
                Caminho <strong className="font-semibold text-white">{ROUTE_LABELS[route.key]}</strong>
                {route.adapted && ", adaptado"}
                {route.target !== null && ` · ${timeText(route.target)}`}
            </span>
        </p>
    )
}

export function useRouteScene(id: string) {
    return useShield().script.route?.scenes.find((scene) => scene.id === id)
}
/** Cenas que o caminho deixou de fora. Continuam no roteiro, e o mestre pode usá-las. */
export function useOut(): ReadonlySet<string> {
    return new Set(useShield().script.route?.scenes.flatMap((scene) => (scene.out ? [scene.id] : [])))
}

/** O que este caminho muda na cena que o mestre lê. */
export function SceneRouteNote({ id }: { id: string }) {
    const scene = useRouteScene(id)
    if (!scene || (scene.mode === "keep" && !scene.out && !scene.transition)) return null
    return (
        <aside aria-label="Neste caminho" className="space-y-1.5 rounded-xl border border-white/10 bg-white/5 p-3 text-sm text-white/80">
            <p className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                <RouteModeBadge mode={scene.mode} /> {minutesText(scene)}
            </p>
            {scene.how && <p className="whitespace-pre-line break-words">{scene.how}</p>}
            {scene.transition && (
                <p className="whitespace-pre-line break-words">
                    <span className="font-semibold text-white">{scene.out ? "Como passar por cima: " : "Transição: "}</span>
                    {scene.transition}
                </p>
            )}
        </aside>
    )
}
