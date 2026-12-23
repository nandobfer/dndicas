"use client"

import { useState } from "react"
import { Check, FileImage } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { SearchInput } from "@/components/ui/search-input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { useCampaignMaps } from "../../../hooks/useCampaignMaps"
import { useMaterials, useMaterialVersion } from "../../../hooks/useCampaignMaterials"
import { useMedia } from "../../../hooks/useCampaignMedia"
import type { Material } from "../../../media/schema"
import { CANDIDATE_SOURCE_LABELS, CANDIDATE_SOURCES, type CandidateSource } from "../../../scene-prep/constants"
import type { PlaceSource } from "../../../scene-prep/schema"
import type { Campaign } from "../../../types"
import { PreparationThumbnail } from "../PreparationThumbnail"

export interface Picked {
    source: PlaceSource
    name: string
    map: boolean
}
interface Props {
    campaign: Campaign
    onPick: (picked: Picked) => void
}
const TABS = CANDIDATE_SOURCES.map((value) => ({ value, label: CANDIDATE_SOURCE_LABELS[value] }))
const IMAGES = new Set(["image/png", "image/jpeg", "image/webp"])

/** Outra origem, escolhida à mão, quando nenhum achado serve. */
export function SourcePicker({ onClose, ...props }: Props & { onClose: () => void }) {
    const [tab, setTab] = useState<CandidateSource>("map")
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="full" data-testid="source-picker">
                <GlassModalHeader>
                    <GlassModalTitle>Escolher outra origem</GlassModalTitle>
                    <GlassModalDescription>Use um mapa da campanha, uma página de um material ou uma imagem da biblioteca. O original nunca muda.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-4">
                    <OptionTabs aria-label="De onde vem a imagem" options={TABS} value={tab} onChange={setTab} />
                    {tab === "map" ? <Maps {...props} /> : tab === "material" ? <Pages {...props} /> : <Images {...props} />}
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}

const GRID = "grid max-h-[50dvh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 lg:grid-cols-4"
function Loading() {
    return (
        <div role="status" aria-label="Carregando" className={GRID}>
            {Array.from({ length: 4 }, (_, i) => (
                <Skeleton key={i} className="aspect-video rounded-xl" />
            ))}
        </div>
    )
}
function Tile({ src, name, onClick }: { src: string; name: string; onClick: () => void }) {
    return (
        <li>
            <button type="button" onClick={onClick} className="w-full overflow-hidden rounded-xl border border-white/10 bg-white/[0.03] text-left text-sm text-white/85 outline-none hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-primary">
                <PreparationThumbnail src={src} alt="" />
                <span className="line-clamp-2 break-words p-2">{name}</span>
            </button>
        </li>
    )
}
const Failed = ({ retry }: { retry: () => void }) => <ErrorState card size="sm" title="Não foi possível carregar a lista." onRetry={retry} />

function Maps({ campaign, onPick }: Props) {
    const lib = useCampaignMaps(campaign, false)
    const items = lib.list.data?.items ?? []
    return (
        <div className="space-y-3">
            <SearchInput aria-label="Buscar mapa" placeholder="Buscar mapa" maxLength={120} value={lib.q} onChange={lib.search} debounceMs={300} />
            {lib.list.isError ? (
                <Failed retry={() => void lib.list.refetch()} />
            ) : lib.list.isLoading ? (
                <Loading />
            ) : !items.length ? (
                <EmptyState card size="sm" title="Nenhum mapa encontrado" />
            ) : (
                <ul className={GRID}>
                    {items.map((map) => (
                        <Tile key={map.id} src={map.thumbnail} name={map.name} onClick={() => onPick({ source: { source: "map", id: map.id, versionId: map.versionId }, name: map.name, map: true })} />
                    ))}
                </ul>
            )}
        </div>
    )
}

function Images({ campaign, onPick }: Props) {
    const [q, search] = useState("")
    const list = useMedia<{ items: Material[] }>(campaign, `?${new URLSearchParams({ section: "preparation", kind: "image", q, page: "1" })}`, 30000, { keep: "scene-prep" })
    const items = (list.data?.items ?? []).filter(({ mime }) => IMAGES.has(mime))
    return (
        <div className="space-y-3">
            <SearchInput aria-label="Buscar imagem" placeholder="Buscar imagem" maxLength={120} value={q} onChange={search} debounceMs={300} />
            {list.error ? (
                <Failed retry={() => list.reload()} />
            ) : !list.data ? (
                <Loading />
            ) : !items.length ? (
                <EmptyState card size="sm" title="Nenhuma imagem encontrada" />
            ) : (
                <ul className={GRID}>
                    {items.map((image) => (
                        <Tile key={image.id} src={`/api/campaigns/${campaign.id}/media/${image.id}/thumbnail`} name={image.name} onClick={() => onPick({ source: { source: "media", id: image.id }, name: image.name, map: false })} />
                    ))}
                </ul>
            )}
        </div>
    )
}

function Pages({ campaign, onPick }: Props) {
    const { data, isError, refetch } = useMaterials(campaign.id)
    const [chosen, choose] = useState<string | null>(null)
    const [page, setPage] = useState("1")
    const items = (data?.items ?? []).filter(({ current }) => current.kind === "pdf" || current.kind === "image")
    const material = items.find(({ id }) => id === chosen)
    const opened = useMaterialVersion(campaign.id, material?.id ?? "", material ? material.current.version : null)
    const parts = opened.data?.parts ?? []
    const last = parts.at(-1)?.part
    const number = Number(page)
    const valid = Number.isInteger(number) && number > 0 && (last === undefined || number <= last)
    const pick = (at: number) => material && onPick({ source: { source: "material", id: material.id, version: material.current.version, page: at }, name: material.current.kind === "pdf" ? `${material.title}, p. ${at}` : material.title, map: opened.data?.marks.some((mark) => mark.type === "map" && mark.part === at) ?? false })
    if (isError) return <Failed retry={() => void refetch()} />
    if (!data) return <Loading />
    if (!items.length) return <EmptyState card size="sm" title="Nenhum PDF ou imagem nos materiais" description="Envie as fontes da campanha em Materiais." />
    const drawings = (opened.data?.marks ?? []).filter(({ type }) => type === "map" || type === "image")
    return (
        <div className="space-y-3">
            <div className="space-y-1.5">
                <Label id="scene-prep-material">Material</Label>
                <Select
                    value={chosen ?? undefined}
                    onValueChange={(id) => {
                        choose(id)
                        setPage("1")
                    }}
                >
                    <SelectTrigger aria-labelledby="scene-prep-material">
                        <SelectValue placeholder="Escolha um PDF ou uma imagem" />
                    </SelectTrigger>
                    <SelectContent>
                        {items.map(({ id, title }) => (
                            <SelectItem key={id} value={id}>
                                {title}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            {material?.current.kind === "image" && (
                <Button onClick={() => pick(1)}>
                    <Check aria-hidden /> Usar esta imagem
                </Button>
            )}
            {material?.current.kind === "pdf" && (
                <>
                    {drawings.length > 0 && (
                        <div className="space-y-1.5">
                            <p className="text-sm font-medium text-white">Mapas e imagens achados na leitura</p>
                            <ul className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">
                                {drawings.map((mark, i) => (
                                    <li key={i}>
                                        <Button size="sm" variant="outline" onClick={() => pick(mark.part)}>
                                            <FileImage aria-hidden /> p. {mark.part}
                                            {mark.title && ` · ${mark.title.slice(0, 60)}`}
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                    <form
                        className="flex flex-wrap items-end gap-2"
                        onSubmit={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            if (valid) pick(number)
                        }}
                    >
                        <div className="space-y-1.5">
                            <Label htmlFor="scene-prep-page">Página{last ? ` (1 a ${last})` : ""}</Label>
                            <Input id="scene-prep-page" inputMode="numeric" className="w-28" value={page} onChange={(event) => setPage(event.target.value.replace(/\D/g, ""))} />
                        </div>
                        <Button type="submit" disabled={!valid}>
                            Abrir a página
                        </Button>
                    </form>
                </>
            )}
        </div>
    )
}
