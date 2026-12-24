"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

const BONE = "bg-white/[0.07]"

export function HistorySkeleton() {
    return (
        <PreparationLoading label="Carregando o histórico" className="space-y-4 pt-4">
            <Skeleton className={`h-16 rounded-2xl ${BONE}`} />
            <div className="flex gap-2">
                {[24, 24, 30, 28].map((width, i) => (
                    <Skeleton key={i} className={`h-9 rounded-lg ${BONE}`} style={{ width: `${width / 4}rem` }} />
                ))}
            </div>
            <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                        <div className="flex items-center gap-3">
                            <Skeleton className={`h-5 w-1/3 ${BONE}`} />
                            <Skeleton className={`ml-auto h-5 w-24 rounded-full ${BONE}`} />
                        </div>
                        <Skeleton className={`h-3 w-32 ${BONE}`} />
                        <Skeleton className={`h-3 w-full ${BONE}`} />
                        <Skeleton className={`h-3 w-5/6 ${BONE}`} />
                    </div>
                ))}
            </div>
        </PreparationLoading>
    )
}
