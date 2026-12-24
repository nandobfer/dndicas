import { Skeleton } from "@/core/ui/skeleton"

/** Mesmo desenho do cartão, enquanto o improviso é preparado ou lido. */
export function ImprovisationSkeleton({ label = "Carregando o improviso" }: { label?: string }) {
    return (
        <div role="status" aria-label={label} className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-3 motion-reduce:[&_*]:animate-none">
            <div className="flex items-start gap-2">
                <Skeleton className="size-4 shrink-0 bg-white/[0.07]" />
                <div className="flex-1 space-y-1.5">
                    <Skeleton className="h-3 w-24 bg-white/[0.07]" />
                    <Skeleton className="h-4 w-48 max-w-full bg-white/[0.07]" />
                </div>
            </div>
            <div className="space-y-2 rounded-xl border border-white/10 p-3">
                <Skeleton className="h-4 w-40 max-w-full bg-white/[0.07]" />
                <Skeleton className="h-3 w-full bg-white/[0.07]" />
                <Skeleton className="h-3 w-3/4 bg-white/[0.07]" />
            </div>
            <div className="flex gap-1.5">
                <Skeleton className="h-8 w-28 bg-white/[0.07]" />
                <Skeleton className="h-8 w-20 bg-white/[0.07]" />
            </div>
        </div>
    )
}
