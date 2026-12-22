import { useContext, useEffect, useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Ban, ChevronDown, ChevronUp, Dices, EyeOff, Lock, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { CheckModifierChips } from "@/features/campaign-shared/components/check-modifiers"
import { audience, checkParts, modeLabels } from "../../checks/presentation"
import { checkTitle, type CheckTargetView, type CheckView } from "../../checks/schema"
import { ChecksContext, useCampaignChecks } from "../../hooks/useCampaignChecks"
import { DiceContext } from "../../hooks/useCampaignDice"
import { useRoom } from "../../table/realtime/session"
import type { Campaign } from "../../types"
import { CheckOutcome } from "./CheckOutcome"

export function CheckProvider({ campaign, children }: { campaign: Campaign; children: ReactNode }) {
    const checks = useCampaignChecks(campaign, useRoom())
    return <ChecksContext.Provider value={checks}>{children}</ChecksContext.Provider>
}

/** Testes pedidos ao jogador. Fica num canto, pode ser recolhido e não impede nenhuma ação na mesa. */
export function CheckPrompt({ campaign }: { campaign: Campaign }) {
    const checks = useContext(ChecksContext)
    const [folded, fold] = useState(false),
        [seen, see] = useState<string[]>([])
    const { closed, close } = useClosedChecks(campaign)
    const rows = campaign.me.role === "owner" ? [] : (checks?.items ?? []).flatMap((check) => check.targets.map((target) => ({ check, target })))
    const pending = rows.filter((r) => r.target.status === "pending")
    const open = pending.map((r) => r.target.operation).join()
    useEffect(() => {
        if (!open) return
        see((prev) => [...new Set([...prev, ...open.split(",")])])
    }, [open])
    // O desfecho só aparece para quem acompanhou o pedido. Ao entrar de novo, os encerrados ficam no histórico,
    // menos o teste às cegas: o jogador não o vê no histórico, então a confirmação fica aqui até ser fechada.
    const shown = rows.filter(({ check, target: { operation, status } }) => {
        if (status === "pending") return true
        const blind = check.visibility === "secret" && status === "done"
        return (blind || seen.includes(operation)) && !closed.includes(operation)
    })
    if (!checks || !shown.length) return null
    return (
        <section
            aria-label="Testes pedidos pelo mestre"
            className="pointer-events-auto absolute bottom-[calc(var(--dice-space,4rem)_+_0.5rem)] left-[var(--toolbar-space,4rem)] z-20 flex max-h-[min(24rem,45%)] w-80 max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_0.5rem)] flex-col overflow-hidden rounded-2xl border border-amber-300/50 bg-slate-950/90 text-sm text-white shadow-xl backdrop-blur-xl xl:bottom-4"
        >
            <button
                type="button"
                aria-expanded={!folded}
                className="flex items-center gap-2 px-3 py-2 text-left font-semibold hover:bg-white/5"
                onClick={() => fold(!folded)}
            >
                <Dices className="size-4 text-amber-300" aria-hidden />
                <span role="status" className="grow">
                    {pending.length ? `${pending.length === 1 ? "1 teste pedido" : `${pending.length} testes pedidos`}` : "Testes"}
                </span>
                <span className="sr-only">{folded ? "Mostrar testes" : "Recolher testes"}</span>
                {folded ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
            </button>
            {!folded && (
                <div className="space-y-2 overflow-y-auto overscroll-contain px-2 pb-2">
                    <AnimatePresence initial={false}>
                        {shown.map(({ check, target }) => (
                            <motion.div key={target.operation} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                                <CheckCard
                                    check={check}
                                    target={target}
                                    busy={checks.busy.includes(target.operation)}
                                    disabled={!checks.live}
                                    roll={() => void checks.roll(check.id, target.operation)}
                                    close={() => close(target.operation)}
                                />
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            )}
        </section>
    )
}

/** Confirmações fechadas neste navegador, para não voltarem ao recarregar. */
function useClosedChecks(c: Campaign) {
    const key = `campaign-checks-closed:${c.me.userId}:${c.id}`
    const [closed, set] = useState<string[]>(() => {
        try {
            const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
            return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []
        } catch {
            return []
        }
    })
    function close(operation: string) {
        const next = [...closed, operation].slice(-200)
        set(next)
        try {
            localStorage.setItem(key, JSON.stringify(next))
        } catch {
            // Sem armazenamento, vale só até recarregar.
        }
    }
    return { closed, close }
}

type CardProps = { check: CheckView; target: CheckTargetView; busy: boolean; disabled: boolean; roll: () => void; close: () => void }
function CheckCard({ check, target, busy, disabled, roll, close }: CardProps) {
    const { status, result } = target
    const title = checkTitle(check)
    const rolling = !!useContext(DiceContext)?.rolling.includes(result?.result.rollId ?? "")
    const Audience = check.visibility === "secret" ? EyeOff : Lock
    return (
        <article aria-label={`${title} de ${target.name}`} className="space-y-1.5 rounded-xl border border-white/10 bg-white/5 p-2.5">
            <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                    <strong className="block break-words">{title}</strong>
                    <span className="text-xs text-white/60">{target.name}</span>
                </div>
                {status !== "pending" && (
                    <Button size="icon" variant="ghost" className="size-7" aria-label={`Fechar ${title}`} onClick={close}>
                        <X />
                    </Button>
                )}
            </div>
            {check.reason && <p className="break-words text-xs text-white/80">{check.reason}</p>}
            {status === "pending" && (
                <>
                    <div className="flex flex-wrap items-center gap-1">
                        <span className="rounded-md border border-white/20 bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold">d20</span>
                        <CheckModifierChips parts={checkParts(target.parts ?? check.modifierParts)} />
                        {check.mode !== "normal" && (
                            <span className={`text-xs font-bold ${check.mode === "advantage" ? "text-emerald-300" : "text-red-300"}`}>
                                {modeLabels[check.mode]}
                            </span>
                        )}
                        {check.dc !== undefined && <span className="text-xs font-bold">CD {check.dc}</span>}
                    </div>
                    <p className="flex items-center gap-1 text-xs text-white/70">
                        {check.visibility !== "public" && <Audience className="size-3.5 shrink-0" aria-hidden />}
                        {audience[check.visibility]}
                    </p>
                    <Button className="w-full" aria-label={`Rolar ${title}`} disabled={disabled || busy} onClick={roll}>
                        <Dices />
                        {busy ? "Aguardando confirmação…" : "Rolar"}
                    </Button>
                </>
            )}
            {status === "cancelled" && (
                <p className="flex items-center gap-1 text-xs text-white/70">
                    <Ban className="size-3.5" aria-hidden /> Teste cancelado.
                </p>
            )}
            {status === "done" && (result ? <CheckOutcome target={target} rolling={rolling} /> : <p className="text-xs">Resultado enviado ao mestre.</p>)}
        </article>
    )
}
