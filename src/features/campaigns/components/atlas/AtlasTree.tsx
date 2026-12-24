"use client"

import { CircleHelp, DoorOpen, EyeOff, MapPin, TriangleAlert } from "lucide-react"
import { cn } from "@/lib/utils"
import { ATLAS_LEVEL_LABELS } from "../../atlas/constants"
import { outline } from "../../atlas/tree"
import type { AtlasPlaceDto } from "../../atlas/types"

/** Todos os lugares em hierarquia. Funciona sem o mapa: o nome abre o cartão, a porta abre o mapa interno. */
export function AtlasTree({ places, current, spot, review, onShow, onOpen }: { places: readonly AtlasPlaceDto[]; /** Registros que esperam a conferência do mestre. */ review?: ReadonlySet<string>; /** O lugar cujo mapa está aberto. */ current: string | null; /** O registro com o cartão aberto. */ spot: string | null; onShow: (place: AtlasPlaceDto) => void; onOpen: (place: AtlasPlaceDto) => void }) {
    return (
        <nav aria-label="Lugares do atlas" className="h-full overflow-y-auto overscroll-contain rounded-xl border border-white/10 bg-black/20 p-1.5">
            <ul className="space-y-0.5">
                {outline(places).map((place) => {
                    const { master } = place
                    const chosen = place.entryId === spot
                    return (
                        <li key={place.id} style={{ paddingLeft: Math.min(place.depth, 6) * 12 }} className="flex items-center gap-0.5">
                            <button
                                type="button"
                                aria-current={chosen || undefined}
                                onClick={() => onShow(place)}
                                className={cn(
                                    "flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 py-1 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:min-h-11",
                                    chosen ? "bg-primary/20 text-white" : "text-white/80 hover:bg-white/[0.06]",
                                    place.id === current && "font-semibold text-white",
                                )}
                            >
                                <MapPin className={cn("size-3.5 shrink-0", place.id === current ? "text-primary" : "text-white/40")} aria-hidden />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate">{place.title}</span>
                                    {place.level && <span className="block truncate text-[11px] font-normal text-white/50">{ATLAS_LEVEL_LABELS[place.level]}</span>}
                                </span>
                                {review?.has(place.entryId) && <CircleHelp className="size-3.5 shrink-0 text-sky-300" aria-label="Para revisar" />}
                                {master?.visibility.mode === "master" && <EyeOff className="size-3.5 shrink-0 text-amber-300/80" aria-label="Só mestre" />}
                                {(master?.missing || master?.entryHidden) && <TriangleAlert className="size-3.5 shrink-0 text-amber-300" aria-label={master.missing ? "O registro foi excluído" : "O registro do diário está oculto"} />}
                            </button>
                            {place.hasMap && place.id !== current && (
                                <button type="button" aria-label={`Abrir o mapa de ${place.title}`} onClick={() => onOpen(place)} className="grid size-8 shrink-0 place-items-center rounded-lg text-white/60 outline-none hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:size-11">
                                    <DoorOpen className="size-4" aria-hidden />
                                </button>
                            )}
                        </li>
                    )
                })}
            </ul>
        </nav>
    )
}
