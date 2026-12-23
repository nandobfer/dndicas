import { useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ArrowDownWideNarrow, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Dices, Flag, Play } from "lucide-react"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import type { ActorView, Command, Snapshot } from "../../combat/schema"
import { CommandButton, WindowTop } from "../window"

/** Rodada, vez atual e os comandos do turno. Para o jogador, a vez só tem nome quando o combatente está na projeção dele. */
export function CombatTurnBar({
    view,
    order,
    owner,
    busy,
    send,
    pending,
    rollPending,
}: {
    view: Snapshot
    order: ActorView[]
    owner: boolean
    busy: boolean
    send: (cmd: Command) => unknown
    /** Quantos ainda podem rolar a iniciativa agora. */
    pending: number
    rollPending: () => void
}) {
    const [ending, confirm] = useState(false)
    const running = view.status === "running",
        active = order.find((a) => a.active)
    return (
        <>
            <WindowTop className="space-y-2">
                <div className="flex min-h-9 items-center gap-3">
                    <h3 className="shrink-0 text-sm font-semibold">{running ? `Rodada ${view.round}` : "Montagem do encontro"}</h3>
                    <div role="status" className="min-w-0 flex-1 text-right text-sm">
                        <AnimatePresence mode="wait" initial={false}>
                            {active && (
                                <motion.span
                                    key={active.id}
                                    initial={{ opacity: 0, y: 6 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -6 }}
                                    transition={{ duration: 0.15 }}
                                    className="block truncate"
                                >
                                    <span className="text-muted-foreground">Vez de </span>
                                    <strong className="text-amber-200">
                                        {active.name}
                                        {active.number ? ` #${active.number}` : ""}
                                    </strong>
                                </motion.span>
                            )}
                        </AnimatePresence>
                    </div>
                </div>
                {owner &&
                    (running ? (
                        <div className="grid grid-cols-2 gap-2">
                            <CommandButton
                                variant="secondary"
                                busy={busy}
                                disabled={view.round === 1 && order[0]?.active}
                                onClick={() => send({ action: "previous" })}
                            >
                                <ChevronLeft aria-hidden /> Turno anterior
                            </CommandButton>
                            <CommandButton busy={busy} onClick={() => send({ action: "next" })}>
                                Próximo turno <ChevronRight aria-hidden />
                            </CommandButton>
                        </div>
                    ) : (
                        <CommandButton className="w-full" busy={busy} disabled={!order.length} onClick={() => send({ action: "start" })}>
                            <Play aria-hidden /> Iniciar combate
                        </CommandButton>
                    ))}
            </WindowTop>
            {owner && (
                <div role="group" aria-label="Comandos do encontro" className="grid gap-2 @[19rem]:grid-cols-2 [&_button]:px-2">
                    {running && (
                        <>
                            <CommandButton variant="outline" busy={busy} disabled={view.round === 1} onClick={() => send({ action: "round-" })}>
                                <ChevronsLeft aria-hidden /> Rodada anterior
                            </CommandButton>
                            <CommandButton variant="outline" busy={busy} onClick={() => send({ action: "round+" })}>
                                <ChevronsRight aria-hidden /> Próxima rodada
                            </CommandButton>
                        </>
                    )}
                    <CommandButton variant="outline" busy={busy} disabled={!pending} onClick={rollPending}>
                        <Dices aria-hidden /> Rolar pendentes
                    </CommandButton>
                    <CommandButton
                        variant="outline"
                        busy={busy}
                        aria-label="Ordenar por iniciativa"
                        title="Ordenar por iniciativa"
                        onClick={() => send({ action: "sort" })}
                    >
                        <ArrowDownWideNarrow aria-hidden /> Ordenar
                    </CommandButton>
                    <CommandButton
                        variant="ghost"
                        busy={busy}
                        className="text-red-300 hover:bg-red-400/10 hover:text-red-200 justify-self-end @[19rem]:col-span-2"
                        onClick={() => confirm(true)}
                    >
                        <Flag aria-hidden /> Encerrar combate
                    </CommandButton>
                </div>
            )}
            <ConfirmDialog
                open={ending}
                onOpenChange={confirm}
                title="Encerrar combate?"
                description="A ordem será descartada. PV, condições, concentração e recursos serão mantidos."
                confirmLabel="Encerrar"
                onConfirm={() => {
                    send({ action: "end" })
                    confirm(false)
                }}
            />
        </>
    )
}
