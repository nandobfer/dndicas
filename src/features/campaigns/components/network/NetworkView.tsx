"use client"

import { useMemo, useState, type ReactNode } from "react"
import { ArrowRight, History, Route, TriangleAlert, UserRoundSearch, Waypoints, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { journalErrorStatus } from "@/features/campaign-shared/journal/JournalWindowShell"
import { cn } from "@/lib/utils"
import { useCampaignNetwork, useNetworkActions } from "../../hooks/useCampaignNetwork"
import { usePreparationView } from "../../hooks/usePreparationTelemetry"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import { buildGraph, mostLinked } from "../../network/graph"
import type { NetworkSpot } from "../../network/links"
import type { NetworkDto } from "../../network/types"
import { CheckboxField } from "../CheckboxField"
import { PreparationState } from "../preparation/PreparationState"
import { useWidth, WIDE } from "../preparation/timeline/useWidth"
import { NetworkCanvas } from "./NetworkCanvas"
import { NetworkLegend } from "./NetworkLegend"
import { NetworkList } from "./NetworkList"
import { NetworkSkeleton } from "./NetworkSkeleton"
import { NetworkToolbar } from "./NetworkToolbar"
import { NetworkProvider, useNetwork, useNetworkModel, type NetworkDialog, type NetworkGo, type NetworkSurface } from "./network-context"
import { NodePortrait, sessionText } from "./network-ui"
import { RelationDialog } from "./RelationDialog"
import { RelationPanel } from "./RelationPanel"

/** Largura do painel ao lado do mapa, com a folga. */
const PANEL = 392
const STARTS = 12
const NOTICE = "flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-sm"

/** Rede de relacionamentos (DND-139), a mesma na preparação e no diário. `as`: "Ver como jogador". */
export function NetworkView({ surface, as = null, spot, go, actions, active = true }: { surface: NetworkSurface; as?: string | null; spot: NetworkSpot; go: NetworkGo; /** Botões de quem hospeda a tela. */ actions?: ReactNode; active?: boolean }) {
    const query = useCampaignNetwork(surface.campaignId, as, spot.at, active)
    const writes = useNetworkActions(surface.campaignId)
    const [width, ref] = useWidth()
    const [dialog, ask] = useState<NetworkDialog | null>(null)
    const { data: received, isPlaceholderData } = query
    // Enquanto a outra sessão carrega, a anterior continua à vista, sem edição.
    const data = useMemo(() => (received && isPlaceholderData ? { ...received, canEdit: false } : received), [received, isPlaceholderData])
    const status = journalErrorStatus(query.error)
    const denied = status === 403 || status === 404
    const wide = width >= WIDE
    const mode = spot.mode ?? (wide ? "mapa" : "lista")
    usePreparationView(surface.place === "preparacao" ? "network" : null, { active, ready: Boolean(data) && !isPlaceholderData && !denied, elements: data?.nodes.length ?? 0, error: query.error })

    if (!data || (query.isError && denied))
        return (
            <PreparationState
                status={query.isError ? "error" : "loading"}
                loading={<NetworkSkeleton />}
                error={
                    denied && spot.at
                        ? { title: "Esta sessão não está disponível.", description: "Volte para a rede de hoje.", onRetry: () => go({ at: null }) }
                        : { title: "Não foi possível carregar a rede.", description: "Verifique a conexão e tente de novo.", onRetry: () => void query.refetch(), retrying: query.isFetching }
                }
            />
        )
    const known = spot.focus !== null && data.nodes.some((node) => node.id === spot.focus)
    return (
        <div ref={ref} className="space-y-3" data-testid="network-view">
            <NetworkToolbar data={data} spot={spot} go={go} mode={mode} refreshing={query.isFetching} actions={actions} onCreate={data.canEdit && data.nodes.length > 1 ? () => ask({ type: "create", from: known ? spot.focus! : data.nodes[0]!.id, to: null }) : null} />
            {spot.at && <PastNotice data={data} spot={spot} go={go} />}
            {spot.focus && !known && (
                <p role="status" className={cn(NOTICE, "border-white/15 text-white/70")}>
                    A entidade escolhida não está disponível. Escolha outra para o centro.
                </p>
            )}
            {known ? <Explorer surface={surface} data={data} spot={spot} go={go} focus={spot.focus!} mode={mode} wide={wide} ask={ask} /> : <Start data={data} spot={spot} go={go} />}
            {dialog && received?.canEdit && (
                <RelationDialog
                    key={dialog.type}
                    dialog={dialog}
                    data={received}
                    members={surface.members}
                    actions={writes}
                    onClose={() => ask(null)}
                    onSaved={(pair) => {
                        ask(null)
                        const ends = pair?.split("-") ?? []
                        go({ pair, ...(pair && !(spot.focus && ends.includes(spot.focus)) && !spot.pair ? { focus: ends[0]!, to: null } : {}) })
                    }}
                />
            )}
        </div>
    )
}

function PastNotice({ data, spot, go }: { data: NetworkDto; spot: NetworkSpot; go: NetworkGo }) {
    const session = data.sessions.find((item) => item.id === spot.at)
    return (
        <div role="status" className={cn(NOTICE, "border-sky-400/25 bg-sky-500/10 text-sky-100")}>
            <History className="size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">
                A rede como estava ao fim de {session ? sessionText(session) : "uma sessão passada"}.{data.links.some((link) => !link.since && !link.detail) && " Vínculos sem início registrado também aparecem."}
            </span>
            <Button size="sm" variant="outline" onClick={() => go({ at: null })}>
                Voltar para hoje
            </Button>
        </div>
    )
}

/** Sem centro, a pessoa começa por quem tem mais ligações: a rede inteira de uma vez não se lê. */
function Start({ data, spot, go }: { data: NetworkDto; spot: NetworkSpot; go: NetworkGo }) {
    const { kinds, natures, ended } = spot
    const graph = useMemo(() => buildGraph(data, { kinds, natures, ended }), [data, kinds, natures, ended])
    const starts = mostLinked(graph, STARTS)
    const filtered = kinds.length > 0 || natures.length > 0
    return (
        <PreparationState
            status={starts.length ? "ready" : filtered ? "no-results" : "empty"}
            loading={null}
            empty={{ icon: Waypoints, title: "Nenhum vínculo por aqui ainda", description: data.canEdit ? "Crie um vínculo entre dois registros do diário ou relacione-os no editor de cada um." : "Quando o mestre revelar como as pessoas e os lugares se ligam, a rede aparece aqui." }}
            noResults={{ icon: Waypoints, title: "Nenhum vínculo com estes filtros", description: "Mude os filtros ou escolha uma entidade para o centro.", action: { label: "Limpar filtros", onClick: () => go({ kinds: [], natures: [] }) } }}
        >
            <section aria-labelledby="network-start" className="space-y-3 rounded-2xl border border-white/10 bg-black/20 p-4">
                <h4 id="network-start" className="text-sm font-semibold text-white">
                    Comece por uma entidade
                </h4>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {starts.map((node) => {
                        const count = graph.around.get(node.id)!.length
                        return (
                            <li key={node.id}>
                                <button type="button" onClick={() => go({ focus: node.id, pair: null, to: null })} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2 text-left outline-none hover:bg-white/[0.07] focus-visible:ring-2 focus-visible:ring-primary">
                                    <NodePortrait node={node} className="size-10" />
                                    <span className="min-w-0">
                                        <span className="block truncate text-sm font-semibold text-white">{node.title}</span>
                                        <span className="block text-xs text-white/60">
                                            {JOURNAL_ENTRY_KIND_LABELS[node.kind]} · {count === 1 ? "1 ligação" : `${count} ligações`}
                                        </span>
                                    </span>
                                </button>
                            </li>
                        )
                    })}
                </ul>
            </section>
        </PreparationState>
    )
}

function Explorer({ mode, wide, ...input }: { surface: NetworkSurface; data: NetworkDto; spot: NetworkSpot; go: NetworkGo; focus: string; mode: "mapa" | "lista"; wide: boolean; ask: (dialog: NetworkDialog) => void }) {
    const model = useNetworkModel({ ...input, wide })
    const { pair } = input.spot
    const map = mode === "mapa"
    const panel = pair && <RelationPanel pair={pair} className={cn(map && wide && "absolute inset-y-2 right-2 z-20 w-96 shadow-2xl", !map && wide && "sticky top-[calc(var(--site-header-bottom,0px)_+_0.5rem)] max-h-[80dvh]")} />
    return (
        <NetworkProvider value={model}>
            <Twins />
            <PathNotice />
            {map ? (
                <>
                    <div className="relative">
                        <NetworkCanvas right={wide && panel ? PANEL : 0} className={cn("h-[min(72dvh,760px)] min-h-96", !wide && panel && "h-[42dvh] min-h-72")} />
                        {wide && panel}
                    </div>
                    {!wide && panel}
                    <NetworkLegend />
                </>
            ) : (
                <div className={cn("grid items-start gap-3", wide && panel && "grid-cols-[minmax(0,1fr)_24rem]")}>
                    {!wide && panel}
                    <NetworkList />
                    {wide && panel}
                </div>
            )}
        </NetworkProvider>
    )
}

/** Mesmo nome não prova a mesma pessoa: a tela só avisa, e o mestre decide. */
function Twins() {
    const { all, focus, go } = useNetwork()
    const twins = (all.get(focus)?.master?.twins ?? []).flatMap((id) => all.get(id) ?? [])
    if (!twins.length) return null
    return (
        <div role="status" className={cn(NOTICE, "border-amber-400/25 bg-amber-500/10 text-amber-100")}>
            <UserRoundSearch className="size-4 shrink-0" aria-hidden />
            <span>Possível duplicata: outro registro usa o mesmo nome ou apelido.</span>
            {twins.map((node) => (
                <Button key={node.id} size="sm" variant="outline" onClick={() => go({ focus: node.id, pair: null, to: null })}>
                    Ver {node.title} ({JOURNAL_ENTRY_KIND_LABELS[node.kind]})
                </Button>
            ))}
        </div>
    )
}

function PathNotice() {
    const { spot, go, all, focus, path } = useNetwork()
    if (!spot.to || spot.to === focus) return null
    const target = all.get(spot.to)
    return (
        <div className={cn(NOTICE, path?.doubtful ? "border-amber-400/30 bg-amber-500/10 text-amber-100" : "border-white/15 bg-white/[0.03] text-white/85")} data-testid="network-path">
            <Route className="size-4 shrink-0" aria-hidden />
            <div role="status" className="min-w-0 flex-1">
                {path ? (
                    <ol aria-label="Caminho" className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                        {path.nodes.map((id, i) => (
                            <li key={id} className="flex items-center gap-1.5">
                                {i > 0 && <ArrowRight className="size-3.5 opacity-60" aria-hidden />} {all.get(id)?.title}
                            </li>
                        ))}
                    </ol>
                ) : (
                    <p>{target ? `Nenhum caminho até ${target.title} com o que aparece aqui.` : "O destino do caminho não está disponível."}</p>
                )}
                {path?.doubtful && (
                    <p className="flex items-center gap-1.5 text-xs">
                        <TriangleAlert className="size-3.5 shrink-0" aria-hidden /> Passa por um vínculo não confirmado: pode não ser verdade.
                    </p>
                )}
            </div>
            <CheckboxField checked={spot.doubtful} onChange={(doubtful) => go({ doubtful })} className="text-xs">
                Usar vínculos não confirmados
            </CheckboxField>
            <Button size="icon" variant="ghost" className="size-9" aria-label="Limpar o caminho" onClick={() => go({ to: null })}>
                <X aria-hidden />
            </Button>
        </div>
    )
}
