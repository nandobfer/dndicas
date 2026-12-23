"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../preparation/PreparationSkeletons"

const ROWS = ["w-32", "ml-4 w-28", "ml-8 w-36", "ml-8 w-24", "ml-4 w-32"]

/** As mesmas medidas da tela pronta: trilha, lista de lugares e mapa. */
export function AtlasSkeleton() {
    return (
        <PreparationLoading label="Carregando o atlas" className="@container space-y-3 motion-reduce:[&_*]:animate-none">
            <div className="flex flex-wrap items-center gap-2">
                <Skeleton className="h-8 w-56 max-w-full rounded-lg bg-white/[0.07]" />
                <Skeleton className="ml-auto h-8 w-32 rounded-lg bg-white/[0.07]" />
            </div>
            <div className="grid h-[70dvh] min-h-96 gap-3 @3xl:grid-cols-[14rem_minmax(0,1fr)]">
                <div className="hidden space-y-3 rounded-xl border border-white/10 p-3 @3xl:block">
                    {ROWS.map((row, i) => (
                        <Skeleton key={i} className={`h-6 bg-white/[0.07] ${row}`} />
                    ))}
                </div>
                <MapSkeleton />
            </div>
        </PreparationLoading>
    )
}

export const MapSkeleton = () => (
    <div className="relative h-full min-h-0 overflow-hidden rounded-xl bg-slate-950 p-6">
        <Skeleton className="size-full rounded-lg bg-white/[0.05]" />
        <Skeleton className="absolute left-1/3 top-1/3 size-9 rounded-full bg-white/15" />
        <Skeleton className="absolute left-2/3 top-1/2 size-9 rounded-full bg-white/15" />
        <Skeleton className="absolute left-1/2 top-2/3 size-9 rounded-full bg-white/15" />
    </div>
)
