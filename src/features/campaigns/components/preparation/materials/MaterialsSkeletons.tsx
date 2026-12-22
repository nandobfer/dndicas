"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

export const MATERIALS_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3"
const BONE = "bg-white/[0.07]"

export function MaterialsGridSkeleton({ cards = 6 }: { cards?: number }) {
    return (
        <PreparationLoading label="Carregando os materiais" className={`${MATERIALS_GRID} space-y-0`}>
            {Array.from({ length: cards }).map((_, i) => (
                <div key={i} className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                    <div className="flex gap-3">
                        <Skeleton className={`size-11 shrink-0 rounded-lg ${BONE}`} />
                        <div className="min-w-0 flex-1 space-y-2">
                            <Skeleton className={`h-4 w-2/3 ${BONE}`} />
                            <Skeleton className={`h-3 w-1/2 ${BONE}`} />
                        </div>
                    </div>
                    <Skeleton className={`h-3 w-full ${BONE}`} />
                </div>
            ))}
        </PreparationLoading>
    )
}

export function MaterialsSkeleton() {
    return (
        <div className="space-y-4 pt-4">
            <Skeleton className={`h-16 rounded-2xl ${BONE}`} />
            <MaterialsGridSkeleton />
        </div>
    )
}

export function PartSkeleton() {
    return (
        <PreparationLoading label="Abrindo" className="space-y-3 p-4">
            {["w-1/2", "w-full", "w-11/12", "w-full", "w-4/5", "w-full", "w-2/3"].map((width, i) => (
                <Skeleton key={i} className={`h-4 ${width} ${BONE}`} />
            ))}
        </PreparationLoading>
    )
}

export function ViewerSkeleton() {
    return (
        <div className="space-y-4">
            <Skeleton className={`h-16 rounded-2xl ${BONE}`} />
            <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
                <Skeleton className={`h-72 rounded-xl ${BONE}`} />
                <div className="rounded-xl border border-white/10 bg-white/[0.03]">
                    <PartSkeleton />
                </div>
            </div>
        </div>
    )
}
