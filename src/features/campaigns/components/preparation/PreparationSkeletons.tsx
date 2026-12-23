"use client"
import { Skeleton as Base } from "@/core/ui/skeleton"
import { cn } from "@/core/utils"

function Skeleton({ className }: { className?: string }) {
    return <Base className={cn("bg-white/[0.07]", className)} />
}

/** Invólucro acessível dos skeletons: anuncia o carregamento sem texto solto na tela. */
export function PreparationLoading({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
    return (
        <div role="status" aria-live="polite" aria-busy="true" aria-label={label} className={cn("min-w-0 space-y-4", className)}>
            {children}
        </div>
    )
}

function ToolbarSkeleton({ filters = 1, actions = 1 }: { filters?: number; actions?: number }) {
    return (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <div className="mr-auto flex items-center gap-2">
                <Skeleton className="size-5 rounded-md" />
                <Skeleton className="h-5 w-28" />
                <Skeleton className="h-5 w-7 rounded-full" />
            </div>
            {Array.from({ length: filters }).map((_, i) => (
                <Skeleton key={i} className={cn("h-10 rounded-xl", i ? "w-44" : "w-56")} />
            ))}
            {Array.from({ length: actions }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-36 rounded-lg" />
            ))}
        </div>
    )
}

function SheetCardSkeleton() {
    return (
        <div className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]">
            <div className="h-0.5 w-full bg-white/10" />
            <div className="flex gap-3 p-4">
                <Skeleton className="h-[128px] w-[88px] shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-3">
                    <div className="space-y-1.5">
                        <Skeleton className="h-4 w-2/3" />
                        <Skeleton className="h-3 w-1/2" />
                    </div>
                    <div className="grid grid-cols-6 gap-1">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <Skeleton key={i} className="h-8 rounded" />
                        ))}
                    </div>
                    <div className="space-y-1">
                        <Skeleton className="h-3 w-full" />
                        <Skeleton className="h-1 w-full rounded-full" />
                    </div>
                </div>
            </div>
            <div className="flex items-center gap-2 border-t border-white/10 px-4 py-2">
                <Skeleton className="h-8 w-32 rounded-lg" />
            </div>
        </div>
    )
}

export function CharactersSkeleton({ withToolbar = false }: { withToolbar?: boolean }) {
    return (
        <PreparationLoading label="Carregando personagens">
            {withToolbar && <ToolbarSkeleton filters={0} />}
            <div className="space-y-3">
                <div className="flex items-center gap-2">
                    <Skeleton className="size-8 rounded-full" />
                    <Skeleton className="h-4 w-36" />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <SheetCardSkeleton />
                    <SheetCardSkeleton />
                </div>
            </div>
        </PreparationLoading>
    )
}

export function NpcsSkeleton({ withToolbar = false, rows = 3 }: { withToolbar?: boolean; rows?: number }) {
    return (
        <PreparationLoading label="Carregando NPCs">
            {withToolbar && <ToolbarSkeleton />}
            <div className="space-y-3">
                {Array.from({ length: rows }).map((_, i) => (
                    <div key={i} className="rounded-2xl border border-white/10 bg-black/20">
                        <div className="flex flex-wrap items-center gap-3 p-3">
                            <div className="flex min-w-48 flex-1 items-center gap-3">
                                <Skeleton className="size-12 shrink-0 rounded-full" />
                                <div className="min-w-0 space-y-2">
                                    <Skeleton className="h-4 w-40" />
                                    <Skeleton className="h-3 w-24" />
                                    <Skeleton className="h-1.5 w-56 max-w-full rounded-full" />
                                </div>
                            </div>
                            <Skeleton className="h-9 w-28 rounded-lg" />
                            <Skeleton className="h-9 w-24 rounded-lg" />
                        </div>
                        <div className="flex items-center gap-2 border-t border-white/10 px-3 py-2">
                            <Skeleton className="h-6 w-28 rounded-full" />
                            <Skeleton className="ml-auto h-8 w-24 rounded-lg" />
                            <Skeleton className="size-8 rounded-lg" />
                        </div>
                    </div>
                ))}
            </div>
        </PreparationLoading>
    )
}

export const MAPS_GRID = "grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
export const SCENES_GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,15rem),1fr))] gap-4"
/** Mede a biblioteca, não a tela: ela também abre numa janela da mesa. */
export const LIBRARY_GRID = "grid grid-cols-2 gap-3 @md:grid-cols-3 @4xl:grid-cols-4"

export function MapsSkeleton({ withToolbar = false, cards = 4 }: { withToolbar?: boolean; cards?: number }) {
    return (
        <PreparationLoading label="Carregando mapas">
            {withToolbar && <ToolbarSkeleton filters={2} actions={2} />}
            <div className={MAPS_GRID}>
                {Array.from({ length: cards }).map((_, i) => (
                    <div key={i} className="overflow-hidden rounded-2xl border border-white/10 bg-white/5">
                        <Skeleton className="aspect-video w-full rounded-none" />
                        <div className="space-y-3 p-4">
                            <Skeleton className="h-5 w-3/4" />
                            <div className="space-y-1.5">
                                <Skeleton className="h-3 w-2/3" />
                                <Skeleton className="h-3 w-1/2" />
                            </div>
                            <Skeleton className="h-9 w-full rounded-md" />
                        </div>
                    </div>
                ))}
            </div>
        </PreparationLoading>
    )
}

export function ScenesSkeleton({ withToolbar = false, cards = 3 }: { withToolbar?: boolean; cards?: number }) {
    return (
        <PreparationLoading label="Carregando cenas">
            {withToolbar && <ToolbarSkeleton filters={0} />}
            <div className={SCENES_GRID}>
                {Array.from({ length: cards }).map((_, i) => (
                    <div key={i} className="overflow-hidden rounded-2xl border border-white/15 bg-black/20">
                        <Skeleton className="aspect-video w-full rounded-none" />
                        <div className="space-y-2 p-3">
                            <Skeleton className="h-5 w-2/3" />
                            <Skeleton className="h-3 w-1/2" />
                            <div className="flex gap-2 pt-1">
                                <Skeleton className="h-8 flex-1 rounded-md" />
                                <Skeleton className="h-8 w-24 rounded-md" />
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </PreparationLoading>
    )
}

export function LibraryGridSkeleton({ cards = 8 }: { cards?: number }) {
    return (
        <div className={LIBRARY_GRID}>
            {Array.from({ length: cards }).map((_, i) => (
                <div key={i} className="min-w-0 space-y-2 rounded-xl border border-white/10 bg-white/5 p-2">
                    <Skeleton className="aspect-square w-full rounded-lg" />
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                </div>
            ))}
        </div>
    )
}

export function JobsSkeleton({ rows = 3 }: { rows?: number }) {
    return (
        <PreparationLoading label="Carregando gerações" className="space-y-2">
            {Array.from({ length: rows }).map((_, i) => (
                <div key={i} className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
                    <Skeleton className="h-4 w-40" />
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="ml-auto h-8 w-28 rounded-md" />
                </div>
            ))}
        </PreparationLoading>
    )
}

export function LibrarySkeleton({ withToolbar = false, label = "Carregando biblioteca" }: { withToolbar?: boolean; label?: string }) {
    return (
        <div className="@container">
        <PreparationLoading label={label}>
            {withToolbar && (
                <>
                    <div className="flex flex-wrap gap-1">
                        {["w-28", "w-32", "w-28", "w-24"].map((width, i) => (
                            <Skeleton key={i} className={cn("h-8 rounded-lg", width)} />
                        ))}
                    </div>
                    <ToolbarSkeleton filters={1} actions={2} />
                    <div className="flex flex-wrap gap-2">
                        <Skeleton className="h-8 w-48 rounded-lg" />
                        <Skeleton className="h-8 w-56 rounded-lg" />
                        <Skeleton className="h-8 w-28 rounded-lg" />
                    </div>
                </>
            )}
            <LibraryGridSkeleton />
        </PreparationLoading>
        </div>
    )
}

/** Abertura do lobby: barra de abas e a aba inicial (Personagens) com as proporções reais. */
export function PreparationSkeleton() {
    return (
        <section className="min-w-0 space-y-6 rounded-2xl border border-white/10 bg-black/20 p-4">
            <div className="flex w-full flex-wrap gap-1 rounded-xl bg-muted p-1">
                {["w-32", "w-20", "w-24", "w-20", "w-28"].map((width, i) => (
                    <Skeleton key={i} className={cn("h-8 rounded-lg", width)} />
                ))}
            </div>
            <CharactersSkeleton withToolbar />
        </section>
    )
}
