"use client"

import { useMemo } from "react"
import { Filter, GitCompareArrows, History, List, Loader2, Map as MapIcon, MapPin, Plus, Route, ScrollText, Sparkles, Spline, Waypoints, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { GlassSelector } from "@/components/ui/glass-selector"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import type { JournalMentionDto } from "../../../journal/types"
import type { TimelineViewMode } from "../../../world/links"
import { PreparationToolbar } from "../PreparationToolbar"
import { canPrepare } from "../../../chapters/view"
import { useTimeline, useTimelineActions, useTimelineChapters } from "./timeline-context"
import { Portrait } from "./timeline-ui"

const MODES = [
    { value: "mapa" as const, label: <span className="flex items-center gap-1.5"><MapIcon className="size-4" aria-hidden /> Mapa</span> },
    { value: "linha" as const, label: <span className="flex items-center gap-1.5"><Spline className="size-4" aria-hidden /> Linha</span> },
    { value: "lista" as const, label: <span className="flex items-center gap-1.5"><List className="size-4" aria-hidden /> Lista</span> },
]
const KEYS: (keyof JournalMentionDto)[] = ["title"]

export function TimelineToolbar({ mode, entity, saving, refreshing, comparing, onCompare, onMode, onEntity, onPick }: { mode: TimelineViewMode; entity: string | null; saving: boolean; refreshing: boolean; /** As camadas estão sobrepostas. */ comparing: boolean; /** Nulo: não há o que comparar, como numa versão antiga. */ onCompare: (() => void) | null; onMode: (mode: TimelineViewMode) => void; onEntity: (id: string | null) => void; /** Começa a escolha dos capítulos a preparar. */ onPick: () => void }) {
    const { content, facts, entries, filter } = useTimeline()
    const { editable, add, ask, open } = useTimelineActions()
    const chapters = useTimelineChapters()
    const options = useMemo(() => [...entries.values()].sort((a, b) => a.title.localeCompare(b.title, "pt-BR")), [entries])
    const chosen = entity ? entries.get(entity) : undefined
    return (
        <PreparationToolbar
            icon={Route}
            title="Linha do tempo"
            count={content.nodes.length}
            refreshing={refreshing}
            filters={
                <>
                    {saving && (
                        <span role="status" className="flex items-center gap-1.5 text-xs text-white/60">
                            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Salvando…
                        </span>
                    )}
                    <SearchPicker
                        items={options}
                        getKey={(item) => item.id}
                        searchKeys={KEYS}
                        selectedKey={entity}
                        onPick={(item) => onEntity(item.id)}
                        searchLabel="Buscar registro no plano"
                        listLabel="Registros citados no plano"
                        emptyText="Nenhum registro ligado ao plano ainda"
                        emptySearchText="Nenhum registro encontrado"
                        contentClassName="w-72 max-w-[calc(100vw-1rem)]"
                        renderItem={(item) => (
                            <span className="flex min-w-0 items-center gap-2">
                                <Portrait entry={item} className="size-6 shrink-0" />
                                <span className="min-w-0 truncate">{item.title}</span>
                                <span className="shrink-0 text-xs text-white/50">{JOURNAL_ENTRY_KIND_LABELS[item.kind]}</span>
                            </span>
                        )}
                        trigger={
                            <Button type="button" size="sm" variant="outline" aria-label={entity ? `Filtro: ${chosen?.title ?? "registro removido"}` : "Filtrar por registro"} className="max-w-52">
                                <Filter aria-hidden /> <span className="truncate">{entity ? (chosen?.title ?? "Registro removido") : "Filtrar"}</span>
                                {filter && <span className="tabular-nums opacity-70">{filter.matches.size}</span>}
                            </Button>
                        }
                    />
                    {entity && (
                        <Button type="button" size="icon" variant="ghost" className="size-9" aria-label="Limpar filtro" onClick={() => onEntity(null)}>
                            <X aria-hidden />
                        </Button>
                    )}
                    <div role="group" aria-label="Como ver o plano">
                        <GlassSelector size="sm" value={mode} options={MODES} onChange={(next) => onMode(next as TimelineViewMode)} layoutId="timeline-view-mode" />
                    </div>
                    {onCompare && (
                        <Button type="button" size="sm" variant={comparing ? "default" : "outline"} aria-pressed={comparing} onClick={onCompare}>
                            <GitCompareArrows aria-hidden /> Comparar
                        </Button>
                    )}
                </>
            }
            actions={
                <>
                    {mode === "lista" && content.currentNodeId && (
                        <Button size="sm" variant="ghost" onClick={() => open(content.currentNodeId)}>
                            <MapPin aria-hidden /> Momento atual
                        </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => ask({ type: "versions" })}>
                        <History aria-hidden /> Versões
                    </Button>
                    {chapters?.editable && !chapters.picking && content.nodes.some((node) => canPrepare(node, facts)) && (
                        <Button size="sm" variant="outline" onClick={onPick}>
                            <Sparkles aria-hidden /> Preparar capítulos
                        </Button>
                    )}
                    {editable && (
                        <>
                            {!content.story && (
                                <Button size="sm" variant="ghost" onClick={() => ask({ type: "story" })}>
                                    <ScrollText aria-hidden /> História
                                </Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={() => ask({ type: "arcs" })}>
                                <Waypoints aria-hidden /> Arcos
                            </Button>
                            <Button size="sm" onClick={() => add("chapter", null)}>
                                <Plus aria-hidden /> Capítulo
                            </Button>
                        </>
                    )}
                </>
            }
        />
    )
}
