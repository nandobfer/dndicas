import type { ReactNode } from "react"
import { AlertCircle } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { EmptyState, type EmptyStateProps } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"

export function WindowSkeleton({ label = "Carregando…", rows = 3, className = "h-14" }: { label?: string; rows?: number; className?: string }) {
    return (
        <div role="status" className="space-y-2">
            <span className="sr-only">{label}</span>
            {Array.from({ length: rows }, (_, i) => (
                <Skeleton key={i} className={`rounded-xl ${className}`} />
            ))}
        </div>
    )
}

/** Carregando, erro ou vazio no lugar do conteúdo. O erro só toma o lugar quando ainda não há o que mostrar. */
export function WindowState({
    loading,
    skeleton,
    error,
    retry,
    empty,
    children,
}: {
    loading?: boolean
    skeleton?: ReactNode
    error?: string | false | null
    retry?: () => void
    empty?: Pick<EmptyStateProps, "icon" | "title" | "description" | "action"> | false | null
    children?: ReactNode
}) {
    if (error) return <ErrorState size="sm" className="gap-2 py-4" title={error} onRetry={retry} />
    if (loading) return skeleton ?? <WindowSkeleton />
    if (empty) return <EmptyState size="sm" className="gap-2 py-4" {...empty} />
    return children
}

/** Falha de uma ação, ao lado do que a causou, sem tirar o conteúdo da tela. */
export function WindowError({ children, retry, busy }: { children?: ReactNode; retry?: () => void; busy?: boolean }) {
    if (!children) return null
    return (
        <div
            role="alert"
            className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs"
        >
            <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden />
            <span className="mr-auto min-w-0 break-words">{children}</span>
            {retry && (
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={retry}>
                    Tentar novamente
                </Button>
            )}
        </div>
    )
}
