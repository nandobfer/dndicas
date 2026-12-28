import type { KeyboardEventHandler, ReactNode } from "react"
import { motion, useIsPresent } from "framer-motion"
import { X, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { WindowMotion } from "@/components/motion/window-motion"
import { cn } from "@/core/utils"
import { useTableLayout } from "../../hooks/useTableLayout"
import { useDock } from "../../table/dock"

/**
 * Moldura única dos painéis presos ao mapa. À esquerda, ao lado da barra de ferramentas; à direita, o histórico.
 * - `dock="options"`: opções da ferramenta em uso; em tela pequena, abrem e fecham pelo dock, sem desmontar.
 * - `dock="tool"`: painel aberto por uma ferramenta do mestre; em tela pequena, fica acima da faixa de modo.
 * - `returnsFocus`: clicar numa opção com o mouse ou o dedo devolve o foco ao mapa, para os atalhos seguirem valendo.
 * - `dock="annotation"`: editor de texto do mapa, um diálogo que sobe com o teclado virtual.
 * Dentro de `AnimatePresence` ele sai com transição, já sem foco nem clique; quando quem o contém some, sai na hora.
 */
export function ToolPanel({
    title,
    Icon,
    label = title,
    dock = "options",
    side = "left",
    returnsFocus,
    close,
    closeLabel = `Fechar ${title.toLowerCase()}`,
    footer,
    className,
    onKeyDown,
    children,
}: {
    title: string
    Icon: LucideIcon
    label?: string
    dock?: "options" | "tool" | "annotation" | "none"
    side?: "left" | "right"
    returnsFocus?: boolean
    close?: () => void
    closeLabel?: string
    footer?: ReactNode
    className?: string
    onKeyDown?: KeyboardEventHandler
    children: ReactNode
}) {
    const { compact } = useTableLayout(),
        { panel, table } = useDock(),
        docked = dock === "options",
        shown = !docked || !compact || !table || panel === "options"
    const leaving = !useIsPresent(),
        away = { opacity: 0, x: side === "left" ? -8 : 8 },
        // O Motion só aplica `display: none` ao terminar a transição.
        display = docked ? { display: shown ? "flex" : "none" } : {}
    return (
        <WindowMotion>
            <motion.section
                inert={leaving || !shown}
                initial={{ ...away, ...display }}
                animate={{ ...(shown ? { opacity: 1, x: 0 } : away), ...display }}
                exit={{ ...away, ...display }}
                transition={{ duration: 0.15, ease: "easeOut" }}
                role={dock === "annotation" ? "dialog" : undefined}
                aria-label={label}
                data-table-panel-of={docked ? "options" : undefined}
                data-table-tool-panel={dock === "tool" ? "" : undefined}
                data-table-annotation={dock === "annotation" ? "" : undefined}
                data-returns-focus={returnsFocus ? "" : undefined}
                className={cn(
                    "pointer-events-auto absolute top-[calc(var(--table-top,0px)_+_0.5rem)] z-20 flex max-h-[calc(100%_-_var(--table-top,0px)_-_var(--table-bottom,0px)_-_1rem)] flex-col overflow-hidden rounded-2xl border border-white/15 bg-slate-950/90 text-sm text-white shadow-xl backdrop-blur-xl",
                    side === "left"
                        ? "left-[var(--toolbar-space,4rem)] w-[min(22rem,calc(100%_-_var(--toolbar-space,4rem)_-_1rem))]"
                        : "right-[calc(var(--table-right,0px)_+_0.5rem)] w-[min(22rem,calc(100%_-_1rem))]",
                    className,
                )}
                onKeyDown={onKeyDown}
                onPointerDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.stopPropagation()}
                // Aberto por um botão da barra, o clique ainda subiria até ela pela árvore do React.
                onClick={dock === "tool" ? (e) => e.stopPropagation() : undefined}
            >
                <header className="flex min-h-11 shrink-0 items-center gap-2 border-b border-white/10 py-1.5 pl-3 pr-1.5">
                    <Icon className="size-4 shrink-0 text-primary" aria-hidden />
                    <h2 className="mr-auto min-w-0 truncate text-sm font-semibold">{title}</h2>
                    {close && (
                        <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={closeLabel} onClick={close}>
                            <X aria-hidden />
                        </Button>
                    )}
                </header>
                <div className="@container min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-2">{children}</div>
                {footer}
            </motion.section>
        </WindowMotion>
    )
}
