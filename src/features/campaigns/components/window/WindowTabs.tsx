import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react"
import { motion } from "framer-motion"
import type { LucideIcon } from "lucide-react"

export type WindowTab<T extends string> = {
    id: T
    label: string
    Icon: LucideIcon
    /** Contagem ao lado do nome. */
    badge?: number
    content: ReactNode
}

/**
 * Abas das janelas da mesa, com a cor primária na ativa. Com `keep`, as outras continuam montadas e escondidas, para o
 * que foi preenchido nelas não se perder.
 */
export function WindowTabs<T extends string>({
    label,
    tabs,
    active,
    onSelect,
    keep,
    wrap,
}: {
    label: string
    tabs: readonly WindowTab<T>[]
    active: T
    onSelect: (id: T) => void
    keep?: boolean
    /** Duas colunas, quando os nomes não cabem numa linha só. */
    wrap?: boolean
}) {
    const id = useId(),
        list = useRef<HTMLDivElement>(null)
    // A aba saiu de cena com o foco dentro dela: ele passa para o nome da aba que entrou.
    useLayoutEffect(() => {
        if (document.activeElement?.closest("[role=tabpanel]")?.hasAttribute("hidden"))
            list.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus({ preventScroll: true })
    }, [active])
    const walk = (e: KeyboardEvent) => {
        const at = tabs.findIndex((t) => t.id === active)
        const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key]
        if (to === undefined) return
        e.preventDefault()
        const next = (to + tabs.length) % tabs.length
        onSelect(tabs[next].id)
        list.current?.querySelectorAll<HTMLElement>("[role=tab]")[next].focus()
    }
    return (
        <div className="@container flex min-w-0 grow flex-col gap-3">
            <div
                ref={list}
                role="tablist"
                aria-label={label}
                onKeyDown={walk}
                className={`grid shrink-0 gap-1 rounded-xl bg-muted p-1 ${wrap ? "grid-cols-2" : tabs.length > 3 ? "auto-cols-auto grid-flow-col" : "auto-cols-fr grid-flow-col"}`}
            >
                {tabs.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        role="tab"
                        id={`${id}-tab-${t.id}`}
                        aria-selected={t.id === active}
                        aria-controls={`${id}-panel-${t.id}`}
                        tabIndex={t.id === active ? 0 : -1}
                        onClick={() => onSelect(t.id)}
                        className="flex min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-muted-foreground outline-none transition-colors hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-primary aria-selected:text-primary-foreground"
                    >
                        {/* Em janela estreita, três abas ou mais só cabem inteiras sem o ícone. */}
                        <t.Icon className={`size-4 shrink-0 ${wrap || tabs.length < 3 ? "" : tabs.length > 3 ? "@max-lg:hidden" : "@max-sm:hidden"}`} aria-hidden />
                        <span className="min-w-0 truncate">{t.label}</span>
                        {!!t.badge && <span className="rounded-full bg-background/30 px-1.5 text-[11px] tabular-nums">{t.badge}</span>}
                    </button>
                ))}
            </div>
            {tabs.map(
                (t) =>
                    (keep || t.id === active) && (
                        <motion.div
                            key={t.id}
                            role="tabpanel"
                            id={`${id}-panel-${t.id}`}
                            aria-labelledby={`${id}-tab-${t.id}`}
                            hidden={t.id !== active}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: t.id === active ? 1 : 0 }}
                            transition={{ duration: 0.15 }}
                            className="flex min-w-0 grow flex-col gap-3 [&[hidden]]:hidden"
                        >
                            {t.content}
                        </motion.div>
                    ),
            )}
        </div>
    )
}
