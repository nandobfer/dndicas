"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

export const WORLD_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3"

export function WorldGridSkeleton({ cards = 6 }: { cards?: number }) {
    return (
        <PreparationLoading label="Carregando o mundo" className={WORLD_GRID + " space-y-0"}>
            {Array.from({ length: cards }).map((_, i) => (
                <div key={i} className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <Skeleton className="size-16 shrink-0 rounded-lg bg-white/[0.07]" />
                    <div className="min-w-0 flex-1 space-y-2">
                        <Skeleton className="h-4 w-2/3 bg-white/[0.07]" />
                        <Skeleton className="h-3 w-1/2 bg-white/[0.07]" />
                        <Skeleton className="h-3 w-full bg-white/[0.07]" />
                    </div>
                </div>
            ))}
        </PreparationLoading>
    )
}

export function WorldRecordSkeleton() {
    return (
        <PreparationLoading label="Carregando registro">
            <div className="grid gap-3 sm:grid-cols-3">
                {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-20 rounded-xl bg-white/[0.07]" />
                ))}
            </div>
            <Skeleton className="h-48 rounded-xl bg-white/[0.07]" />
        </PreparationLoading>
    )
}

export function OverviewSkeleton() {
    return (
        <PreparationLoading label="Carregando visão geral">
            <Skeleton className="h-24 rounded-2xl bg-white/[0.07]" />
            <div className="grid gap-4 lg:grid-cols-2">
                <Skeleton className="h-64 rounded-xl bg-white/[0.07]" />
                <Skeleton className="h-64 rounded-xl bg-white/[0.07]" />
            </div>
        </PreparationLoading>
    )
}
