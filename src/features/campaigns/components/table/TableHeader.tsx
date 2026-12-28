import { useLayoutEffect, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { ArrowLeft, ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { useTableHeader } from "../../hooks/useTableHeader"
import { useHeaderAlerts } from "../../table/header-alerts"
import { closeDock } from "../../table/dock"

/** Altura da faixa recolhida. Entra em `--table-top` e não muda ao expandir: nada sobre o mapa sai do lugar. */
export const TABLE_HEADER_HEIGHT_VAR = "--table-header-height"

/**
 * Cabeçalho translúcido sobre o mapa. Recolhido, é uma faixa única; as ações aparecem logo abaixo dela e nunca desmontam,
 * porque montam janelas e recebem portais. Fica no `body` para, aberto, passar à frente das janelas (z-48) e atrás dos menus (z-50).
 */
export function TableHeader({
    back,
    campaign,
    title,
    participants,
    call,
    compact,
    children,
}: {
    back: string
    campaign: string
    title: string
    participants: ReactNode
    /** Em tela pequena quem abre a chamada é o dock. */
    call: ReactNode
    compact: boolean
    children: ReactNode
}) {
    const root = useRef<HTMLElement>(null),
        strip = useRef<HTMLDivElement>(null)
    const open = useTableHeader(root, compact),
        alerts = useHeaderAlerts()
    useLayoutEffect(() => {
        const element = strip.current!,
            { style } = document.documentElement
        const publish = () => style.setProperty(TABLE_HEADER_HEIGHT_VAR, `${element.offsetHeight}px`)
        publish()
        const observer = new ResizeObserver(publish)
        observer.observe(element)
        return () => {
            observer.disconnect()
            style.removeProperty(TABLE_HEADER_HEIGHT_VAR)
        }
    }, [])
    return createPortal(
        <header
            ref={root}
            data-table-header
            data-touch-targets
            data-open={open || undefined}
            className={`pointer-events-none fixed inset-x-0 text-white ${open ? "z-[49]" : "z-40"}`}
        >
            <div
                ref={strip}
                data-app-header
                data-table-strip
                className="pointer-events-auto flex items-center gap-2 border-b border-white/10 bg-slate-950/65 py-1 pl-[calc(var(--safe-left)_+_0.5rem)] pr-[calc(var(--safe-right)_+_0.5rem)] backdrop-blur-xl [text-shadow:0_1px_3px_rgb(0_0_0_/_0.9)]"
            >
                <Button asChild variant="ghost" size="sm" className="shrink-0">
                    <Link data-touch-link href={back} aria-label="Voltar ao lobby">
                        <ArrowLeft aria-hidden />
                        {!compact && "Voltar"}
                    </Link>
                </Button>
                <div className="min-w-20 shrink">
                    <p className="truncate text-xs leading-tight text-white/80">{campaign}</p>
                    <h1 className="truncate text-sm font-semibold leading-tight" title={title}>
                        {title}
                    </h1>
                </div>
                <div className="ml-auto flex min-w-0 shrink justify-end">{participants}</div>
                <Button
                    size="sm"
                    variant="ghost"
                    className="relative shrink-0"
                    data-table-header-toggle
                    aria-label="Ações da mesa"
                    aria-expanded={open}
                    aria-controls="campaign-table-actions"
                    aria-describedby="campaign-table-alerts"
                >
                    <ChevronDown aria-hidden data-table-hint className={open ? "rotate-180" : undefined} />
                    {!!alerts.length && (
                        <span
                            aria-hidden
                            data-table-alert={alerts[0]!.live ? "live" : "notice"}
                            className={`absolute right-1 top-1 size-2 rounded-full ring-2 ring-slate-950 ${alerts[0]!.live ? "bg-red-500" : "bg-amber-400"}`}
                        />
                    )}
                </Button>
                <p id="campaign-table-alerts" role="status" className="sr-only">
                    {alerts.map(({ text }) => text).join(". ")}
                </p>
            </div>
            {/* Recolhidas, as ações continuam ao alcance do Tab, que abre a faixa. Sem `inert`: o foco volta a estes botões. */}
            <div
                id="campaign-table-actions"
                data-table-actions
                role="group"
                aria-label="Ações da mesa"
                className={
                    compact
                        ? "contents"
                        : `flex max-h-[60dvh] flex-wrap items-center justify-end gap-1 overflow-y-auto overscroll-contain rounded-b-2xl border-b border-white/10 bg-slate-950/65 py-1.5 pl-[calc(var(--safe-left)_+_0.5rem)] pr-[calc(var(--safe-right)_+_0.5rem)] backdrop-blur-xl transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none ${open ? "pointer-events-auto translate-y-0 opacity-100" : "-translate-y-2 opacity-0"}`
                }
            >
                <div data-table-panel-of="call" className="contents">
                    {call}
                </div>
                {/* Em tela pequena é o painel do dock: escolher uma ação fecha o painel e mostra a janela dela. */}
                <div
                    data-table-panel-of="more"
                    className="contents"
                    onClick={(e) => {
                        if (e.target instanceof Element && e.target.closest("button:not([aria-haspopup=menu]), [role=menuitem]")) closeDock("more")
                    }}
                >
                    {children}
                </div>
            </div>
        </header>,
        document.body,
    )
}
