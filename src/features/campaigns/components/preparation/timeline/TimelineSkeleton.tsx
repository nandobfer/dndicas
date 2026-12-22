"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

const LANES = [3, 2, 3]

export function TimelineSkeleton() {
    return (
        <PreparationLoading label="Carregando a linha do tempo" className="pt-4">
            <Skeleton className="h-16 rounded-2xl bg-white/[0.07]" />
            <div className="flex gap-4 overflow-hidden rounded-2xl border border-white/10 bg-black/20 p-4">
                {LANES.map((rows, i) => (
                    <div key={i} className="w-64 shrink-0 space-y-3 rounded-xl border border-white/10 p-3">
                        <Skeleton className="h-5 w-32 bg-white/[0.07]" />
                        {Array.from({ length: rows }).map((_, row) => (
                            <Skeleton key={row} className="h-20 rounded-lg bg-white/[0.07]" />
                        ))}
                    </div>
                ))}
            </div>
        </PreparationLoading>
    )
}
