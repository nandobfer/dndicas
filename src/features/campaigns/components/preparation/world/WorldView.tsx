"use client"

import { useState } from "react"
import { ChevronDown, Globe2, Plus, SearchX } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import {
    GlassDropdownMenu,
    GlassDropdownMenuContent,
    GlassDropdownMenuItem,
    GlassDropdownMenuTrigger,
} from "@/components/ui/glass-dropdown-menu"
import { SearchInput } from "@/components/ui/search-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/core/utils"
import { LoadMore } from "@/features/campaign-shared/journal/JournalLists"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS, JOURNAL_VISIBILITY_LABELS, JOURNAL_VISIBILITY_MODES, statusesOf, type JournalEntryStatus, type JournalVisibilityMode } from "../../../journal/constants"
import { useCampaignJournalSummary } from "../../../hooks/useCampaignJournal"
import { usePreparationSearch } from "../../../hooks/usePreparationTelemetry"
import { lostAccess, useWorldRecords } from "../../../hooks/useCampaignWorld"
import { WORLD_KIND_PLURALS, WORLD_KINDS, WORLD_LIMITS, type WorldKind } from "../../../world/constants"
import type { Campaign } from "../../../types"
import { useJournalMaster } from "../../journal/JournalEntryCard"
import { KIND_ICONS } from "../../journal/JournalEntryList"
import { JournalMasterProvider } from "../../journal/JournalMasterProvider"
import { PreparationState, preparationStatus } from "../PreparationState"
import { PreparationToolbar } from "../PreparationToolbar"
import type { PreparationNavigation } from "../preparation-navigation"
import { WorldCard } from "./WorldCard"
import { WorldRecordPanel } from "./WorldRecordPanel"
import { WORLD_GRID, WorldGridSkeleton } from "./WorldSkeletons"
import { WorldUnlinked } from "./WorldUnlinked"

const ALL = "todas"

/** Mundo da campanha (DND-124): os registros do diário vistos pelo mestre, com busca, filtros e o registro aberto. */
export function WorldView({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const summary = useCampaignJournalSummary(campaign.id)
    const { location, go } = navigation
    const list = <WorldList campaign={campaign} navigation={navigation} active={active && !location.record} />
    if (!summary.data)
        return (
            <div className="pt-4">
                <PreparationState
                    status={summary.isError ? "error" : "loading"}
                    loading={<WorldGridSkeleton />}
                    error={{ title: "Não foi possível carregar o mundo da campanha.", description: "Verifique a conexão e tente de novo.", onRetry: () => void summary.refetch(), retrying: summary.isFetching }}
                />
            </div>
        )
    return (
        <JournalMasterProvider summary={summary.data} preparing onSaved={(record) => go({ record })} onRemoved={() => go({ record: null })}>
                <div className="pt-4">
                    <div hidden={Boolean(location.record)}>{list}</div>
                    {location.record && <WorldRecordPanel key={location.record} campaignId={campaign.id} id={location.record} color={summary.data.color} onBack={() => go({ record: null })} />}
                </div>
        </JournalMasterProvider>
    )
}

function CreateRecord({ kind }: { kind: WorldKind | null }) {
    const master = useJournalMaster()
    if (!master) return null
    if (kind)
        return (
            <Button size="sm" onClick={() => master.create(kind)} disabled={master.busy}>
                <Plus aria-hidden /> Novo registro ({JOURNAL_ENTRY_KIND_LABELS[kind]})
            </Button>
        )
    return (
        <GlassDropdownMenu>
            <GlassDropdownMenuTrigger asChild>
                <Button size="sm" disabled={master.busy}>
                    <Plus aria-hidden /> Novo registro <ChevronDown className="opacity-70" aria-hidden />
                </Button>
            </GlassDropdownMenuTrigger>
            <GlassDropdownMenuContent align="end">
                {WORLD_KINDS.map((value) => {
                    const Icon = KIND_ICONS[value]
                    return (
                        <GlassDropdownMenuItem key={value} onSelect={() => master.create(value)}>
                            <Icon className="size-4" aria-hidden /> {JOURNAL_ENTRY_KIND_LABELS[value]}
                        </GlassDropdownMenuItem>
                    )
                })}
            </GlassDropdownMenuContent>
        </GlassDropdownMenu>
    )
}

/** A busca tem estado próprio com atraso; quando o valor muda por fora (voltar, limpar), ela recomeça do valor novo. */
function WorldSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
    const [known, setKnown] = useState({ value, key: 0 })
    if (known.value !== value) setKnown({ value, key: known.key + 1 })
    return (
        <SearchInput
            key={known.key}
            value={value}
            maxLength={WORLD_LIMITS.queryMax}
            onChange={(next) => {
                setKnown((current) => ({ ...current, value: next }))
                onChange(next)
            }}
            placeholder="Buscar por nome, apelido ou texto..."
            aria-label="Buscar no mundo"
        />
    )
}

function WorldList({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const { location, go } = navigation
    const { kind, status, audience, q } = location
    const query = useWorldRecords(campaign.id, { kind, status, audience, q: q.trim() }, active)
    const visible = query.isError && lostAccess(query.error) ? [] : (query.data?.pages ?? [])
    const items = visible.flatMap((page) => page.items)
    usePreparationSearch(active && Boolean(q.trim()) && query.isSuccess, items.length)
    const counts = visible.at(-1)?.counts
    const total = counts && WORLD_KINDS.reduce((sum, value) => sum + counts[value], 0)
    const filtered = Boolean(kind || status || audience || q.trim())
    const state = preparationStatus({ loading: query.isPending, error: query.isError && !items.length, count: items.length, filtered })
    const statuses = kind ? statusesOf(kind) : []
    const editable = campaign.status === "active"
    const chip = (value: WorldKind | null) => {
        const Icon = value ? KIND_ICONS[value] : Globe2
        const selected = kind === value
        const count = value ? counts?.[value] : total
        return (
            <button
                key={value ?? ALL}
                type="button"
                aria-pressed={selected}
                onClick={() => go({ kind: value, status: null })}
                className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors pointer-coarse:py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                    selected ? "border-primary bg-primary text-primary-foreground" : "border-white/10 bg-white/[0.03] text-white/70 hover:border-white/25 hover:text-white",
                )}
            >
                <Icon className="size-3.5" aria-hidden />
                {value ? WORLD_KIND_PLURALS[value] : "Tudo"}
                {count !== undefined && <span className="tabular-nums opacity-70">{count}</span>}
            </button>
        )
    }
    return (
        <div className="space-y-4">
            <PreparationToolbar
                icon={Globe2}
                title="Mundo da campanha"
                count={total}
                refreshing={query.isFetching && !query.isPending && !query.isFetchingNextPage}
                filters={
                    <div className="w-full min-w-44 sm:w-72">
                        <WorldSearch value={q} onChange={(next) => go({ q: next })} />
                    </div>
                }
                actions={<CreateRecord kind={kind} />}
            />
            <div className="flex flex-wrap items-center gap-2">
                <div role="group" aria-label="Tipo de registro" className="flex flex-wrap gap-1.5">
                    {chip(null)}
                    {WORLD_KINDS.map(chip)}
                </div>
                <div className="flex flex-wrap gap-2 sm:ml-auto">
                    {statuses.length > 0 && (
                        <Select value={status ?? ALL} onValueChange={(value) => go({ status: value === ALL ? null : (value as JournalEntryStatus) })}>
                            <SelectTrigger className="h-9 w-40" aria-label="Situação">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value={ALL}>Toda situação</SelectItem>
                                {statuses.map((value) => (
                                    <SelectItem key={value} value={value}>
                                        {JOURNAL_STATUS_LABELS[value]}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    )}
                    <Select value={audience ?? ALL} onValueChange={(value) => go({ audience: value === ALL ? null : (value as JournalVisibilityMode) })}>
                        <SelectTrigger className="h-9 w-52" aria-label="Quem vê">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={ALL}>Quem vê: qualquer um</SelectItem>
                            {JOURNAL_VISIBILITY_MODES.map((value) => (
                                <SelectItem key={value} value={value}>
                                    {JOURNAL_VISIBILITY_LABELS[value]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
            </div>
            {editable && <WorldUnlinked campaign={campaign} enabled={active} onLinked={(record) => go({ record })} />}
            <PreparationState
                status={state}
                loading={<WorldGridSkeleton />}
                error={{
                    title: "Não foi possível carregar os registros.",
                    description: query.isError ? apiErrorMessage(query.error, "Verifique a conexão e tente de novo.") : undefined,
                    onRetry: () => void query.refetch(),
                    retrying: query.isFetching,
                }}
                empty={{
                    icon: Globe2,
                    title: "O mundo ainda está em branco.",
                    description: editable ? "Registre personagens, NPCs, facções, lugares, itens, missões, pistas e segredos. Os jogadores só veem o que você marcar em “Quem vê”." : "A campanha foi arquivada sem registros.",
                }}
                noResults={{
                    icon: SearchX,
                    title: "Nenhum registro encontrado.",
                    description: "Ajuste a busca ou os filtros.",
                    action: { label: "Limpar filtros", variant: "outline", onClick: () => go({ kind: null, status: null, audience: null, q: "" }) },
                }}
            >
                <div className="space-y-4">
                    <ul className={WORLD_GRID} aria-label={kind ? WORLD_KIND_PLURALS[kind] : "Registros do mundo"}>
                        {items.map((record) => (
                            <li key={record.entry.id}>
                                <WorldCard record={record} onOpen={() => go({ record: record.entry.id })} />
                            </li>
                        ))}
                    </ul>
                    <LoadMore hasMore={query.hasNextPage} loading={query.isFetchingNextPage} onLoad={() => void query.fetchNextPage()} />
                </div>
            </PreparationState>
        </div>
    )
}
