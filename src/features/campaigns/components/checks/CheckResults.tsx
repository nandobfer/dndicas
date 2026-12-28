import { useContext, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Check, ChevronDown, ChevronUp, Dices, X } from "lucide-react"
import { WindowMotion } from "@/components/motion/window-motion"
import { Button } from "@/components/ui/opex/button"
import type { CheckRow } from "../../checks/queue"
import { checkTitle, isBlind } from "../../checks/schema"
import { ChecksContext } from "../../hooks/useCampaignChecks"
import { CheckQueueContext } from "../../hooks/useCheckQueue"
import { DiceContext } from "../../hooks/useCampaignDice"
import { CheckOutcome } from "./CheckOutcome"

/** Desfecho dos testes respondidos. Fica num canto, pode ser recolhido e não impede nenhuma ação na mesa. */
export function CheckResults() {
    const queue = useContext(CheckQueueContext),
        live = useContext(ChecksContext)?.live
    const [folded, fold] = useState(false)
    if (!queue?.outcomes.length) return null
    return (
        <WindowMotion>
            <section
                aria-label="Resultados dos testes"
                className="pointer-events-auto [html[data-table-compact]_&]:max-w-[calc(100%_-_4.5rem)] absolute bottom-[calc(var(--dice-space,4rem)_+_0.5rem)] left-[var(--toolbar-space,4rem)] z-20 flex max-h-[min(24rem,45%)] w-80 max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_0.5rem)] flex-col overflow-hidden rounded-2xl border border-amber-300/50 bg-slate-950/90 text-sm text-white shadow-xl backdrop-blur-xl xl:bottom-[calc(var(--table-bottom,0px)_+_1rem)]"
            >
                <button
                    type="button"
                    aria-expanded={!folded}
                    className="flex min-h-11 shrink-0 items-center gap-2 px-3 py-2 text-left font-semibold outline-none hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    onClick={() => fold(!folded)}
                >
                    <Dices className="size-4 shrink-0 text-amber-300" aria-hidden />
                    <span className="grow">Resultados dos testes</span>
                    <span className="sr-only">{folded ? "Mostrar resultados" : "Recolher resultados"}</span>
                    {folded ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
                </button>
                {!folded && (
                    <div className="space-y-2 overflow-y-auto overscroll-contain px-2 pb-2">
                        <AnimatePresence initial={false}>
                            {queue.outcomes.map((row) => (
                                <motion.div key={row.target.operation} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                                    <Outcome row={row} disabled={!live && isBlind(row.check, row.target)} close={() => void queue.close(row)} />
                                </motion.div>
                            ))}
                        </AnimatePresence>
                    </div>
                )}
            </section>
        </WindowMotion>
    )
}

function Outcome({ row: { check, target }, disabled, close }: { row: CheckRow; disabled: boolean; close: () => void }) {
    const title = checkTitle(check)
    const rolling = !!useContext(DiceContext)?.rolling.includes(target.result?.result.rollId ?? "")
    return (
        <article aria-label={`${title} de ${target.name}`} className="space-y-1.5 rounded-xl border border-white/10 bg-white/5 p-2.5">
            <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                    <strong className="block break-words">{title}</strong>
                    <span className="text-xs text-white/60">{target.name}</span>
                </div>
                <Button size="icon" variant="ghost" className="size-8 shrink-0" aria-label={`Fechar ${title}`} disabled={disabled} onClick={close}>
                    <X />
                </Button>
            </div>
            {check.reason && <p className="break-words text-xs text-white/80">{check.reason}</p>}
            {target.result ? (
                <CheckOutcome target={target} rolling={rolling} />
            ) : (
                <p className="flex items-center gap-1 text-xs">
                    <Check className="size-3.5 text-emerald-300" aria-hidden /> Resultado enviado ao mestre.
                </p>
            )}
        </article>
    )
}
