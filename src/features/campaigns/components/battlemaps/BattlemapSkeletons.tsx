import { Skeleton } from "@/components/ui/opex/skeleton"

/** Skeletons com a forma real da lista de rascunhos e do rascunho aberto (DND-115). */
export function DraftListSkeleton() {
    return (
        <div className="grid gap-2 sm:grid-cols-2" aria-busy="true" aria-label="Carregando rascunhos" data-testid="battlemap-list-skeleton">
            {[0, 1].map((n) => (
                <div key={n} className="space-y-2 rounded-xl border p-3">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-1/3" />
                </div>
            ))}
        </div>
    )
}
export function DraftSkeleton() {
    return (
        <div className="flex h-full flex-col gap-3" aria-busy="true" aria-label="Carregando rascunho" data-testid="battlemap-draft-skeleton">
            <div className="flex items-center gap-3">
                <Skeleton className="h-6 w-48" />
                <Skeleton className="h-5 w-20 rounded-full" />
            </div>
            <div className="flex gap-2">
                {[0, 1, 2, 3, 4].map((n) => (
                    <Skeleton key={n} className="h-8 flex-1 rounded-full" />
                ))}
            </div>
            <Skeleton className="min-h-80 flex-1 rounded-xl" />
            <div className="flex justify-between">
                <Skeleton className="h-9 w-32" />
                <Skeleton className="h-9 w-40" />
            </div>
        </div>
    )
}
export function ActionsSkeleton() {
    return (
        <div className="flex gap-2" aria-busy="true" aria-label="Consultando disponibilidade" data-testid="battlemap-actions-skeleton">
            <Skeleton className="h-9 w-32" />
            <Skeleton className="h-9 w-40" />
        </div>
    )
}
