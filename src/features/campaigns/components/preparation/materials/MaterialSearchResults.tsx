"use client"

import { SearchX, Sparkles } from "lucide-react"
import { apiErrorMessage } from "@/lib/api"
import { useMaterialSearch } from "../../../hooks/useCampaignMaterials"
import { usePreparationSearch } from "../../../hooks/usePreparationTelemetry"
import type { MaterialCategory } from "../../../materials/constants"
import type { MaterialRef, SearchHitDto } from "../../../materials/types"
import { PreparationState, preparationStatus } from "../PreparationState"
import { KIND_ICON } from "./materials-ui"
import { MaterialsGridSkeleton } from "./MaterialsSkeletons"

export function HitButton({ hit, onOpen, current }: { hit: SearchHitDto; onOpen: (ref: MaterialRef) => void; current?: boolean }) {
    return (
        <button
            type="button"
            aria-current={current || undefined}
            onClick={() => onOpen(hit.ref)}
            className="block w-full rounded-lg border border-transparent px-3 py-2 text-left text-sm text-white/70 transition-colors hover:border-primary/40 hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary aria-[current]:border-primary/60 aria-[current]:bg-primary/10"
        >
            <span className="mb-0.5 flex items-center gap-2 text-xs font-medium text-white/50">
                {hit.label}
                {hit.ai && (
                    <span className="inline-flex items-center gap-1">
                        <Sparkles className="size-3" aria-hidden /> Lido por IA
                    </span>
                )}
            </span>
            <span className="break-words">
                {hit.before}
                <mark className="rounded bg-primary/40 px-0.5 text-white">{hit.match}</mark>
                {hit.after}
            </span>
        </button>
    )
}

export function MaterialSearchResults({ campaignId, term, category, enabled, onOpen, onClear }: { campaignId: string; term: string; category: MaterialCategory | null; enabled: boolean; onOpen: (ref: MaterialRef) => void; onClear: () => void }) {
    const query = useMaterialSearch(campaignId, term, { category: category ?? undefined, enabled })
    const groups = query.data?.groups ?? []
    usePreparationSearch(enabled && query.isSuccess, groups.length)
    return (
        <PreparationState
            status={preparationStatus({ loading: query.isPending, error: query.isError && !query.data, count: groups.length, filtered: true })}
            loading={<MaterialsGridSkeleton cards={3} />}
            error={{ title: "Não foi possível pesquisar.", description: query.isError ? apiErrorMessage(query.error, "Verifique a conexão e tente de novo.") : undefined, onRetry: () => void query.refetch(), retrying: query.isFetching }}
            noResults={{ icon: SearchX, title: `Nada encontrado para “${term.trim()}”.`, description: "A pesquisa cobre o que já foi lido na versão atual de cada material.", action: { label: "Limpar pesquisa", variant: "outline", onClick: onClear } }}
        >
            <div className="space-y-4">
                {groups.map(({ material, hits }) => {
                    const Icon = KIND_ICON[material.kind]
                    return (
                        <section key={material.id} aria-label={material.title} className="space-y-1 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                            <h4 className="flex items-center gap-2 px-1 pb-1 text-sm font-semibold text-white">
                                <Icon className="size-4 shrink-0 text-primary" aria-hidden /> <span className="min-w-0 break-words">{material.title}</span>
                                <span className="text-xs font-normal text-white/50">{hits.length}</span>
                            </h4>
                            {hits.map((hit, i) => (
                                <HitButton key={i} hit={hit} onOpen={onOpen} />
                            ))}
                        </section>
                    )
                })}
                {query.data?.more && <p className="text-center text-xs text-white/50">Há mais ocorrências. Use palavras mais específicas ou abra o material e pesquise nele.</p>}
            </div>
        </PreparationState>
    )
}
