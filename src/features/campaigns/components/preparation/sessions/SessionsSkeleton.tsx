"use client"

import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

const BONE = "bg-white/[0.07]"

export function SessionsSkeleton() {
    return (
        <PreparationLoading label="Carregando as sessões" className="space-y-4 pt-4">
            <Skeleton className={`h-10 w-64 ${BONE}`} />
            {Array.from({ length: 4 }).map((_, row) => (
                <Skeleton key={row} className={`h-24 rounded-2xl ${BONE}`} />
            ))}
        </PreparationLoading>
    )
}

export function ScriptSkeleton() {
    return (
        <PreparationLoading label="Carregando o roteiro" className="space-y-4">
            <Skeleton className={`h-8 w-72 max-w-full ${BONE}`} />
            <SceneBones scenes={3} />
        </PreparationLoading>
    )
}

/** Lugar das cenas que a IA ainda está escrevendo. Quem anuncia o andamento é a barra da preparação. */
export function SceneBones({ scenes }: { scenes: number }) {
    return (
        <div aria-hidden data-testid="scene-bones" className="space-y-4">
            {Array.from({ length: scenes }).map((_, scene) => (
                <div key={scene} className="space-y-3 rounded-2xl border border-white/10 p-4">
                    <Skeleton className={`h-5 w-48 ${BONE}`} />
                    <Skeleton className={`h-16 ${BONE}`} />
                    <Skeleton className={`h-24 ${BONE}`} />
                </div>
            ))}
        </div>
    )
}
