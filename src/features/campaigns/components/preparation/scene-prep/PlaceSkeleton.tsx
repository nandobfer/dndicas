import { Skeleton } from "@/components/ui/opex/skeleton"

export function PlaceSkeleton() {
    return (
        <div role="status" aria-label="Abrindo o lugar" className="space-y-4 p-4">
            <div className="flex gap-2">
                {Array.from({ length: 5 }, (_, i) => (
                    <Skeleton key={i} className="h-9 w-24 rounded-lg" />
                ))}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {Array.from({ length: 6 }, (_, i) => (
                    <Skeleton key={i} className="aspect-video rounded-xl" />
                ))}
            </div>
        </div>
    )
}
