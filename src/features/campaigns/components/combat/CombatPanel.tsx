import { useState } from "react"
import { Shield, Users } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { IntegrationTabs } from "@/features/integrations/components/tabs/IntegrationTabs"
import {
    HpSummary,
    InitiativeAvatar,
    InitiativeBadge,
    PlayerInitiativeInput,
    ArmorClassBadge,
} from "@/features/campaign-shared/components/initiative"
import type { ActorView, Command, Snapshot } from "../../combat/schema"
import type { Campaign } from "../../types"
import { Summary } from "./CombatantStateEditor"

type Props = {
    campaign: Campaign
    view: Snapshot
    sheets: boolean
    send: (cmd: Command) => void
    open: (row: ActorView) => void
    roll: (rows: ActorView[]) => void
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
        [search, filter] = useState(""),
        [ending, confirm] = useState(false)
    const owner = campaign.me.role === "owner",
        running = view.status === "running",
        ended = view.status === "ended"
    const order = view.actors.filter((a) => a.initiative !== undefined),
        eligible = order.filter((a) => a.public && a.initiative === null)
    function row(a: ActorView, i: number) {
        const key = a.key!,
            inFight = a.initiative !== undefined,
            manage = owner && inFight && !sheets
        const move = (index: number) => send({ action: "move", key, index })
        return (
            <article
                key={a.id}
                aria-current={a.active ? "step" : undefined}
                className={`space-y-2 rounded-2xl border p-3 ${a.active ? "border-amber-300 bg-amber-400/10" : "border-white/10 bg-white/5"}`}
                draggable={manage && !disabled}
                onDragStart={(e) => e.dataTransfer.setData("application/x-initiative", key)}
                onDragOver={(e) => {
                    if (manage && !disabled) e.preventDefault()
                }}
                onDrop={(e) => {
                    if (manage && !disabled) {
                        e.preventDefault()
                        const id = e.dataTransfer.getData("application/x-initiative")
                        if (order.some((x) => x.key === id)) send({ action: "move", key: id, index: i })
                    }
                }}
            >
                <div className="flex items-center gap-2">
                    {manage ? (
                        <PlayerInitiativeInput
                            key={String(a.initiative)}
                            sheet={{ _id: key, name: a.name }}
                            value={a.initiative ?? null}
                            onCommit={(_, total) => {
                                if (total !== a.initiative) send({ action: "initiative", key, total })
                            }}
                        />
                    ) : a.initiative != null ? (
                        <InitiativeBadge value={a.initiative} />
                    ) : null}
                    <InitiativeAvatar image={a.image} name={a.name} player={a.kind === "character"} />
                    <div className="min-w-0 flex-1">
                        <strong className="block truncate">
                            {a.name}
                            {a.number ? ` #${a.number}` : ""}
                        </strong>
                        <span className="text-xs text-slate-200">
                            {[
                                a.active && "Vez atual",
                                campaign.members.find((m) => m.id === a.member)?.name,
                                a.floor && `Em ${a.floor}`,
                                !a.public && "Sem token público",
                                manage && a.initiative != null && order.some((b) => b !== a && b.initiative === a.initiative) && "Empate",
                            ]
                                .filter(Boolean)
                                .join(" · ")}
                        </span>
                    </div>
                    {manage && (
                        <div className="flex">
                            <Button size="sm" variant="ghost" aria-label={`Subir ${a.name}`} disabled={!i} onClick={() => move(i - 1)}>
                                ↑
                            </Button>
                            <Button
                                size="sm"
                                variant="ghost"
                                aria-label={`Descer ${a.name}`}
                                disabled={i === order.length - 1}
                                onClick={() => move(i + 1)}
                            >
                                ↓
                            </Button>
                        </div>
                    )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {a.hp && <HpSummary {...a.hp} testId={`pv-${a.id}`} />}
                    {a.ca != null && <ArmorClassBadge value={a.ca} />}
                </div>
                <Summary row={a} />
                {key && (
                    <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" onClick={() => open(a)}>
                            {a.kind === "character" ? "Abrir ficha" : "Abrir NPC"}
                        </Button>
                        {rollable(a) && (
                            <Button size="sm" variant="secondary" disabled={disabled || rollsDisabled} onClick={() => roll([a])}>
                                Rolar iniciativa{suffix?.(a)}
                            </Button>
                        )}
                        {owner && !ended && (
                            <Button size="sm" variant="ghost" onClick={() => send({ action: inFight ? "remove" : "add", key })}>
                                {inFight ? "Remover do combate" : "Adicionar ao combate"}
                            </Button>
                        )}
                    </div>
                )}
            </article>
        )
    }
    const available = view.actors.filter(
        (a) =>
            a.key &&
            (sheets ? a.kind === tab : a.initiative === undefined) &&
            a.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
    )
    const list = (
        <div className="space-y-2">
            <input
                type="search"
                className="w-full rounded-lg bg-black/20 p-2"
                placeholder="Buscar por nome"
                value={search}
                onChange={(e) => filter(e.target.value)}
            />
            {available.map(row)}
            {!available.length && <p>Nenhuma ficha encontrada.</p>}
        </div>
    )
    return (
        <fieldset className="min-w-0 space-y-3 p-3" disabled={disabled}>
            {!sheets && (
                <>
                    <h3 className="text-lg font-bold">
                        {ended ? "Sem combate ativo" : running ? `Rodada ${view.round}` : "Montagem do encontro"}
                    </h3>
                    {owner && !ended && (
                        <div className="flex flex-wrap gap-1">
                            {running ? (
                                (["previous", "next", "round-", "round+"] as const).map((action, i) => (
                                    <Button
                                        size="sm"
                                        key={action}
                                        variant={i === 1 ? "default" : "secondary"}
                                        disabled={(i === 2 && view.round === 1) || (!i && view.round === 1 && order[0]?.active)}
                                        onClick={() => send({ action })}
                                    >
                                        {["Turno anterior", "Próximo turno", "Rodada anterior", "Próxima rodada"][i]}
                                    </Button>
                                ))
                            ) : (
                                <Button size="sm" disabled={!order.length} onClick={() => send({ action: "start" })}>
                                    Iniciar combate
                                </Button>
                            )}
                            <Button size="sm" variant="secondary" disabled={!eligible.length || disabled || rollsDisabled} onClick={() => roll(eligible)}>
                                Rolar pendentes
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => send({ action: "sort" })}>
                                Ordenar por iniciativa
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => confirm(true)}>
                                Encerrar combate
                            </Button>
                        </div>
                    )}
                    {order.map(row)}
                    {!order.length && !ended && <p>Adicione participantes pelas fichas ou pelos tokens.</p>}
                    {owner && !ended && (
                        <details open={!running}>
                            <summary className="cursor-pointer">Adicionar participantes</summary>
                            {list}
                        </details>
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
            )}
            {owner && ended && <Button onClick={() => send({ action: "create" })}>Montar encontro</Button>}
            {sheets && (
                <IntegrationTabs
                    label="Fichas da mesa"
                    active={tab}
                    onSelect={select}
                    tabs={[
                        { id: "character", icon: Users, label: "Personagens" },
                        { id: "npc", icon: Shield, label: "NPCs" },
                    ]}
                    pendingTab={null}
                    onConfirmDiscard={() => {}}
                    onCancelDiscard={() => {}}
                >
                    {list}
                </IntegrationTabs>
            )}
            {owner && (
                <Button variant="ghost" onClick={prepare}>
                    Abrir preparação
                </Button>
            )}
        </fieldset>
    )
}
