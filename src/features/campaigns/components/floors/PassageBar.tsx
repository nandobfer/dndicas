import { useState } from "react"
import { ArrowDown, ArrowLeftRight, ArrowUp, Lock } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { crossings, crossLabel } from "../../floors/view"
import type { PassageView } from "../../floors/schema"
import type { CampaignFloors } from "../../hooks/useCampaignFloors"
import { references, type View } from "../../tokens/schema"

const icons = { up: ArrowUp, down: ArrowDown, level: ArrowLeftRight }
/** Botões das passagens ao alcance e pedidos do jogador que esperam o mestre. */
export function PassageBar({
    passages,
    items,
    selection,
    owner,
    memberId,
    disabled,
    floors: { state, busy, send },
}: {
    passages?: PassageView[]
    items: View[]
    selection: string[]
    owner: boolean
    memberId: string
    disabled: boolean
    floors: CampaignFloors
}) {
    const [picking, pick] = useState<{ passage: string; ids: string[] }>()
    const near = crossings(passages, items, selection, owner),
        open = near.find((n) => n.passage.id === picking?.passage),
        waiting = state?.requests.find((r) => r.memberId === memberId && r.status === "pending")
    if (!near.length && !waiting) return null
    const go = (passage: string, ids: string[]) => {
        const tokens = references(items.filter((t) => ids.includes(t.id)))
        pick(undefined)
        if (tokens.length) send({ action: "cross", passage, tokens })
    }
    const ids = open ? picking!.ids.filter((id) => open.near.some((t) => t.id === id)) : []
    return (
        <div
            data-testid="passage-bar"
            className="pointer-events-none absolute left-[calc(var(--table-left,0px)_+_4rem)] right-[calc(var(--table-right,0px)_+_4rem)] bottom-[calc(var(--table-bottom,0px)_+_var(--table-mode,0px)_+_3rem)] z-20 flex flex-wrap items-center justify-center gap-2"
        >
            {waiting ? (
                <div role="status" className="pointer-events-auto flex items-center gap-2 rounded-xl border border-white/15 bg-black/80 py-1 pl-3 pr-1 text-sm text-white">
                    Esperando o mestre · {waiting.passage}
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => send({ action: "cancel", target: waiting.operation })}>
                        Cancelar pedido
                    </Button>
                </div>
            ) : (
                near.map(({ passage, near, chosen }) => {
                    const Icon = passage.locked && !owner ? Lock : icons[passage.toward]
                    return (
                        <Button
                            key={passage.id}
                            className="pointer-events-auto h-auto min-h-11 max-w-full whitespace-normal shadow-xl"
                            disabled={disabled || busy || (passage.locked && !owner)}
                            onClick={() => (near.length === 1 ? go(passage.id, [near[0].id]) : pick({ passage: passage.id, ids: chosen }))}
                        >
                            <Icon aria-hidden />
                            <span className="line-clamp-2 break-words text-left">
                                {passage.locked && !owner ? `${passage.name} · Trancada` : crossLabel(passage, owner)}
                            </span>
                        </Button>
                    )
                })
            )}
            {open && (
                <ConfirmDialog
                    open
                    onOpenChange={() => pick(undefined)}
                    title={`${crossLabel(open.passage, owner)}: quem vai?`}
                    description="Só quem está ao alcance da passagem pode ir junto."
                    confirmLabel={open.passage.mode === "request" && !owner ? "Pedir ao mestre" : "Atravessar"}
                    pending={busy}
                    onConfirm={() => {
                        if (ids.length) go(open.passage.id, ids)
                    }}
                >
                    <ul className="max-h-60 space-y-1 overflow-auto">
                        {open.near.map((t) => (
                            <li key={t.id}>
                                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-white/5">
                                    <Checkbox
                                        aria-label={t.name}
                                        checked={ids.includes(t.id)}
                                        onCheckedChange={(on) =>
                                            pick({ passage: open.passage.id, ids: on ? [...new Set([...ids, t.id])] : ids.filter((id) => id !== t.id) })
                                        }
                                    />
                                    <span className="truncate">{t.name}</span>
                                </label>
                            </li>
                        ))}
                    </ul>
                    {!ids.length && <p className="text-sm text-amber-300">Escolha ao menos um token.</p>}
                </ConfirmDialog>
            )}
        </div>
    )
}
