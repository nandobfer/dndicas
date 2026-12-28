import { motion, useReducedMotion } from "framer-motion"
import { Dices, History, Loader2, X } from "lucide-react"
import { useLayoutEffect, useRef } from "react"
import { Button } from "@/components/ui/opex/button"
import type { TableDice } from "../../hooks/useCampaignDice"
import { useCampaignDiceHistory } from "../../hooks/useCampaignDiceHistory"
import type { Campaign } from "../../types"
import { secrecyLabel } from "../../dice/destination"
import { WindowMotion } from "@/components/motion/window-motion"
import { AnimatedList, WindowError, WindowSkeleton, WindowState } from "../window"
import { TableDiceHistoryCard } from "./TableDiceHistoryCard"

export function HistoryButton({ open, toggle }: { open: boolean; toggle: () => void }) {
    return (
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={toggle}>
            <History /> Histórico de rolagens
        </Button>
    )
}

export function SceneLessHistory({ campaign, close }: { campaign: Campaign; close: () => void }) {
    const history = useCampaignDiceHistory(campaign, "")
    return <TableDiceHistory d={{ history, rolling: [], secrecy: (entry) => secrecyLabel(entry, campaign) }} close={close} />
}

export function TableDiceHistory({ d, close }: { d: Pick<TableDice, "history" | "rolling" | "secrecy">; close: () => void }) {
    const { query, items, lost } = d.history,
        failed = query.isError || d.history.failure
    const reduced = useReducedMotion()
    const panel = useRef<HTMLElement>(null)
    useLayoutEffect(() => {
        const trigger = document.activeElement
        const node = panel.current
        node?.focus({ preventScroll: true })
        return () => {
            if (trigger instanceof HTMLElement && node?.contains(document.activeElement)) trigger.focus({ preventScroll: true })
        }
    }, [])
    return (
        <WindowMotion>
        <motion.aside
            ref={panel}
            tabIndex={-1}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.18 }}
            aria-label="Histórico de dados"
            data-table-history
            className="pointer-events-auto absolute right-[calc(var(--table-right,0px)_+_0.75rem)] top-[calc(var(--table-top,0px)_+_0.5rem)] z-30 flex max-h-[max(9rem,min(80dvh,calc(100%_-_var(--table-top,0px)_-_var(--dice-space,1rem)_-_0.5rem)))] w-80 max-w-[calc(100%-5rem)] [html[data-table-compact]_&]:left-[calc(var(--table-left,0px)_+_0.5rem)] [html[data-table-compact]_&]:w-auto [html[data-table-compact]_&]:max-w-none flex-col overflow-hidden rounded-2xl border border-white/15 bg-slate-950/90 text-sm text-white shadow-xl outline-none backdrop-blur-xl"
            onKeyDown={(e) => {
                if (e.key === "Escape") {
                    e.stopPropagation()
                    close()
                }
            }}
        >
            <header className="flex min-h-11 shrink-0 items-center gap-2 border-b border-white/10 py-1.5 pl-3 pr-1.5">
                <History className="size-4 shrink-0 text-primary" aria-hidden />
                <h2 className="mr-auto min-w-0 truncate text-sm font-semibold">Histórico de dados</h2>
                <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="Fechar histórico" onClick={close}>
                    <X aria-hidden />
                </Button>
            </header>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain touch-pan-y p-2">
                {lost ? (
                    <WindowError>Acesso ao histórico indisponível</WindowError>
                ) : (
                    <>
                        {failed && !!items.length && (
                            <WindowError retry={d.history.refresh} busy={query.isFetching}>
                                O histórico pode estar desatualizado.
                            </WindowError>
                        )}
                        <WindowState
                            loading={query.isLoading && !items.length}
                            skeleton={<WindowSkeleton label="Carregando histórico…" className="h-20" />}
                            error={failed && !items.length && "Não foi possível carregar o histórico."}
                            retry={d.history.refresh}
                            empty={!items.length && { icon: Dices, title: "Nenhuma rolagem nesta campanha" }}
                        >
                            <AnimatedList items={items} keyOf={(entry) => entry.result.rollId} label="Rolagens">
                                {(entry) => (
                                    <TableDiceHistoryCard entry={entry} rolling={d.rolling.includes(entry.result.rollId)} secrecy={d.secrecy(entry)} />
                                )}
                            </AnimatedList>
                        </WindowState>
                        {query.hasNextPage && (
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="w-full"
                                aria-disabled={query.isFetching}
                                onClick={() => {
                                    if (!query.isFetching) void query.fetchNextPage()
                                }}
                            >
                                {query.isFetchingNextPage && <Loader2 className={reduced ? undefined : "animate-spin"} aria-hidden />}
                                Carregar anteriores
                            </Button>
                        )}
                    </>
                )}
            </div>
        </motion.aside>
        </WindowMotion>
    )
}
