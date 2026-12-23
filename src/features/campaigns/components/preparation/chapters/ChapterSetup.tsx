"use client"

import { useEffect, useId, useState } from "react"
import { AlertTriangle, Loader2, Plus, Sparkles, X } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { CHAPTER_LIMITS as L } from "../../../chapters/constants"
import type { ChapterEstimateDto, ChaptersDto, ScopeDto } from "../../../chapters/dto"
import { chapterStartSchema, type ChapterStartInput, type ScopeInput } from "../../../chapters/schema"
import type { PlanPacing } from "../../../chapters/types"
import { useChaptersEstimate, type ChapterActions } from "../../../hooks/useCampaignChapters"
import { useMaterials } from "../../../hooks/useCampaignMaterials"
import { STRUCTURE_FREEDOM_LABELS, STRUCTURE_FREEDOMS, type StructureFreedom } from "../../../structure/constants"
import { costText, plural } from "../materials/materials-ui"
import { useTimeline, useTimelineChapters } from "../timeline/timeline-context"
import { PacingFields } from "./PacingFields"

const FREEDOM_HINTS: Record<StructureFreedom, string> = {
    faithful: "Só usa o que está no trecho das fontes e no seu plano. O que faltar fica em branco.",
    balanced: "Segue as fontes e completa as lacunas. O que a IA inventar vem marcado.",
    free: "Usa as fontes como inspiração e inventa à vontade. Tudo o que for novo vem marcado.",
}
/** Espera o mestre parar de mexer antes de recalcular. */
const SETTLE_MS = 400

const pagesText = ({ from, to }: Pick<ScopeDto, "from" | "to">) => (from === to ? `página ${from}` : `páginas ${from} a ${to}`)

/** O que preparar e como (DND-129). Um capítulo ou vários: cada um tem a sua preparação e as suas fontes. */
export function ChapterSetup({ campaignId, ids, chapters, actions, freedom: initial = "balanced", guidance: before = "", onStarted, onClose }: { campaignId: string; ids: readonly string[]; chapters: ChaptersDto; actions: ChapterActions; freedom?: StructureFreedom; guidance?: string; onStarted: (ids: readonly string[]) => void; onClose: () => void }) {
    const scope = useId()
    const { tree } = useTimeline()
    const runs = useTimelineChapters()?.runs
    const [chosen, setChosen] = useState(ids)
    const [pacing, setPacing] = useState<PlanPacing>(chapters.pacing ?? { minutes: null, pace: "normal" })
    const [freedom, setFreedom] = useState(initial)
    const [guidance, setGuidance] = useState(before)
    /** Trechos que o mestre corrigiu, por capítulo; sem entrada, valem os que o capítulo cita. */
    const [scopes, setScopes] = useState<ReadonlyMap<string, readonly ScopeInput[]>>(new Map())
    const [error, setError] = useState<string | null>(null)
    const alive = chosen.filter((id) => tree.byId.has(id))
    const input: ChapterStartInput = { chapters: alive.map((id) => ({ id, revision: runs?.get(id)?.revision ?? 0, scopes: scopes.has(id) ? [...scopes.get(id)!] : null })), ...pacing, freedom, guidance: "" }
    const asked = JSON.stringify(input)
    const [settled, settle] = useState(asked)
    useEffect(() => {
        if (asked === settled) return
        const timer = setTimeout(() => settle(asked), SETTLE_MS)
        return () => clearTimeout(timer)
    }, [asked, settled])
    const valid = chapterStartSchema.safeParse(JSON.parse(settled)).success
    const estimate = useChaptersEstimate(campaignId, valid ? (JSON.parse(settled) as ChapterStartInput) : null)
    const calculating = asked !== settled || estimate.isFetching
    const start = async () => {
        const parsed = chapterStartSchema.safeParse({ ...input, guidance })
        if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Confira os dados.")
        setError(null)
        if ((await actions.start(parsed.data)) === "saved") onStarted(alive)
    }
    const one = alive.length === 1 ? tree.byId.get(alive[0]!)!.title : null
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="xl" data-testid="chapter-setup">
                <GlassModalHeader>
                    <GlassModalTitle>{one ? `Preparar “${one}”` : `Preparar ${plural(alive.length, ["capítulo", "capítulos"])}`}</GlassModalTitle>
                    <GlassModalDescription>A IA propõe situações, elenco, pistas, marcos e sessões. Você revisa antes de qualquer coisa entrar no plano.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-5">
                    {chapters.ai.reason && (
                        <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {chapters.ai.reason}
                        </p>
                    )}
                    <PacingFields value={pacing} recent={chapters.recent} onChange={setPacing} />
                    <div className="space-y-1.5">
                        <span id={`${scope}-freedom`} className="block text-sm font-medium text-white">
                            Liberdade da IA
                        </span>
                        <OptionTabs aria-labelledby={`${scope}-freedom`} value={freedom} options={STRUCTURE_FREEDOMS.map((value) => ({ value, label: STRUCTURE_FREEDOM_LABELS[value] }))} onChange={setFreedom} />
                        <p className="text-xs text-white/60">{FREEDOM_HINTS[freedom]}</p>
                    </div>
                    <section aria-label="Trecho das fontes" className="space-y-2">
                        <h3 className="text-sm font-medium text-white">Trecho das fontes</h3>
                        <ul className="space-y-2">
                            {alive.map((id) => (
                                <ChapterRow
                                    key={id}
                                    campaignId={campaignId}
                                    title={tree.byId.get(id)!.title}
                                    estimate={estimate.data?.chapters.find((row) => row.id === id)}
                                    scopes={scopes.get(id) ?? null}
                                    onScopes={(rows) =>
                                        setScopes((now) => {
                                            const map = new Map(now)
                                            if (rows) map.set(id, rows)
                                            else map.delete(id)
                                            return map
                                        })
                                    }
                                    onRemove={alive.length > 1 ? () => setChosen(alive.filter((other) => other !== id)) : undefined}
                                />
                            ))}
                        </ul>
                    </section>
                    <div className="space-y-1.5">
                        <Label htmlFor={`${scope}-guidance`}>
                            Orientação <span className="font-normal text-white/50">(opcional)</span>
                        </Label>
                        <Textarea id={`${scope}-guidance`} rows={3} maxLength={L.guidance} value={guidance} placeholder="Ex.: mais investigação do que combate, e o duque precisa parecer confiável." onChange={(event) => setGuidance(event.target.value)} />
                    </div>
                    <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/80">
                        {calculating ? (
                            <>
                                <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden /> Calculando o custo…
                            </>
                        ) : estimate.data ? (
                            <>
                                Cerca de {plural(estimate.data.calls, ["pedido", "pedidos"])} à IA. {estimate.data.usd === null ? "Não há como estimar o custo com o modelo escolhido." : `Custo estimado: ${costText(estimate.data.usd)}.`}
                            </>
                        ) : (
                            "Não foi possível estimar o custo agora."
                        )}
                    </p>
                    {alive.some((id) => runs?.has(id)) && <p className="text-xs text-white/60">O que você aplicou, editou, recusou ou bloqueou é mantido.</p>}
                    {error && (
                        <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-sm text-amber-100">
                            {error}
                        </p>
                    )}
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" onClick={onClose} disabled={actions.busy}>
                        Cancelar
                    </Button>
                    <Button onClick={() => void start()} disabled={!chapters.ai.available || actions.busy || !alive.length}>
                        {actions.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles aria-hidden />} Preparar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}

function ChapterRow({ campaignId, title, estimate, scopes, onScopes, onRemove }: { campaignId: string; title: string; estimate: ChapterEstimateDto["chapters"][number] | undefined; scopes: readonly ScopeInput[] | null; onScopes: (scopes: readonly ScopeInput[] | null) => void; onRemove?: () => void }) {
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
                <ScopeFields campaignId={campaignId} title={title} scopes={scopes} onChange={onScopes} onReset={() => onScopes(null)} />
            ) : (
                <div className="flex flex-wrap items-center gap-2 text-xs text-white/70">
                    <span className="min-w-0 flex-1">{!estimate ? "Procurando o trecho…" : shown.length ? shown.map((row) => `${row.title}, ${pagesText(row)}`).join(" · ") : "Este capítulo não cita nenhum material: a IA parte do seu plano e da orientação."}</span>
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

function ScopeFields({ campaignId, title, scopes, onChange, onReset }: { campaignId: string; title: string; scopes: readonly ScopeInput[]; onChange: (scopes: readonly ScopeInput[]) => void; onReset: () => void }) {
    const library = useMaterials(campaignId, true)
    const readable = (library.data?.items ?? []).filter(({ current }) => current.counts.done > 0)
    const put = (at: number, change: Partial<ScopeInput>) => onChange(scopes.map((row, i) => (i === at ? { ...row, ...change } : row)))
    const page = (value: string) => Math.max(1, Math.trunc(Number(value)) || 1)
    return (
        <div className="space-y-2">
            {scopes.map((row, i) => (
                <div key={i} role="group" aria-label={`Trecho ${i + 1} de “${title}”`} className="flex flex-wrap items-center gap-2 text-xs text-white/60">
                    <div className="min-w-40 flex-1">
                        <Select value={row.materialId} onValueChange={(materialId) => put(i, { materialId, from: 1, to: Math.min(L.pages, readable.find((item) => item.id === materialId)?.current.counts.total ?? 1) || 1 })}>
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
                    Usar o que o capítulo cita
                </Button>
            </div>
        </div>
    )
}
