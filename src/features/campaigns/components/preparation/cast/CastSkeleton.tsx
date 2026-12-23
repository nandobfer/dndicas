"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

const BONE = "bg-white/[0.07]"

export function CastSkeleton() {
    return (
        <PreparationLoading label="Carregando o elenco">
            <Skeleton className={`h-14 rounded-2xl ${BONE}`} />
            <Skeleton className={`h-4 w-32 ${BONE}`} />
            {Array.from({ length: 4 }).map((_, row) => (
                <div key={row} className="flex items-center gap-3 rounded-2xl border border-white/10 p-3">
                    <Skeleton className={`size-12 shrink-0 rounded-xl ${BONE}`} />
                    <div className="flex-1 space-y-2">
                        <Skeleton className={`h-4 w-40 ${BONE}`} />
                        <Skeleton className={`h-3 w-56 max-w-full ${BONE}`} />
                    </div>
                </div>
            ))}
        </PreparationLoading>
    )
}
