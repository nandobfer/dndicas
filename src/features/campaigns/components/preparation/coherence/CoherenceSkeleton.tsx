import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

export function CoherenceSkeleton() {
    return (
        <PreparationLoading label="Conferindo a preparação" className="pt-4">
            <Skeleton className="h-20 rounded-2xl bg-white/[0.07]" />
            <Skeleton className="h-16 rounded-xl bg-white/[0.07]" />
            <div className="space-y-3">
                {[0, 1, 2].map((item) => (
                    <Skeleton key={item} className="h-44 rounded-xl bg-white/[0.07]" />
                ))}
            </div>
        </PreparationLoading>
    )
}
export function SimulationSkeleton() {
    return (
        <PreparationLoading label="Carregando a simulação">
            <Skeleton className="h-10 bg-white/[0.07]" />
            <Skeleton className="h-28 bg-white/[0.07]" />
            <Skeleton className="h-28 bg-white/[0.07]" />
        </PreparationLoading>
    )
}
