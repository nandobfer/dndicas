import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { DoorOpen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/core/ui/popover"
import { fadeUp } from "@/components/motion/presets"
import type { CampaignFloors } from "../../hooks/useCampaignFloors"
import type { Campaign } from "../../types"

/** Pedidos de travessia para o mestre, de qualquer andar que ele esteja vendo. Ficam à direita, abaixo do botão de voltar do "Ver como", e rolam quando não cabem acima dos controles da base. Os `--requests-*` vêm do painel de vídeos, para os pedidos não cobrirem a barra dele. Com `tight` não cabe a lista em volta dela, e um botão abre os pedidos. */
export function FloorRequests({ campaign, floors: { state, busy, send }, tight = false }: { campaign: Campaign; floors: CampaignFloors; tight?: boolean }) {
    const reduced = useReducedMotion()
    if (campaign.me.role !== "owner" || !state) return null
    const name = (id?: string) => state.floors.find((f) => f.id === id)?.name ?? "outro andar"
    const count = state.requests.length
    const cards = (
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
                    <div className="flex flex-wrap justify-end gap-2">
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
    )
    return (
        <div className="pointer-events-auto absolute right-[calc(var(--table-right,0px)_+_0.5rem_+_var(--requests-right,0px))] top-[calc(var(--table-top,0px)_+_var(--table-watch,0px)_+_0.5rem_+_var(--requests-top,0px))] z-40 flex w-[var(--requests-width,18rem)] max-w-[calc(100%_-_var(--table-left,0px)_-_var(--table-right,0px)_-_1rem)] max-h-[max(var(--requests-least,4rem),calc(100%_-_var(--table-top,0px)_-_var(--table-watch,0px)_-_var(--table-floor,0px)_-_0.5rem_-_var(--requests-top,0px)_-_var(--requests-bottom,0px)))] flex-col gap-2 overflow-y-auto overscroll-contain" aria-live="polite">
            {!tight ? (
                cards
            ) : count > 0 ? (
                <Popover>
                    <PopoverTrigger className="flex h-11 w-full shrink-0 items-center justify-center gap-0.5 rounded-xl border border-primary/50 bg-slate-950/90 text-xs font-semibold text-white shadow-xl backdrop-blur-xl focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
                        <DoorOpen className="size-4 shrink-0 text-primary" aria-hidden />
                        <span aria-hidden>{count}</span>
                        <span className="sr-only">{count === 1 ? "1 pedido de travessia" : `${count} pedidos de travessia`}</span>
                    </PopoverTrigger>
                    <PopoverContent
                        data-touch-targets
                        aria-label="Pedidos de travessia"
                        collisionPadding={8}
                        className="flex max-h-[var(--radix-popover-content-available-height)] max-w-[calc(100vw_-_1rem)] flex-col gap-2 overflow-y-auto overscroll-contain p-2"
                    >
                        {cards}
                    </PopoverContent>
                </Popover>
            ) : null}
        </div>
    )
}
