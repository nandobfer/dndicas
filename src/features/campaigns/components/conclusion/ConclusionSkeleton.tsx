import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../preparation/PreparationSkeletons"

export const ConclusionSkeleton = () => (
    <PreparationLoading label="Carregando o final da história" className="space-y-6">
        <Skeleton className="h-9 w-64 bg-white/[0.07]" />
        <Skeleton className="h-20 rounded-xl bg-white/[0.07]" />
        {[0, 1, 2].map((i) => (
            <div key={i} className="space-y-3">
                <Skeleton className="h-6 w-44 bg-white/[0.07]" />
                <Skeleton className="h-28 rounded-xl bg-white/[0.07]" />
            </div>
        ))}
    </PreparationLoading>
)
