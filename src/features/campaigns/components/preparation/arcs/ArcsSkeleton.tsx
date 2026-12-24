import { Skeleton } from "@/core/ui/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

export function ArcsSkeleton() {
    return (
        <PreparationLoading label="Carregando arcos e tempo" className="pt-4">
            <Skeleton className="h-20 rounded-2xl bg-white/[0.07]" />
            <Skeleton className="h-10 rounded-lg bg-white/[0.07]" />
            <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
                {[0, 1, 2, 3].map((item) => (
                    <Skeleton key={item} className="h-44 rounded-xl bg-white/[0.07]" />
                ))}
            </div>
        </PreparationLoading>
    )
}
