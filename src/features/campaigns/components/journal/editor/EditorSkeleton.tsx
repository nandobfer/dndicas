import { Skeleton } from "@/core/ui/skeleton"

/** Mesma moldura do editor: barra de ferramentas e linhas de texto. */
export function EditorSkeleton({ compact = false }: { compact?: boolean }) {
    return (
        <div className="rounded-lg border border-white/10 bg-white/[0.03] motion-reduce:[&_*]:animate-none" role="status" data-testid="journal-editor-skeleton">
            <span className="sr-only">Carregando o editor…</span>
            <div className="flex gap-1.5 border-b border-white/10 p-1.5">
                {Array.from({ length: 8 }, (_, index) => (
                    <Skeleton key={index} className="size-8 rounded-md" />
                ))}
            </div>
            <div className={compact ? "min-h-20 space-y-2.5 p-3" : "min-h-48 space-y-2.5 p-3"}>
                <Skeleton className="h-3 w-11/12" />
                <Skeleton className="h-3 w-full" />
                {!compact && <Skeleton className="h-3 w-2/3" />}
            </div>
        </div>
    )
}
