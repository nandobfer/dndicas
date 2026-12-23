import { Check, ChevronsUpDown, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import {
    GlassDropdownMenu,
    GlassDropdownMenuContent,
    GlassDropdownMenuItem,
    GlassDropdownMenuLabel,
    GlassDropdownMenuSeparator,
    GlassDropdownMenuTrigger,
} from "@/components/ui/glass-dropdown-menu"
import type { Campaign } from "../../types"
import type { CampaignFloors } from "../../hooks/useCampaignFloors"
import { elevationLabel } from "../../floors/schema"

/** Andar mostrado neste aparelho. O mestre visita qualquer um sem levar ninguém; o jogador, os que têm personagem dele. */
export function FloorSwitcher({ campaign, floors: { state, busy, visit, send } }: { campaign: Campaign; floors: CampaignFloors }) {
    if (!state) return null
    const current = state.floors.find((f) => f.id === state.current),
        named = (id: string) => campaign.members.find((m) => m.id === id)?.name,
        label = current ? `${current.name} · ${elevationLabel(current.elevation, state.unit)}` : "Andar"
    if (state.floors.length < 2 && !state.recent?.length) return <p className="truncate text-xs text-primary">{label}</p>
    // De cima para baixo, como o prédio.
    const list = [...state.floors].reverse(),
        floorName = (id?: string) => state.floors.find((f) => f.id === id)?.name ?? "outro andar"
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" aria-label={`Andar: ${label}. Trocar de andar`} className="max-w-52 gap-1">
                    <span className="truncate">{label}</span>
                    <ChevronsUpDown className="shrink-0" />
                </Button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="start" collisionPadding={8} className="max-h-[75vh] w-72 overflow-auto bg-slate-950/90">
                <GlassDropdownMenuLabel>Andares</GlassDropdownMenuLabel>
                {list.map((f) => (
                    <GlassDropdownMenuItem
                        key={f.id}
                        className="min-h-11"
                        disabled={busy}
                        aria-current={f.id === state.current || undefined}
                        onSelect={() => {
                            if (f.id !== state.current) visit(f.id)
                        }}
                    >
                        <Check className={f.id === state.current ? "text-primary" : "invisible"} />
                        <span className="flex min-w-0 flex-col">
                            <span className="truncate">
                                {f.name} · {elevationLabel(f.elevation, state.unit)}
                            </span>
                            {!!f.members?.length && <span className="truncate text-xs text-slate-400">{f.members.map(named).filter(Boolean).join(", ")}</span>}
                        </span>
                    </GlassDropdownMenuItem>
                ))}
                {!!state.recent?.length && (
                    <>
                        <GlassDropdownMenuSeparator />
                        <GlassDropdownMenuLabel>Trazer de volta</GlassDropdownMenuLabel>
                        {state.recent.map((r) => (
                            <GlassDropdownMenuItem
                                key={r.operation}
                                className="min-h-11"
                                disabled={busy}
                                onSelect={() => send({ action: "return", target: r.operation })}
                            >
                                <Undo2 />
                                <span className="flex min-w-0 flex-col">
                                    <span className="truncate">{r.tokens.join(", ")}</span>
                                    <span className="truncate text-xs text-slate-400">
                                        {floorName(r.to)} → {floorName(r.from)}
                                    </span>
                                </span>
                            </GlassDropdownMenuItem>
                        ))}
                    </>
                )}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}
