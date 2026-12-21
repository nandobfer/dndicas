"use client"
import type { LucideIcon } from "lucide-react"
import { Loader2 } from "lucide-react"
import { cn } from "@/core/utils"

/** Barra padrão das abas da Preparação: título e contagem, busca e filtros, e ações (a principal por último). */
export function PreparationToolbar({
    icon: Icon,
    title,
    count,
    refreshing = false,
    filters,
    actions,
    className,
}: {
    icon: LucideIcon
    title: string
    count?: number
    refreshing?: boolean
    filters?: React.ReactNode
    actions?: React.ReactNode
    className?: string
}) {
    return (
        <div
            data-testid="preparation-toolbar"
            className={cn("flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3", className)}
        >
            <h3 className="mr-auto flex min-w-0 items-center gap-2 text-base font-semibold text-white">
                <Icon className="size-5 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{title}</span>
                {count !== undefined && (
                    <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-semibold tabular-nums text-white/70" aria-label={`${count} itens`}>
                        {count}
                    </span>
                )}
                {refreshing && <Loader2 className="size-4 animate-spin text-white/50" aria-label="Atualizando" />}
            </h3>
            {filters && <div className="flex min-w-0 flex-wrap items-center gap-2">{filters}</div>}
            {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
    )
}
