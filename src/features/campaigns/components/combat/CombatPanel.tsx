import { useState } from "react"
import { ChevronDown, ClipboardList, Shield, Swords, Users } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { ActorView, Command, Snapshot } from "../../combat/schema"
import type { Campaign } from "../../types"
import { AnimatedList, SearchField, WindowState, WindowTabs } from "../window"
import { CombatantRow } from "./CombatantRow"
import { CombatTurnBar } from "./CombatTurnBar"

type Props = {
    campaign: Campaign
    view: Snapshot
    sheets: boolean
    send: (cmd: Command) => unknown
    open: (row: ActorView) => void
    roll: (rows: ActorView[]) => void
    /** Um comando aguarda confirmação ou a mesa está sem conexão. Busca e leitura continuam livres. */
    disabled: boolean
    rollsDisabled?: boolean
    prepare: () => void
    /** Combatentes que podem ser rolados agora: os públicos e, em segredo, qualquer um para o mestre. */
    rollable?: (row: ActorView) => boolean
    /** Destino da iniciativa no texto do botão. */
    suffix?: (row: ActorView) => string
}
export function CombatPanel({ campaign, view, sheets, send, open, roll, disabled, rollsDisabled, prepare, rollable = (a) => a.public, suffix }: Props) {
    const [tab, select] = useState<"character" | "npc">("character"),
        [search, filter] = useState("")
    const owner = campaign.me.role === "owner",
        ended = view.status === "ended"
    const order = view.actors.filter((a) => a.initiative !== undefined),
        eligible = order.filter((a) => a.public && a.initiative === null)
    const row = (a: ActorView, index?: number) => (
        <CombatantRow
            row={a}
            player={campaign.members.find((m) => m.id === a.member)?.name}
            place={
                owner && index !== undefined
                    ? {
                          index,
                          last: index === order.length - 1,
                          tied: a.initiative != null && order.some((b) => b !== a && b.initiative === a.initiative),
                          accepts: (key) => order.some((x) => x.key === key),
                      }
                    : undefined
            }
            owner={owner}
            joinable={!ended}
            busy={disabled}
            rollable={rollable(a)}
            rollsDisabled={rollsDisabled}
            suffix={suffix?.(a)}
            send={send}
            open={() => open(a)}
            roll={() => roll([a])}
        />
    )
    function list(kind?: ActorView["kind"]) {
        const all = view.actors.filter((a) => a.key && (kind ? a.kind === kind : a.initiative === undefined)),
            term = search.trim().toLocaleLowerCase(),
            found = all.filter((a) => a.name.toLocaleLowerCase().includes(term))
        return (
            <div className="space-y-2">
                {!!all.length && <SearchField label="Buscar por nome" value={search} set={filter} />}
                <WindowState
                    empty={
                        !found.length &&
                        (all.length
                            ? { icon: Users, title: "Nenhuma ficha encontrada", description: `Nada com “${search.trim()}”.` }
                            : { icon: Users, title: kind ? "Nenhuma ficha disponível" : "Todos já estão no combate" })
                    }
                >
                    <AnimatedList items={found} keyOf={(a) => a.id}>
                        {(a) => row(a)}
                    </AnimatedList>
                </WindowState>
            </div>
        )
    }
    return (
        <div className="@container flex min-h-full min-w-0 flex-col gap-3">
            {sheets ? (
                <WindowTabs
                    label="Fichas da mesa"
                    active={tab}
                    onSelect={select}
                    tabs={[
                        { id: "character", Icon: Users, label: "Personagens", content: list("character") },
                        { id: "npc", Icon: Shield, label: "NPCs", content: list("npc") },
                    ]}
                />
            ) : ended ? (
                <WindowState
                    empty={{
                        icon: Swords,
                        title: "Sem combate ativo",
                        description: owner ? "Monte um encontro para escolher quem luta e a ordem." : "A ordem aparece aqui quando o mestre montar um encontro.",
                    }}
                />
            ) : (
                <>
                    <CombatTurnBar
                        view={view}
                        order={order}
                        owner={owner}
                        busy={disabled}
                        send={send}
                        pending={rollsDisabled ? 0 : eligible.length}
                        rollPending={() => roll(eligible)}
                    />
                    <WindowState
                        empty={
                            !order.length && {
                                icon: Swords,
                                title: "Ninguém na ordem ainda",
                                description: owner ? "Adicione participantes pela lista abaixo ou pelos tokens do mapa." : "O mestre ainda está montando o encontro.",
                            }
                        }
                    >
                        <AnimatedList label="Ordem de iniciativa" items={order} keyOf={(a) => a.id}>
                            {(a, i) => row(a, i)}
                        </AnimatedList>
                    </WindowState>
                    {owner && (
                        <details open={view.status !== "running"} className="group/add rounded-xl border border-white/10 bg-white/5">
                            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                                <Users className="size-4 text-primary" aria-hidden />
                                <span className="mr-auto">Adicionar participantes</span>
                                <ChevronDown className="size-4 transition-transform group-open/add:rotate-180 motion-reduce:transition-none" aria-hidden />
                            </summary>
                            <div className="px-3 pb-3">{list()}</div>
                        </details>
                    )}
                </>
            )}
            {owner && (
                <div className="mt-auto flex flex-wrap justify-end gap-2 border-t border-white/10 pt-3">
                    <Button type="button" size="sm" variant="ghost" onClick={prepare}>
                        <ClipboardList aria-hidden /> Abrir preparação
                    </Button>
                    {ended && (
                        <Button type="button" size="sm" disabled={disabled} onClick={() => send({ action: "create" })}>
                            <Swords aria-hidden /> Montar encontro
                        </Button>
                    )}
                </div>
            )}
        </div>
    )
}
