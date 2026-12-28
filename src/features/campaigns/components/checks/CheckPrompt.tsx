import { useContext, useEffect, useState, type ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { Ban, Check, ChevronDown, ChevronUp, Dices, EyeOff, Lock, X } from "lucide-react"
import { WindowMotion } from "@/components/motion/window-motion"
import { Button } from "@/components/ui/opex/button"
import { CheckModifierChips } from "@/features/campaign-shared/components/check-modifiers"
import { audience, checkParts, modeLabels } from "../../checks/presentation"
import { checkTitle, isBlind, type CheckTargetView, type CheckView } from "../../checks/schema"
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
        [seen, see] = useState<string[]>([]),
        [closed, setClosed] = useState<string[]>([])
    const rows = campaign.me.role === "owner" ? [] : (checks?.items ?? []).flatMap((check) => check.targets.map((target) => ({ check, target })))
    const pending = rows.filter((r) => r.target.status === "pending")
    const initiatives = pending.every((r) => r.check.kind === "initiative")
    const open = pending.map((r) => r.target.operation).join()
    useEffect(() => {
        if (!open) return
        see((prev) => [...new Set([...prev, ...open.split(",")])])
    }, [open])
    // O desfecho só aparece para quem acompanhou o pedido. Ao entrar de novo, os encerrados ficam no histórico,
    // menos o teste às cegas: o jogador não o vê no histórico, então a confirmação fica aqui até ser fechada.
    const shown = rows.filter(({ check, target }) => {
        const { operation, status, dismissed } = target
        if (status === "pending") return true
        return (isBlind(check, target) || seen.includes(operation)) && !dismissed && !closed.includes(operation)
    })
    /** O fechamento do teste às cegas fica no servidor, para valer nas outras abas e ao recarregar. Os demais só voltam nesta tela. */
    async function close(check: CheckView, target: CheckTargetView) {
        const { operation } = target
        setClosed((prev) => [...prev, operation])
        if (isBlind(check, target) && !(await checks?.dismiss(check.id, operation))) setClosed((prev) => prev.filter((id) => id !== operation))
    }
    if (!checks || !shown.length) return null
    return (
        <WindowMotion>
        <section
            aria-label="Testes pedidos pelo mestre"
            className="pointer-events-auto [html[data-table-compact]_&]:max-w-[calc(100%_-_4.5rem)] absolute bottom-[calc(var(--dice-space,4rem)_+_0.5rem)] left-[var(--toolbar-space,4rem)] z-20 flex max-h-[min(24rem,45%)] w-80 max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_0.5rem)] flex-col overflow-hidden rounded-2xl border border-amber-300/50 bg-slate-950/90 text-sm text-white shadow-xl backdrop-blur-xl xl:bottom-[calc(var(--table-bottom,0px)_+_1rem)]"
        >
            <button
                type="button"
                aria-expanded={!folded}
                className="flex min-h-11 shrink-0 items-center gap-2 px-3 py-2 text-left font-semibold outline-none hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => fold(!folded)}
            >
                <Dices className="size-4 shrink-0 text-amber-300" aria-hidden />
                <span role="status" className="grow">
                    {!pending.length ? "Testes" : initiatives ? "Iniciativa pedida" : pending.length === 1 ? "1 teste pedido" : `${pending.length} testes pedidos`}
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
                                    close={() => void close(check, target)}
                                />
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            )}
        </section>
        </WindowMotion>
    )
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
                    <Button size="icon" variant="ghost" className="size-8 shrink-0" aria-label={`Fechar ${title}`} disabled={disabled && isBlind(check, target)} onClick={close}>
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
                        {check.kind === "initiative" ? "A mesa inteira verá o resultado, que entra na ordem do combate." : audience[check.visibility]}
                    </p>
                    <Button className="w-full" aria-label={`Rolar ${title}`} disabled={disabled || busy} onClick={roll}>
                        <Dices />
                        {busy ? "Aguardando confirmação…" : "Rolar"}
                    </Button>
                </>
            )}
            {status === "cancelled" && (
                <p className="flex items-center gap-1 text-xs text-white/70">
                    <Ban className="size-3.5" aria-hidden /> {check.kind === "initiative" ? "Pedido encerrado." : "Teste cancelado."}
                </p>
            )}
            {status === "done" && (result ? <CheckOutcome target={target} rolling={rolling} /> : <p className="flex items-center gap-1 text-xs"><Check className="size-3.5 text-emerald-300" aria-hidden /> Resultado enviado ao mestre.</p>)}
        </article>
    )
}
