import { motion } from "framer-motion"
import { History } from "lucide-react"
import { useLayoutEffect, useRef } from "react"
import { Button } from "@/components/ui/opex/button"
import type { TableDice } from "../../hooks/useCampaignDice"
import { useCampaignDiceHistory } from "../../hooks/useCampaignDiceHistory"
import type { Campaign } from "../../types"
import { secrecyLabel } from "../../dice/destination"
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
    const { query, items, lost } = d.history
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
        <motion.aside
            ref={panel}
            tabIndex={-1}
            initial={{ opacity: 0, x: 10 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 10 }}
            transition={{ duration: 0.18 }}
            aria-label="Histórico de dados"
            className="pointer-events-auto absolute right-3 top-2 z-30 flex max-h-[max(9rem,min(80dvh,calc(100%_-_var(--dice-space,1rem)_-_0.5rem)))] w-80 max-w-[calc(100%-5rem)] [html[data-table-compact]_&]:inset-x-2 [html[data-table-compact]_&]:w-auto [html[data-table-compact]_&]:max-w-none flex-col rounded-2xl border border-white/20 bg-slate-950/90 p-3 text-white shadow-xl backdrop-blur-xl"
            onKeyDown={(e) => {
                if (e.key === "Escape") {
                    e.stopPropagation()
                    close()
                }
            }}
        >
            <div className="mb-2 flex items-center justify-between">
                <strong>Histórico de dados</strong>
                <Button size="sm" variant="ghost" onClick={close}>
                    Fechar
                </Button>
            </div>
            <div className="space-y-2 overflow-y-auto overscroll-contain touch-pan-y">
                {lost ? (
                    <p role="alert">Acesso ao histórico indisponível</p>
                ) : query.isLoading ? (
                    "Carregando histórico…"
                ) : query.isError || d.history.failure ? (
                    <Button onClick={d.history.refresh}>Falha ao carregar. Tentar novamente</Button>
                ) : !items.length ? (
                    "Nenhuma rolagem nesta campanha."
                ) : null}
                {items.map((entry) => (
                    <TableDiceHistoryCard
                        key={entry.result.rollId}
                        entry={entry}
                        rolling={d.rolling.includes(entry.result.rollId)}
                        secrecy={d.secrecy(entry)}
                    />
                ))}
                {!lost && query.hasNextPage && (
                    <Button disabled={query.isFetching} onClick={() => void query.fetchNextPage()}>
                        Carregar anteriores
                    </Button>
                )}
            </div>
        </motion.aside>
    )
}
