import { Skeleton } from "@/components/ui/opex/skeleton"
import { PreparationLoading } from "../PreparationSkeletons"

const box = "bg-white/[0.07]"
export function EncounterSkeleton() {
    return (
        <PreparationLoading label="Abrindo o encontro">
            <Skeleton className={`h-14 rounded-2xl ${box}`} />
            <Skeleton className={`h-10 rounded-xl ${box}`} />
            <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <Skeleton className={`h-80 rounded-2xl ${box}`} />
                <Skeleton className={`h-80 rounded-2xl ${box}`} />
            </div>
        </PreparationLoading>
    )
}
