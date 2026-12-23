"use client"

import { AlertTriangle, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { CHAPTER_LIMITS as L } from "../../../chapters/constants"
import type { ScopeDto } from "../../../chapters/dto"
import type { ScopeInput } from "../../../chapters/schema"
import { useMaterials } from "../../../hooks/useCampaignMaterials"
import type { StructureFreedom } from "../../../structure/constants"
import { costText } from "../materials/materials-ui"

/** O que as preparações de capítulos e de sessões pedem igual antes de começar. */

export const FREEDOM_HINTS: Record<StructureFreedom, string> = {
    faithful: "Só usa o que está no trecho das fontes e no seu plano. O que faltar fica em branco.",
    balanced: "Segue as fontes e completa as lacunas. O que a IA inventar vem marcado.",
    free: "Usa as fontes como inspiração e inventa à vontade. Tudo o que for novo vem marcado.",
}

const pagesText = ({ from, to }: Pick<ScopeDto, "from" | "to">) => (from === to ? `página ${from}` : `páginas ${from} a ${to}`)

interface SourceTexts {
    /** Nada citado. */
    none: string
    /** Botão que desfaz a correção. */
    reset: string
}

/** Uma linha do que vai ser preparado: o trecho das fontes, que o mestre pode corrigir, e o custo dela. */
export function SourceRow({ campaignId, title, estimate, texts, scopes, lost, onScopes, onRemove }: { campaignId: string; title: string; estimate: { scopes: ScopeDto[]; usd: number | null; warning?: string | null } | undefined; texts: SourceTexts; scopes: readonly ScopeInput[] | null; /** Trechos de uma versão que não está mais na campanha. */ lost?: (scope: ScopeInput) => boolean; onScopes: (scopes: readonly ScopeInput[] | null) => void; onRemove?: () => void }) {
    const shown = estimate?.scopes ?? []
    return (
        <li className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
            <div className="flex items-start gap-2">
                <p className="min-w-0 flex-1 break-words font-medium text-white">{title}</p>
                {estimate && estimate.usd !== null && <span className="shrink-0 text-xs text-white/50">{costText(estimate.usd)}</span>}
                {onRemove && (
                    <Button size="icon" variant="ghost" className="-my-1 size-8 pointer-coarse:size-10" aria-label={`Tirar “${title}”`} onClick={onRemove}>
                        <X aria-hidden />
                    </Button>
                )}
            </div>
            {estimate?.warning && (
                <p className="flex items-start gap-1.5 text-xs text-amber-200">
                    <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden /> {estimate.warning}
                </p>
            )}
            {scopes ? (
                <ScopeFields campaignId={campaignId} title={title} reset={texts.reset} scopes={scopes} lost={lost} onChange={onScopes} onReset={() => onScopes(null)} />
            ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs text-white/70">
                    <span className="min-w-0 flex-1">{!estimate ? "Procurando o trecho…" : shown.length ? shown.map((row) => `${row.title}, ${pagesText(row)}`).join(" · ") : texts.none}</span>
                    {estimate && (
                        <Button size="sm" variant="ghost" aria-label={`Corrigir o trecho de “${title}”`} onClick={() => onScopes(shown.map(({ materialId, from, to }) => ({ materialId, from, to })))}>
                            Corrigir
                        </Button>
                    )}
                </div>
            )}
        </li>
    )
}

function ScopeFields({ campaignId, title, reset, scopes, lost, onChange, onReset }: { campaignId: string; title: string; reset: string; scopes: readonly ScopeInput[]; lost?: (scope: ScopeInput) => boolean; onChange: (scopes: readonly ScopeInput[]) => void; onReset: () => void }) {
    const library = useMaterials(campaignId, true)
    const readable = (library.data?.items ?? []).filter(({ current }) => current.counts.done > 0)
    const put = (at: number, change: Partial<ScopeInput>) => onChange(scopes.map((row, i) => (i === at ? { ...row, ...change } : row)))
    const page = (value: string) => Math.max(1, Math.trunc(Number(value)) || 1)
    return (
        <div className="space-y-2">
            {!scopes.length && <p className="text-xs text-white/70">Nenhum trecho escolhido: a IA não lê os materiais.</p>}
            {scopes.map((row, i) => (
                <div key={i} role="group" aria-label={`Trecho ${i + 1} de “${title}”`} className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                    <div className="min-w-40 flex-1">
                        <Select value={row.materialId} onValueChange={(materialId) => put(i, { materialId, version: undefined, from: 1, to: Math.min(L.pages, readable.find((item) => item.id === materialId)?.current.counts.total ?? 1) || 1 })}>
                            <SelectTrigger aria-label="Material">
                                <SelectValue placeholder="Escolha um material" />
                            </SelectTrigger>
                            <SelectContent>
                                {readable.map((item) => (
                                    <SelectItem key={item.id} value={item.id}>
                                        {item.title}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <label className="flex items-center gap-1.5">
                        da página <Input type="number" inputMode="numeric" min={1} className="h-9 w-20" aria-label="Primeira página" value={row.from} onChange={(event) => put(i, { from: page(event.target.value) })} />
                    </label>
                    <label className="flex items-center gap-1.5">
                        à <Input type="number" inputMode="numeric" min={1} className="h-9 w-20" aria-label="Última página" value={row.to} onChange={(event) => put(i, { to: page(event.target.value) })} />
                    </label>
                    <Button size="icon" variant="ghost" className="size-8 pointer-coarse:size-10" aria-label={`Tirar o trecho ${i + 1}`} onClick={() => onChange(scopes.filter((_, at) => at !== i))}>
                        <X aria-hidden />
                    </Button>
                    <ScopeVersion scope={row} lost={lost?.(row) ?? false} current={readable.find((item) => item.id === row.materialId)?.current.version ?? null} onCurrent={(version) => put(i, { version })} />
                </div>
            ))}
            {scopes.some((row) => row.from > row.to || row.to - row.from >= L.pages) && (
                <p role="alert" className="text-xs text-amber-200">
                    Cada trecho vai da primeira à última página e tem até {L.pages} páginas.
                </p>
            )}
            <div className="flex flex-wrap gap-2">
                {scopes.length < L.scopes && readable.length > 0 && (
                    <Button size="sm" variant="outline" onClick={() => onChange([...scopes, { materialId: readable[0]!.id, from: 1, to: Math.max(1, Math.min(L.pages, readable[0]!.current.counts.total)) }])}>
                        <Plus aria-hidden /> Trecho
                    </Button>
                )}
                <Button size="sm" variant="ghost" onClick={onReset}>
                    {reset}
                </Button>
            </div>
        </div>
    )
}

/** O trecho guarda a versão em que foi escolhido: as mesmas páginas podem ter outro texto na mais nova. */
function ScopeVersion({ scope: { version }, lost, current, onCurrent }: { scope: ScopeInput; lost: boolean; current: number | null; onCurrent: (version: number) => void }) {
    if (!version || (!lost && (current === null || current === version))) return null
    return (
        <div className="flex w-full flex-wrap items-center gap-2">
            <p role={lost ? "alert" : undefined} className={lost ? "text-amber-200" : undefined}>
                {lost ? `A versão ${version} deste material, usada na última preparação, não está mais na campanha. Escolha outro trecho ou tire este.` : `Lê a versão ${version}, a da última preparação. A atual é a ${current}.`}
            </p>
            {current !== null && (
                <Button size="sm" variant="ghost" onClick={() => onCurrent(current)}>
                    Usar a versão atual
                </Button>
            )}
        </div>
    )
}
