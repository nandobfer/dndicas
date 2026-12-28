import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { DoorOpen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { fadeUp } from "@/components/motion/presets"
import type { CampaignFloors } from "../../hooks/useCampaignFloors"
import type { Campaign } from "../../types"

/** Pedidos de travessia para o mestre, de qualquer andar que ele esteja vendo. Ficam ao lado do zoom, abaixo do botão de voltar do "Ver como", e rolam quando não cabem acima dos controles da base. */
export function FloorRequests({ campaign, floors: { state, busy, send } }: { campaign: Campaign; floors: CampaignFloors }) {
    const reduced = useReducedMotion()
    if (campaign.me.role !== "owner" || !state) return null
    const name = (id?: string) => state.floors.find((f) => f.id === id)?.name ?? "outro andar"
    return (
        <div className="pointer-events-auto absolute right-[calc(var(--table-right,0px)_+_var(--table-zoom,0px)_+_0.5rem)] top-[calc(var(--table-top,0px)_+_var(--table-watch,0px)_+_0.5rem)] z-40 flex w-72 max-w-[calc(100%_-_var(--table-left,0px)_-_var(--table-right,0px)_-_var(--table-zoom,0px)_-_1rem)] max-h-[max(4rem,calc(100%_-_var(--table-top,0px)_-_var(--table-watch,0px)_-_var(--table-floor,0px)_-_0.5rem))] flex-col gap-2 overflow-y-auto overscroll-contain" aria-live="polite">
            <AnimatePresence initial={false}>
                {state.requests.map((r) => (
                    <motion.section
                        key={r.operation}
                        aria-label={`Pedido de ${campaign.members.find((m) => m.id === r.memberId)?.name ?? "participante"}`}
                        variants={reduced ? undefined : fadeUp}
                        initial={reduced ? false : "hidden"}
                        animate={reduced ? undefined : "visible"}
                        exit={reduced ? undefined : "exit"}
                        className="shrink-0 space-y-2 rounded-2xl border border-primary/50 bg-slate-950/90 p-3 text-sm text-white shadow-xl backdrop-blur-xl"
                    >
                        <p className="flex items-start gap-2">
                            <DoorOpen className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                            <span className="min-w-0 break-words">
                                <strong>{campaign.members.find((m) => m.id === r.memberId)?.name ?? "Participante"}</strong> quer levar {r.tokens.join(", ")} por{" "}
                                {r.passage ?? "uma passagem"}: {name(r.from)} → {name(r.to)}
                            </span>
                        </p>
                        <div className="flex justify-end gap-2">
                            <Button size="sm" variant="ghost" disabled={busy} onClick={() => send({ action: "refuse", target: r.operation })}>
                                Recusar
                            </Button>
                            <Button size="sm" disabled={busy} onClick={() => send({ action: "approve", target: r.operation })}>
                                Liberar
                            </Button>
                        </div>
                    </motion.section>
                ))}
            </AnimatePresence>
        </div>
    )
}
