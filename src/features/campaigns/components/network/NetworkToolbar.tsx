"use client"

import { useMemo, type ReactNode } from "react"
import { Crosshair, Filter, List, Plus, Route, Waypoints } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/opex/popover"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS, type JournalEntryKind } from "../../journal/constants"
import { KIND_ICONS } from "../../journal/entity-visuals"
import { NETWORK_DEFAULT_KINDS, NETWORK_KINDS } from "../../network/graph"
import { NETWORK_START, type NetworkMode, type NetworkSpot } from "../../network/links"
import type { NetworkDto, NetworkNodeDto } from "../../network/types"
import { CheckboxField } from "../CheckboxField"
import { PreparationToolbar } from "../preparation/PreparationToolbar"
import type { NetworkGo } from "./network-context"
import { NATURE_LABELS, NATURE_VISUALS, NATURES, NodePortrait, sessionText } from "./network-ui"

const NODE_KEYS: (keyof NetworkNodeDto)[] = ["title", "aliases"]
const TODAY = "hoje"
const MODES = [
    { value: "mapa" as const, label: <span className="flex items-center gap-1.5"><Waypoints className="size-4" aria-hidden /> Mapa</span> },
    { value: "lista" as const, label: <span className="flex items-center gap-1.5"><List className="size-4" aria-hidden /> Lista</span> },
]

/** Busca de uma entidade da rede, pelo nome ou pelo apelido que o leitor conhece. */
export function NodePicker({ nodes, selected, label, exclude, modal, trigger, onPick }: { nodes: readonly NetworkNodeDto[]; selected: string | null; label: string; exclude?: string | null; /** Dentro de um diálogo. */ modal?: boolean; trigger: React.ReactElement; onPick: (node: NetworkNodeDto) => void }) {
    const items = useMemo(() => nodes.filter((node) => node.id !== exclude).sort((a, b) => a.title.localeCompare(b.title, "pt-BR")), [nodes, exclude])
    return (
        <SearchPicker
            modal={modal}
            items={items}
            getKey={(node) => node.id}
            searchKeys={NODE_KEYS}
            selectedKey={selected}
            onPick={onPick}
            searchLabel={label}
            listLabel="Entidades da campanha"
            emptyText="Nenhuma entidade ainda"
            emptySearchText="Nenhuma entidade encontrada"
            contentClassName={cn("w-80 max-w-[calc(100vw-1rem)]", modal && "z-[10001]")}
            renderItem={(node) => (
                <span className="flex min-w-0 items-center gap-2">
                    <NodePortrait node={node} className="size-7" />
                    <span className="min-w-0 truncate">{node.title}</span>
                    <span className="shrink-0 text-xs text-white/50">{JOURNAL_ENTRY_KIND_LABELS[node.kind]}</span>
                </span>
            )}
            trigger={trigger}
        />
    )
}

function Chip({ on, onToggle, children }: { on: boolean; onToggle: () => void; children: ReactNode }) {
    return (
        <button type="button" aria-pressed={on} onClick={onToggle} className={cn("flex min-h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:min-h-10", on ? "border-primary bg-primary/25 text-white" : "border-white/15 text-white/65 hover:bg-white/5")}>
            {children}
        </button>
    )
}

const toggled = <T,>(list: readonly T[], item: T) => (list.includes(item) ? list.filter((other) => other !== item) : [...list, item])
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item) => b.includes(item))

function Filters({ spot, go }: { spot: NetworkSpot; go: NetworkGo }) {
    const kinds: readonly JournalEntryKind[] = spot.kinds.length ? spot.kinds : NETWORK_DEFAULT_KINDS
    const count = Number(spot.kinds.length > 0) + Number(spot.natures.length > 0) + Number(spot.ended)
    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button type="button" size="sm" variant="outline" aria-label={count ? `Filtros: ${count} em uso` : "Filtros"}>
                    <Filter aria-hidden /> Filtros {count > 0 && <span className="tabular-nums opacity-70">{count}</span>}
                </Button>
            </PopoverTrigger>
            <PopoverContent className="max-h-[70dvh] w-96 max-w-[calc(100vw-1rem)] space-y-4 overflow-y-auto" aria-label="Filtros da rede">
                <fieldset className="space-y-2">
                    <legend className="text-xs font-semibold text-white/70">Tipos de registro</legend>
                    <div className="flex flex-wrap gap-1.5">
                        {NETWORK_KINDS.map((kind) => {
                            const Icon = KIND_ICONS[kind]
                            return (
                                <Chip
                                    key={kind}
                                    on={kinds.includes(kind)}
                                    onToggle={() => {
                                        const next = toggled(kinds, kind)
                                        go({ kinds: sameSet(next, NETWORK_DEFAULT_KINDS) ? [] : next })
                                    }}
                                >
                                    <Icon className="size-3.5" aria-hidden /> {JOURNAL_ENTRY_KIND_LABELS[kind]}
                                </Chip>
                            )
                        })}
                    </div>
                </fieldset>
                <fieldset className="space-y-2">
                    <legend className="text-xs font-semibold text-white/70">Natureza do vínculo</legend>
                    <div className="flex flex-wrap gap-1.5">
                        {NATURES.map((nature) => {
                            const { icon: Icon, color } = NATURE_VISUALS[nature]
                            return (
                                <Chip key={nature} on={spot.natures.includes(nature)} onToggle={() => go({ natures: toggled(spot.natures, nature) })}>
                                    <Icon className="size-3.5" style={{ color }} aria-hidden /> {NATURE_LABELS[nature]}
                                </Chip>
                            )
                        })}
                    </div>
                    {spot.natures.length === 0 && <p className="text-xs text-white/50">Sem escolha, todas aparecem.</p>}
                </fieldset>
                <CheckboxField checked={spot.ended} onChange={(ended) => go({ ended })}>
                    Mostrar encerrados
                </CheckboxField>
                {count > 0 && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => go({ kinds: NETWORK_START.kinds, natures: NETWORK_START.natures, ended: false })}>
                        Limpar filtros
                    </Button>
                )}
            </PopoverContent>
        </Popover>
    )
}

export function NetworkToolbar({ data, spot, go, mode, refreshing, actions, onCreate }: { data: NetworkDto; spot: NetworkSpot; go: NetworkGo; mode: NetworkMode; refreshing: boolean; actions?: ReactNode; /** Nulo: só leitura. */ onCreate: (() => void) | null }) {
    const center = data.nodes.find((node) => node.id === spot.focus)
    const sessions = useMemo(() => [...data.sessions].reverse(), [data.sessions])
    return (
        <PreparationToolbar
            icon={Waypoints}
            title="Rede de relacionamentos"
            refreshing={refreshing}
            filters={
                <>
                    <NodePicker
                        nodes={data.nodes}
                        selected={spot.focus}
                        label="Buscar entidade para o centro"
                        onPick={(node) => go({ focus: node.id, pair: null, to: null })}
                        trigger={
                            <Button type="button" size="sm" variant="outline" className="max-w-52" aria-label={center ? `Centro: ${center.title}` : "Escolher o centro"}>
                                <Crosshair aria-hidden /> <span className="truncate">{center?.title ?? "Escolher o centro"}</span>
                            </Button>
                        }
                    />
                    {center && (
                        <NodePicker
                            nodes={data.nodes}
                            selected={spot.to}
                            exclude={spot.focus}
                            label="Buscar o destino do caminho"
                            onPick={(node) => go({ to: node.id })}
                            trigger={
                                <Button type="button" size="sm" variant="outline">
                                    <Route aria-hidden /> Caminho até…
                                </Button>
                            }
                        />
                    )}
                    <Filters spot={spot} go={go} />
                    {sessions.length > 0 && (
                        <Select value={spot.at ?? TODAY} onValueChange={(value) => go({ at: value === TODAY ? null : value })}>
                            <SelectTrigger className="h-9 w-48" aria-label="Como estava em">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={TODAY}>Hoje</SelectItem>
                                {sessions.map((session) => (
                                    <SelectItem key={session.id} value={session.id}>
                                        {sessionText(session)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )}
                    <div role="group" aria-label="Como ver a rede">
                        <GlassSelector size="sm" value={mode} options={MODES} onChange={(next) => go({ mode: next as NetworkMode })} layoutId="network-view-mode" />
                    </div>
                </>
            }
            actions={
                <>
                    {actions}
                    {onCreate && (
                        <Button type="button" size="sm" onClick={onCreate}>
                            <Plus aria-hidden /> Vínculo
                        </Button>
                    )}
                </>
            }
        />
    )
}
