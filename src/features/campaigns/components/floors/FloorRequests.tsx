import { useLayoutEffect, useRef } from "react"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { Check, DoorOpen, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import {
    GlassDropdownMenu,
    GlassDropdownMenuContent,
    GlassDropdownMenuGroup,
    GlassDropdownMenuItem,
    GlassDropdownMenuLabel,
    GlassDropdownMenuTrigger,
} from "@/components/ui/glass-dropdown-menu"
import { fadeUp } from "@/components/motion/presets"
import type { CampaignFloors } from "../../hooks/useCampaignFloors"
import type { Campaign } from "../../types"
import { useHeaderAlert } from "../../table/header-alerts"

/** Pedidos de travessia para o mestre, de qualquer andar que ele esteja vendo. Ficam à direita, abaixo do botão de voltar do "Ver como", e rolam quando não cabem acima dos controles da base. Os `--requests-*` vêm do painel de vídeos, para os pedidos não cobrirem a barra dele. */
export function FloorRequests({ campaign, floors: { state, busy, send } }: { campaign: Campaign; floors: CampaignFloors }) {
    const reduced = useReducedMotion()
    if (campaign.me.role !== "owner" || !state) return null
    const name = (id?: string) => state.floors.find((f) => f.id === id)?.name ?? "outro andar"
    return (
        <div className="pointer-events-auto absolute right-[calc(var(--table-right,0px)_+_0.5rem_+_var(--requests-right,0px))] top-[calc(var(--table-top,0px)_+_var(--table-watch,0px)_+_0.5rem_+_var(--requests-top,0px))] z-40 flex w-[var(--requests-width,18rem)] max-w-[calc(100%_-_var(--table-left,0px)_-_var(--table-right,0px)_-_1rem)] max-h-[max(var(--requests-least,4rem),calc(100%_-_var(--table-top,0px)_-_var(--table-watch,0px)_-_var(--table-floor,0px)_-_0.5rem_-_var(--requests-top,0px)_-_var(--requests-bottom,0px)))] flex-col gap-2 overflow-y-auto overscroll-contain" aria-live="polite">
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
        </div>
    )
}

const focusActions = () => document.querySelector<HTMLElement>("[data-table-header-toggle]")?.focus({ preventScroll: true })

/** Os mesmos pedidos no cabeçalho, para quando a lista cobriria a barra do painel de vídeos. O ícone do cabeçalho avisa que eles existem. */
export function FloorRequestsMenu({ campaign, floors }: { campaign: Campaign; floors: CampaignFloors }) {
    const count = campaign.me.role === "owner" ? (floors.state?.requests.length ?? 0) : 0
    useHeaderAlert("floor-requests", count > 0 && `Pedidos de travessia: ${count}`)
    return count > 0 && <RequestsMenu campaign={campaign} floors={floors} />
}
/** Só existe com pedidos. Quando some ou se esconde com o foco nele, o foco vai para "Ações da mesa", que nunca sai do cabeçalho. */
function RequestsMenu({ campaign, floors: { state, busy, send } }: { campaign: Campaign; floors: CampaignFloors }) {
    const trigger = useRef<HTMLButtonElement>(null),
        rightClicked = useRef(false)
    // Esta limpeza roda antes de o botão sair do DOM, ainda com o foco.
    useLayoutEffect(() => {
        const button = trigger.current
        return () => {
            if (button && button === document.activeElement) focusActions()
        }
    }, [])
    const requests = state?.requests ?? []
    const name = (id?: string) => state?.floors.find((f) => f.id === id)?.name ?? "outro andar"
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <Button ref={trigger} size="sm" variant="outline">
                    <DoorOpen className="text-primary" />
                    Pedidos de travessia: {requests.length}
                </Button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent
                align="start"
                collisionPadding={8}
                onInteractOutside={({ detail: { originalEvent: e } }) => {
                    // A mesma regra do Radix: dispensado com o botão direito (ou Ctrl + clique), o menu não devolve o foco.
                    rightClicked.current = "button" in e && (e.button === 2 || (e.button === 0 && e.ctrlKey))
                }}
                onCloseAutoFocus={(e) => {
                    const keep = rightClicked.current
                    rightClicked.current = false
                    // Em tela pequena, responder fecha as ações e esconde o botão; e o pedido pode sumir com o menu aberto. Nos dois casos o botão não recebe o foco.
                    if (keep || document.activeElement !== document.body) return
                    e.preventDefault()
                    trigger.current?.focus()
                    if (document.activeElement === document.body) focusActions()
                }}
                className="max-h-[var(--radix-dropdown-menu-content-available-height)] w-72 overflow-auto overscroll-contain bg-slate-950/90"
            >
                {requests.map((r) => {
                    const who = campaign.members.find((m) => m.id === r.memberId)?.name ?? "Participante"
                    return (
                        <GlassDropdownMenuGroup key={r.operation} aria-label={`Pedido de ${who}`}>
                            <GlassDropdownMenuLabel className="break-words font-normal">
                                <strong>{who}</strong> quer levar {r.tokens.join(", ")} por {r.passage ?? "uma passagem"}: {name(r.from)} → {name(r.to)}
                            </GlassDropdownMenuLabel>
                            <GlassDropdownMenuItem className="min-h-11" disabled={busy} onSelect={() => send({ action: "approve", target: r.operation })}>
                                <Check />
                                Liberar
                            </GlassDropdownMenuItem>
                            <GlassDropdownMenuItem className="min-h-11" disabled={busy} onSelect={() => send({ action: "refuse", target: r.operation })}>
                                <X />
                                Recusar
                            </GlassDropdownMenuItem>
                        </GlassDropdownMenuGroup>
                    )
                })}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}
