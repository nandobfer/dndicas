import type { ComponentProps, ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/core/utils"

/**
 * Rodapé sempre à vista. Na `GlassWindow`, que tem rolagem e margem próprias, ele gruda na base com
 * `sticky`: precisa ser filho direto da coluna que rola, porque uma `div` em volta anula o efeito.
 */
export function WindowFooter({
    sticky,
    start,
    status,
    children,
}: {
    sticky?: boolean
    /** Ações à esquerda, como Desfazer e Refazer. */
    start?: ReactNode
    status?: ReactNode
    children?: ReactNode
}) {
    return (
        <div
            className={cn(
                "flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-white/10 bg-popover/95 p-2 backdrop-blur-xl",
                sticky && "sticky -bottom-4 z-10 -mx-4 -mb-4 mt-auto px-4 py-3",
            )}
        >
            {start}
            <span role={status === undefined ? undefined : "status"} className="mr-auto min-w-0 text-xs text-muted-foreground">
                {status}
            </span>
            {children}
        </div>
    )
}

/** Faixa presa ao topo da `GlassWindow`, para o que não pode sair da vista ao rolar. */
export function WindowTop({ className, ...props }: ComponentProps<"div">) {
    return (
        <div
            className={cn("sticky -top-4 z-10 -mx-4 -mt-4 shrink-0 border-b border-white/10 bg-popover/95 px-4 py-3 backdrop-blur-xl", className)}
            {...props}
        />
    )
}

/** Rodapé de quem edita um rascunho: o estado, Descartar e Aplicar. */
export function DraftFooter({
    dirty,
    invalid,
    busy,
    error,
    discard,
    apply,
    sticky,
}: {
    dirty: boolean
    invalid?: boolean
    busy?: boolean
    error?: string
    discard: () => void
    apply: () => void
    sticky?: boolean
}) {
    return (
        <WindowFooter
            sticky={sticky}
            status={
                error ? (
                    <span className="text-red-300">{error}</span>
                ) : invalid ? (
                    "Corrija os campos destacados."
                ) : dirty ? (
                    "Alterações não aplicadas."
                ) : (
                    ""
                )
            }
        >
            <Button type="button" variant="ghost" size="sm" disabled={!dirty || busy} onClick={discard}>
                Descartar
            </Button>
            <Button type="button" size="sm" disabled={!dirty || invalid || busy} onClick={apply}>
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                Aplicar
            </Button>
        </WindowFooter>
    )
}
