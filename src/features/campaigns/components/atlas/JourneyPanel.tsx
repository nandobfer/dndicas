"use client"

import { useState, type ReactNode } from "react"
import { ChevronDown, Eye, EyeOff } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { JOURNEY_KIND_LABELS, type JourneyKind } from "../../atlas/constants"
import type { AtlasJourneyDto } from "../../atlas/types"
import { AtlasAside } from "./PlaceCard"
import { MARKED } from "../../hooks/useMarkedPlace"
import { markOf } from "../../world/links"

/** Contínua: aconteceu. Tracejada: é um plano. */
export const RouteSample = ({ kind, color }: { kind: JourneyKind; color: string }) => (
    <svg aria-hidden width="36" height="10" strokeLinecap="round" className="shrink-0">
        <path d="M3 5H33" stroke={color} strokeWidth="3.5" strokeDasharray={kind === "planned" ? "7 6" : undefined} />
    </svg>
)

/** Legenda das rotas: liga, desliga e lista as paradas. `editor` traz os controles do mestre de cada rota. */
export function JourneyPanel({ asked = null, journeys, hidden, onToggle, onStop, onClose, editor, header }: { /** A rota que o mestre pediu para ver. */ asked?: string | null; journeys: readonly AtlasJourneyDto[]; hidden: ReadonlySet<string>; onToggle: (id: string) => void; onStop: (entryId: string) => void; onClose: () => void; editor?: (journey: AtlasJourneyDto) => ReactNode; header?: ReactNode }) {
    const [opened, open] = useState<string | null>(asked ?? (journeys.length === 1 ? journeys[0]!.id : null))
    const [before, setBefore] = useState(asked)
    if (asked !== before) {
        setBefore(asked)
        if (asked) open(asked)
    }
    return (
        <AtlasAside label="Rotas" title="Rotas" subtitle="Linha contínua: percorrida. Tracejada: planejada." onClose={onClose}>
            {header}
            {!journeys.length && <p className="text-sm text-white/60">Nenhuma rota ainda.</p>}
            <ul className="space-y-2">
                {journeys.map((journey) => {
                    const off = hidden.has(journey.id)
                    const expanded = opened === journey.id
                    return (
                        <li key={journey.id} data-mark={markOf("journey", journey.id)} className={cn(MARKED, "rounded-xl border border-white/10")}>
                            <div className="flex items-center gap-1 p-1.5">
                                <button type="button" aria-expanded={expanded} onClick={() => open(expanded ? null : journey.id)} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:min-h-11">
                                    <RouteSample kind={journey.kind} color={journey.color} />
                                    <span className="min-w-0 flex-1">
                                        <span className={cn("block truncate text-sm font-medium text-white", off && "opacity-50")}>{journey.name}</span>
                                        <span className="block truncate text-[11px] text-white/60">
                                            {JOURNEY_KIND_LABELS[journey.kind]} · {journey.stops.length} {journey.stops.length === 1 ? "parada" : "paradas"}
                                            {journey.master?.visibility.mode === "master" && " · Só mestre"}
                                        </span>
                                    </span>
                                    <ChevronDown className={cn("size-4 shrink-0 text-white/50 transition-transform motion-reduce:transition-none", expanded && "rotate-180")} aria-hidden />
                                </button>
                                <Button size="icon" variant="ghost" aria-pressed={!off} aria-label={`Mostrar ${journey.name} no mapa`} onClick={() => onToggle(journey.id)}>
                                    {off ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                                </Button>
                            </div>
                            {expanded && (
                                <div className="space-y-3 border-t border-white/10 p-2.5">
                                    {editor ? (
                                        editor(journey)
                                    ) : journey.stops.length ? (
                                        <ol className="space-y-0.5 text-sm">
                                            {journey.stops.map((stop, i) => (
                                                <li key={stop.id}>
                                                    <button type="button" onClick={() => onStop(stop.entryId)} className="flex min-h-8 w-full items-center gap-2 rounded-lg px-1.5 text-left text-white/85 outline-none hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:min-h-11">
                                                        <span className="w-6 shrink-0 text-right tabular-nums text-white/50">{i + 1}.</span> {stop.title}
                                                    </button>
                                                </li>
                                            ))}
                                        </ol>
                                    ) : (
                                        <p className="text-sm text-white/60">Nenhuma parada ainda.</p>
                                    )}
                                </div>
                            )}
                        </li>
                    )
                })}
            </ul>
        </AtlasAside>
    )
}
