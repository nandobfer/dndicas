"use client"

import { ChevronRight, MapPinned } from "lucide-react"
import type { AtlasPlaceDto } from "../../atlas/types"

/** Região › Cidade › Taverna. Voltar devolve o centro e o zoom de cada mapa. */
export function AtlasBreadcrumb({ trail, onOpen }: { trail: readonly AtlasPlaceDto[]; onOpen: (place: AtlasPlaceDto) => void }) {
    return (
        <nav aria-label="Trilha do atlas" className="min-w-0 flex-1 basis-48">
            <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-sm">
                <li>
                    <MapPinned className="size-4 text-primary" aria-hidden />
                </li>
                {trail.map((place, i) => (
                    <li key={place.id} className="flex min-w-0 items-center gap-1">
                        {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-white/40" aria-hidden />}
                        {i === trail.length - 1 ? (
                            <span aria-current="page" className="max-w-52 truncate font-semibold text-white">
                                {place.title}
                            </span>
                        ) : (
                            <button type="button" onClick={() => onOpen(place)} className="max-w-40 truncate rounded px-1 text-white/70 outline-none hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:py-2">
                                {place.title}
                            </button>
                        )}
                    </li>
                ))}
            </ol>
        </nav>
    )
}
