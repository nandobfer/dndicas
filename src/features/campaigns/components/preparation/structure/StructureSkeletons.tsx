"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

const BONE = "bg-white/[0.07]"
export const CAST_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-3"

export function StructureSkeleton() {
    return (
        <PreparationLoading label="Carregando a estruturação" className="space-y-4 pt-4">
            <Skeleton className={`h-16 rounded-2xl ${BONE}`} />
            <div className="flex gap-2">
                {[24, 32, 24, 28].map((width, i) => (
                    <Skeleton key={i} className={`h-9 rounded-lg ${BONE}`} style={{ width: `${width / 4}rem` }} />
                ))}
            </div>
            <div className={CAST_GRID}>
                {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                        <Skeleton className={`h-4 w-2/3 ${BONE}`} />
                        <Skeleton className={`h-3 w-full ${BONE}`} />
                        <Skeleton className={`h-3 w-5/6 ${BONE}`} />
                    </div>
                ))}
            </div>
        </PreparationLoading>
    )
}
