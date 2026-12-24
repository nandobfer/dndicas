"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowLeft, ChevronLeft, ChevronRight, Copy, Crop, History, Link2, Minus, MoreHorizontal, Plus, Trash2, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from "@/components/ui/glass-popover"
import { SearchInput } from "@/components/ui/search-input"
import { cn } from "@/core/utils"
import { materialFile, useMaterial, useMaterialPart, useMaterialSearch, useMaterialVersion, type MaterialActions } from "../../../../hooks/useCampaignMaterials"
import { lostAccess } from "../../../../hooks/useCampaignWorld"
import { ARCHIVE_REFUSALS, MARK_TYPE_LABELS, MATERIAL_CATEGORY_LABELS, MATERIAL_KIND_LABELS, MATERIAL_LIMITS, type PartState } from "../../../../materials/constants"
import { formatPlace, parsePlace, type MaterialPlace } from "../../../../materials/references"
import type { MarkDto, MaterialDetailDto, MaterialRef, PartDto, VersionDetailDto } from "../../../../materials/types"
import { preparationHref } from "../../../../world/links"
import type { Campaign } from "../../../../types"
import type { PreparationNavigation } from "../../preparation-navigation"
import { CropForScene } from "../../scene-prep/CropForScene"
import { MaterialMenu, VersionStatus, type MaterialHandlers } from "../MaterialCard"
import { HitButton } from "../MaterialSearchResults"
import { PartSkeleton, ViewerSkeleton } from "../MaterialsSkeletons"
import { costText, KIND_ICON, plural, shortDate, skippedTotal, StateChip } from "../materials-ui"
import { AudioLines, AudioPlayer, hasOriginalView, PartText } from "./PartContent"
import { PdfPage, usePdf } from "./PdfPage"

const LISTED = 200

/** O material aberto numa versão e num lugar (página, seção, linha ou instante). A versão citada nunca é trocada em silêncio. */
export function MaterialViewer({ campaign, id, navigation, handlers, actions }: { campaign: Campaign; id: string; navigation: PreparationNavigation; handlers: MaterialHandlers; actions: MaterialActions }) {
    const campaignId = campaign.id
    const { location, go } = navigation
    const detail = useMaterial(campaignId, id)
    const material = detail.isError && lostAccess(detail.error) ? undefined : detail.data
    const number = location.version ?? material?.current.version ?? null
    const version = useMaterialVersion(campaignId, id, number)
    const opened = version.isError && lostAccess(version.error) ? undefined : version.data
    const back = useRef<HTMLButtonElement>(null)
    useEffect(() => back.current?.focus({ preventScroll: true }), [id])
    // Referência a um material que virou versão de outro: segue para lá, no mesmo lugar.
    const moved = material?.movedTo
    useEffect(() => {
        if (moved) go({ material: moved.materialId, version: location.version === null ? null : moved.version, place: location.place }, { replace: true })
    }, [moved, go, location.version, location.place])
    const gone = lostAccess(detail.error) || lostAccess(version.error)
    return (
        <section aria-label={material?.title ?? "Material"} data-testid="material-viewer" className="space-y-4">
            <Button ref={back} size="sm" variant="ghost" onClick={() => go({ material: null, version: null, place: null, ...(location.fromProposal ? { area: location.prep ? ("linha-do-tempo" as const) : location.script ? ("sessoes" as const) : ("estruturar" as const), term: "", fromProposal: false } : location.fromHistory ? { area: "historico" as const, term: "", fromHistory: false } : {}) })}>
                <ArrowLeft aria-hidden /> {location.fromProposal ? (location.script && !location.prep ? "Voltar ao roteiro" : "Voltar à proposta") : location.fromHistory ? "Voltar ao histórico" : location.term.trim() ? "Voltar aos resultados" : "Voltar aos materiais"}
            </Button>
            {gone ? (
                <EmptyState card size="sm" title="Material não encontrado" description="Ele ou esta versão pode ter sido excluído." />
            ) : material && opened && opened.version.version === number ? (
                <Opened campaign={campaign} material={material} opened={opened} navigation={navigation} handlers={handlers} actions={actions} />
            ) : detail.isError || version.isError ? (
                <ErrorState card size="sm" title="Não foi possível abrir o material." onRetry={() => void Promise.all([detail.refetch(), number === null ? undefined : version.refetch()])} isRetrying={detail.isFetching || version.isFetching} />
            ) : (
                <ViewerSkeleton />
            )}
        </section>
    )
}

function Versions({ material, shown, editable, actions, onOpen }: { material: MaterialDetailDto; shown: number; editable: boolean; actions: MaterialActions; onOpen: (version: number | null) => void }) {
    const [removing, setRemoving] = useState<number | null>(null)
    const { removeVersion, patch } = actions
    return (
        <>
            <GlassPopover>
                <GlassPopoverTrigger asChild>
                    <Button size="sm" variant="outline">
                        <History aria-hidden /> Versão {shown}
                    </Button>
                </GlassPopoverTrigger>
                <GlassPopoverContent align="end" className="w-80 max-w-[90vw] p-2">
                    <ul aria-label="Versões" className="max-h-80 space-y-1 overflow-y-auto">
                        {material.history.map((version) => (
                            <li key={version.id} className={cn("space-y-1.5 rounded-lg p-2 text-sm", version.version === shown && "bg-white/[0.06]")}>
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => onOpen(version.version === material.current.version ? null : version.version)} className="min-w-0 flex-1 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                                        <span className="block font-medium text-white">
                                            Versão {version.version}
                                            {version.version === material.current.version && " (atual)"}
                                        </span>
                                        <span className="block truncate text-xs text-white/60">
                                            {shortDate(version.createdAt)} · {version.name}
                                        </span>
                                    </button>
                                    <StateChip version={version} />
                                    {editable && material.history.length > 1 && (
                                        <Button size="sm" variant="ghost" aria-label={`Excluir a versão ${version.version}`} onClick={() => setRemoving(version.version)}>
                                            <Trash2 aria-hidden />
                                        </Button>
                                    )}
                                </div>
                                {editable && version.version !== material.current.version && version.counts.done > 0 && (
                                    <Button size="sm" variant="ghost" disabled={patch.isPending} onClick={() => patch.mutate({ id: material.id, revision: material.revision, current: version.version })}>
                                        Usar como atual
                                    </Button>
                                )}
                            </li>
                        ))}
                    </ul>
                </GlassPopoverContent>
            </GlassPopover>
            <ConfirmDialog
                open={removing !== null}
                onOpenChange={(open) => !open && setRemoving(null)}
                title={`Excluir a versão ${removing}?`}
                description="O arquivo e o que foi lido dele são apagados, e as referências a esta versão deixam de abrir."
                confirmLabel="Excluir versão"
                variant="destructive"
                pending={removeVersion.isPending}
                onConfirm={() =>
                    removing !== null &&
                    removeVersion.mutate(
                        { id: material.id, revision: material.revision, version: removing },
                        {
                            onSuccess: () => {
                                setRemoving(null)
                                if (removing === shown) onOpen(null)
                            },
                        },
                    )
                }
            />
        </>
    )
}

function Opened({ campaign, material, opened, navigation, handlers, actions }: { campaign: Campaign; material: MaterialDetailDto; opened: VersionDetailDto; navigation: PreparationNavigation; handlers: MaterialHandlers; actions: MaterialActions }) {
    const campaignId = campaign.id
    const [cropping, crop] = useState<number | null>(null)
    const { location, go } = navigation
    const { version, currentVersion } = opened
    const place = useMemo(() => parsePlace(location.place), [location.place])
    const numbers = useMemo(() => opened.parts.map(({ part }) => part), [opened.parts])
    const wanted = place?.part ?? numbers[0] ?? 1
    const number = numbers.length ? wanted : null
    const known = numbers.includes(wanted)
    const query = useMaterialPart(campaignId, material.id, version.version, known ? number : null)
    const part = query.data?.part === number && query.data.version === version.version ? query.data : undefined
    const quote = part && place?.start !== undefined ? part.text.slice(place.start, place.end) : ""
    const term = quote || location.term
    const old = version.version < currentVersion
    const Icon = KIND_ICON[version.kind]
    const move = (next: MaterialPlace, replace = false) => go({ place: formatPlace(next) }, { replace })
    const label = opened.parts.find((row) => row.part === number)?.label
    const copy = async () => {
        const href = preparationHref(campaignId, { area: "materiais", material: material.id, version: version.version, place: formatPlace(place ?? { part: number ?? 1 }) })
        try {
            await navigator.clipboard.writeText(`${material.title}${label ? `, ${label}` : ""} (versão ${version.version}): ${window.location.origin}${href}`)
            toast.success("Referência copiada.")
        } catch {
            toast.error("O navegador não deixou copiar.")
        }
    }
    return (
        <>
            <header className="flex flex-wrap items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
                <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0 flex-1 basis-56 space-y-2">
                    <div>
                        <h3 className="break-words text-base font-semibold text-white">{material.title}</h3>
                        <p className="text-xs text-white/60">
                            {MATERIAL_KIND_LABELS[version.kind]} · {MATERIAL_CATEGORY_LABELS[material.category]}
                            {version.cost && ` · leitura por IA: ${costText(version.cost.usd)}`}
                        </p>
                        {version.address && (
                            <a href={version.address} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 text-xs text-primary hover:underline">
                                <Link2 className="size-3 shrink-0" aria-hidden /> <span className="truncate">{version.address}</span>
                            </a>
                        )}
                    </div>
                    <VersionStatus material={material} version={version} handlers={handlers} />
                </div>
                <div className="flex flex-wrap gap-2">
                    <Versions material={material} shown={version.version} editable={handlers.editable} actions={actions} onOpen={(next) => go({ version: next, place: null })} />
                    {handlers.editable && known && hasOriginalView(version.kind) && (
                        <Button size="sm" variant="outline" onClick={() => crop(wanted)}>
                            <Crop aria-hidden /> Recortar
                        </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => void copy()}>
                        <Copy aria-hidden /> Copiar referência
                    </Button>
                    <MaterialMenu
                        material={material}
                        version={version.version}
                        handlers={handlers}
                        trigger={
                            <Button size="sm" variant="ghost" aria-label={`Opções de ${material.title}`}>
                                <MoreHorizontal aria-hidden />
                            </Button>
                        }
                    />
                </div>
            </header>
            {cropping !== null && <CropForScene campaign={campaign} session={location.script} picked={{ source: { source: "material", id: material.id, version: version.version, page: cropping }, name: label ? `${material.title}, ${label}` : material.title, map: part?.visual?.map ?? true }} onClose={() => crop(null)} />}
            {old && (
                <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden />
                    <p className="min-w-0 flex-1 basis-56">
                        Você está na versão {version.version}. A atual é a {currentVersion}.
                    </p>
                    <Button size="sm" variant="outline" onClick={() => go({ version: null, place: null, ...(quote ? { term: quote.slice(0, MATERIAL_LIMITS.queryMax) } : {}) })}>
                        {term.trim() ? "Procurar na versão atual" : "Abrir a versão atual"}
                    </Button>
                </div>
            )}
            {version.kind === "archive" ? (
                <Skipped version={version} />
            ) : !numbers.length ? (
                <EmptyState card size="sm" icon={Icon} title={version.state === "failed" ? "Este material não foi lido." : "A leitura ainda não começou."} description={version.state === "failed" ? "Veja o motivo acima ou baixe o original." : "O conteúdo aparece aqui assim que for lido."} />
            ) : (
                <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
                    <Side campaignId={campaignId} material={material} opened={opened} number={wanted} place={place} navigation={navigation} move={move} />
                    <div className="min-w-0 space-y-3">
                        <Pager numbers={numbers} number={wanted} label={label} onMove={(next) => move({ part: next }, true)} />
                        {!known ? (
                            <EmptyState card size="sm" title="Este lugar não existe nesta versão." />
                        ) : (
                            <Content campaignId={campaignId} material={material} opened={opened} part={part} failed={query.isError} retry={() => void query.refetch()} place={place} term={term} move={move} />
                        )}
                        {part && <CrossReferences marks={part.marks} onMove={move} />}
                    </div>
                </div>
            )}
        </>
    )
}

function Pager({ numbers, number, label, onMove }: { numbers: number[]; number: number; label?: string; onMove: (part: number) => void }) {
    const [typed, setTyped] = useState<string | null>(null)
    const index = numbers.indexOf(number)
    const last = numbers.at(-1)!
    if (numbers.length === 1) return null
    return (
        <nav aria-label="Páginas e partes" className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={index === 0} onClick={() => onMove(numbers[Math.max(0, index - 1)]!)} aria-label="Anterior">
                <ChevronLeft aria-hidden />
            </Button>
            <form
                className="flex items-center gap-2 text-sm text-white/60"
                onSubmit={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    const next = Number(typed)
                    if (numbers.includes(next)) onMove(next)
                    setTyped(null)
                }}
            >
                <Input className="h-8 w-16 text-center tabular-nums" inputMode="numeric" aria-label="Ir para" value={typed ?? String(number)} onChange={(event) => setTyped(event.target.value.replace(/\D/g, ""))} onBlur={() => setTyped(null)} />
                de {last}
            </form>
            <Button size="sm" variant="outline" disabled={index === numbers.length - 1} onClick={() => onMove(numbers[index + 1] ?? last)} aria-label="Próxima">
                <ChevronRight aria-hidden />
            </Button>
            {label && <p className="min-w-0 flex-1 truncate text-sm text-white/60">{label}</p>}
        </nav>
    )
}

type View = "original" | "text" | "both"
const VIEWS = [
    { value: "original", label: "Original" },
    { value: "text", label: "Texto lido" },
    { value: "both", label: "Lado a lado" },
] as const

function Content({ campaignId, material, opened: { version }, part, failed, retry, place, term, move }: { campaignId: string; material: MaterialDetailDto; opened: VersionDetailDto; part: PartDto | undefined; failed: boolean; retry: () => void; place: MaterialPlace | null; term: string; move: (place: MaterialPlace) => void }) {
    const url = materialFile(campaignId, material.id, version.version)
    const original = hasOriginalView(version.kind)
    const [choice, setChoice] = useState<View | null>(null)
    const [zoom, setZoom] = useState(100)
    // O que a IA leu fica ao lado do original, para conferir.
    const view: View = !original ? "text" : (choice ?? (part && part.method !== "native" ? "both" : "original"))
    const pdf = usePdf(version.kind === "pdf" && view !== "text" ? url : null)
    /** Fala tocada pelo mestre; um lugar vindo da URL ou da pesquisa só posiciona o áudio. */
    const [played, setPlayed] = useState<{ at: number } | null>(null)
    const at = place?.at
    const seek = useMemo(() => (at === undefined ? null : played?.at === at ? { at, play: true, played } : { at, play: false }), [at, played])
    const text = failed ? (
        <ErrorState card size="sm" title="Não foi possível abrir esta parte." onRetry={retry} />
    ) : !part ? (
        <PartSkeleton />
    ) : version.kind === "audio" ? (
        <AudioLines
            part={part}
            place={place}
            term={term}
            onSeek={(next) => {
                setPlayed({ at: next })
                move({ part: part.part, at: next })
            }}
        />
    ) : (
        <PartText part={part} place={place} term={term} />
    )
    return (
        <div className="space-y-3">
            {version.kind === "audio" && <AudioPlayer src={url} seek={seek} />}
            {original && (
                <div className="flex flex-wrap items-center gap-2">
                    <OptionTabs aria-label="Como ver" options={VIEWS} value={view} onChange={setChoice} />
                    {view !== "text" && (
                        <div role="group" aria-label="Zoom" className="ml-auto flex items-center gap-1 text-xs tabular-nums text-white/60">
                            <Button size="sm" variant="ghost" aria-label="Diminuir" disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}>
                                <Minus aria-hidden />
                            </Button>
                            {zoom}%
                            <Button size="sm" variant="ghost" aria-label="Aumentar" disabled={zoom >= 300} onClick={() => setZoom(zoom + 25)}>
                                <Plus aria-hidden />
                            </Button>
                        </div>
                    )}
                </div>
            )}
            <div className={cn("grid items-start gap-3", view === "both" && "xl:grid-cols-2")}>
                {view !== "text" &&
                    (version.kind === "pdf" ? (
                        <PdfPage source={pdf} page={place?.part ?? 1} needle={term} zoom={zoom} />
                    ) : (
                        <div className="overflow-auto rounded-lg bg-black/30">
                            {/* eslint-disable-next-line @next/next/no-img-element -- arquivo privado, pela rota autenticada */}
                            <img src={url} alt={part?.visual?.description || material.title} className="mx-auto max-w-none rounded-lg" style={{ width: `${zoom}%` }} />
                        </div>
                    ))}
                {view !== "original" && <div className={cn("min-w-0 rounded-xl border border-white/10 bg-white/[0.03]", version.kind === "audio" && "max-h-[60vh] overflow-y-auto")}>{text}</div>}
            </div>
        </div>
    )
}

function CrossReferences({ marks, onMove }: { marks: MarkDto[]; onMove: (place: MaterialPlace) => void }) {
    const references = marks.filter((mark) => mark.type === "reference" && mark.target !== null)
    if (!references.length) return null
    return (
        <div className="flex flex-wrap items-center gap-2 text-sm text-white/60">
            Citado aqui:
            {references.map((mark, i) => (
                <Button key={i} size="sm" variant="outline" onClick={() => onMove({ part: mark.target! })}>
                    <Link2 aria-hidden /> {mark.title}
                </Button>
            ))}
        </div>
    )
}

type Tab = "outline" | "marks" | "parts"
const DOT: Record<PartState, string> = { done: "bg-emerald-400", pending: "bg-white/30", failed: "bg-red-400", unreadable: "bg-amber-300" }
const PART_STATE: Record<PartState, string> = { done: "lida", pending: "ainda não lida", failed: "falhou", unreadable: "sem leitura possível" }

function Side({ campaignId, material, opened: { version, marks, parts }, number, place, navigation: { location, go }, move }: { campaignId: string; material: MaterialDetailDto; opened: VersionDetailDto; number: number; place: MaterialPlace | null; navigation: PreparationNavigation; move: (place: MaterialPlace) => void }) {
    const outline = marks.filter(({ type }) => type === "chapter" || type === "section")
    const found = marks.filter(({ type }) => type !== "chapter" && type !== "section" && type !== "reference")
    const tabs = [...(outline.length ? [{ value: "outline" as const, label: "Sumário" }] : []), ...(found.length ? [{ value: "marks" as const, label: "Destaques", title: "Tabelas, fichas, mapas e imagens" }] : []), { value: "parts" as const, label: version.kind === "pdf" ? "Páginas" : "Partes" }]
    const [choice, setChoice] = useState<Tab | null>(null)
    const [limit, setLimit] = useState(LISTED)
    const tab = tabs.some(({ value }) => value === choice) ? choice! : tabs[0]!.value
    const searching = location.term.trim().length >= MATERIAL_LIMITS.queryMin
    const search = useMaterialSearch(campaignId, location.term, { material: material.id, version: version.version })
    const hits = search.data?.groups[0]?.hits ?? []
    const row = "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-white/75 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary aria-[current]:bg-primary/15 aria-[current]:text-white"
    // O item do sumário em que a página aberta está: o último que começa antes dela.
    const chapter = outline.filter((mark) => mark.part <= number).at(-1)
    const list = tab === "parts" ? parts : tab === "outline" ? outline : found
    const openHit = (ref: MaterialRef) => move({ part: ref.part, start: ref.start, end: ref.end, at: ref.at })
    return (
        <aside aria-label="Navegar no material" className="min-w-0 space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 lg:sticky lg:top-[calc(var(--site-header-bottom,0px)_+_1rem)]">
            <SearchInput value={location.term} maxLength={MATERIAL_LIMITS.queryMax} onChange={(term) => go({ term })} isLoading={searching && search.isFetching} placeholder="Pesquisar neste material..." aria-label="Pesquisar neste material" />
            {searching ? (
                <div className="max-h-[50vh] space-y-1 overflow-y-auto lg:max-h-[65vh]" aria-label="Ocorrências" role="group">
                    {search.isError ? (
                        <ErrorState card size="sm" title="Não foi possível pesquisar." onRetry={() => void search.refetch()} isRetrying={search.isFetching} />
                    ) : search.data && !hits.length ? (
                        <p className="p-2 text-sm text-white/60">Nada encontrado nesta versão.</p>
                    ) : (
                        hits.map((hit, i) => <HitButton key={i} hit={hit} onOpen={openHit} current={hit.ref.part === place?.part && hit.ref.start === place.start && hit.ref.at === place.at} />)
                    )}
                </div>
            ) : (
                <>
                    {tabs.length > 1 && (
                        <OptionTabs
                            aria-label="Navegação"
                            size="xs"
                            options={tabs}
                            value={tab}
                            onChange={(next) => {
                                setChoice(next)
                                setLimit(LISTED)
                            }}
                        />
                    )}
                    <ul className="max-h-[40vh] space-y-0.5 overflow-y-auto lg:max-h-[60vh]">
                        {tab === "parts"
                            ? parts.slice(0, limit).map((part) => (
                                  <li key={part.part}>
                                      <button type="button" className={row} aria-current={part.part === number || undefined} onClick={() => move({ part: part.part })}>
                                          <span className={cn("size-2 shrink-0 rounded-full", DOT[part.state])} aria-hidden />
                                          <span className="truncate">{part.label}</span>
                                          <span className="sr-only">, {PART_STATE[part.state]}</span>
                                      </button>
                                  </li>
                              ))
                            : (tab === "outline" ? outline : found).slice(0, limit).map((mark, i) => (
                                  <li key={i}>
                                      <button type="button" className={row} aria-current={(tab === "outline" ? mark === chapter : mark.part === number) || undefined} onClick={() => move({ part: mark.part, ...(tab === "outline" && mark.start !== null ? { start: mark.start, end: mark.start + mark.title.length } : {}) })} style={tab === "outline" ? { paddingLeft: `${0.5 + Math.min(3, mark.level - 1) * 0.75}rem` } : undefined}>
                                          <span className="min-w-0 flex-1 break-words">{mark.title || MARK_TYPE_LABELS[mark.type]}</span>
                                          <span className="shrink-0 text-xs text-white/40">{tab === "marks" ? `${MARK_TYPE_LABELS[mark.type]} · ${mark.part}` : mark.part}</span>
                                      </button>
                                  </li>
                              ))}
                    </ul>
                    {list.length > limit && (
                        <Button size="sm" variant="ghost" className="w-full" onClick={() => setLimit(limit + LISTED)}>
                            Mostrar mais
                        </Button>
                    )}
                </>
            )}
        </aside>
    )
}

function Skipped({ version }: { version: VersionDetailDto["version"] }) {
    const hidden = skippedTotal(version) - version.skipped.length
    const totals = Object.entries(version.skippedCounts) as [keyof typeof ARCHIVE_REFUSALS, number][]
    if (!version.skipped.length) return <EmptyState card size="sm" icon={KIND_ICON.archive} title="Tudo o que havia no compactado virou material." description="Cada arquivo aparece na lista, na pasta com o nome deste." />
    return (
        <section aria-label="Itens que ficaram de fora" className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <h4 className="text-sm font-semibold text-white">Ficaram de fora</h4>
            <ul className="max-h-96 divide-y divide-white/10 overflow-y-auto text-sm">
                {version.skipped.map(({ path, reason }, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 py-1.5">
                        <span className="min-w-0 break-all text-white/80">{path}</span>
                        <span className="text-amber-200">{ARCHIVE_REFUSALS[reason]}</span>
                    </li>
                ))}
            </ul>
            {hidden > 0 && (
                <p className="text-sm text-white/60">
                    E mais {plural(hidden, ["item", "itens"])}. No total: {totals.map(([reason, n]) => `${ARCHIVE_REFUSALS[reason]} (${n.toLocaleString("pt-BR")})`).join(", ")}.
                </p>
            )}
        </section>
    )
}
