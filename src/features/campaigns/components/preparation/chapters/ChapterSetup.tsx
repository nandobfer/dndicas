"use client"

import { useEffect, useId, useState } from "react"
import { AlertTriangle, Loader2, Sparkles } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { CHAPTER_LIMITS as L } from "../../../chapters/constants"
import type { ChaptersDto } from "../../../chapters/dto"
import { chapterStartSchema, type ChapterStartInput, type ScopeInput } from "../../../chapters/schema"
import type { PlanPacing } from "../../../chapters/types"
import { durationText } from "../../../chapters/view"
import { useChaptersEstimate, type ChapterActions } from "../../../hooks/useCampaignChapters"
import { STRUCTURE_FREEDOM_LABELS, STRUCTURE_FREEDOMS, type StructureFreedom } from "../../../structure/constants"
import { costText, plural } from "../materials/materials-ui"
import { budgetOf, timeText, unknownText } from "../../../format/budget"
import { useTimeline, useTimelineChapters } from "../timeline/timeline-context"
import { PacingFields } from "./PacingFields"
import { FREEDOM_HINTS, SourceRow } from "./SourceRow"

const SOURCE_TEXTS = { none: "Este capítulo não cita nenhum material: a IA parte do seu plano e da orientação.", reset: "Usar o que o capítulo cita" }
/** Espera o mestre parar de mexer antes de recalcular. */
const SETTLE_MS = 400

/** O tempo da aventura inteira e o que dele fica livre. */
export function PlayTimeSummary({ sessions, minutes }: { sessions: number | null; minutes: number | null }) {
    const text = timeText({ sessions, minutes })
    const { slack } = budgetOf({ sessions, minutes })
    return <p className="text-sm text-white/80">{text ? `${text} · ${durationText(slack!)} de folga${sessions! > 1 ? " em cada" : ""}` : unknownText({ sessions, minutes })}</p>
}

/** O que preparar e como (DND-129). Um capítulo ou vários: cada um tem a sua preparação e as suas fontes. */
export function ChapterSetup({ campaignId, ids, chapters, actions, freedom: initial = "balanced", guidance: before = "", onStarted, onClose }: { campaignId: string; ids: readonly string[]; chapters: ChaptersDto; actions: ChapterActions; freedom?: StructureFreedom; guidance?: string; onStarted: (ids: readonly string[]) => void; onClose: () => void }) {
    const scope = useId()
    const { tree } = useTimeline()
    const runs = useTimelineChapters()?.runs
    const [chosen, setChosen] = useState(ids)
    const [pacing, setPacing] = useState<PlanPacing>(chapters.pacing ?? { minutes: null, pace: "normal" })
    const oneShot = chapters.planning.format === "one_shot"
    const [sessions, setSessions] = useState(chapters.planning.defaults.sessions)
    const [typing, setTyping] = useState(false)
    const [freedom, setFreedom] = useState(initial)
    const [guidance, setGuidance] = useState(before)
    /** Trechos que o mestre corrigiu, por capítulo; sem entrada, valem os que o capítulo cita. */
    const [scopes, setScopes] = useState<ReadonlyMap<string, readonly ScopeInput[]>>(new Map())
    const [error, setError] = useState<string | null>(null)
    const alive = chosen.filter((id) => tree.byId.has(id))
    const input: ChapterStartInput = { chapters: alive.map((id) => ({ id, revision: runs?.get(id)?.revision ?? 0, scopes: scopes.has(id) ? [...scopes.get(id)!] : null })), ...pacing, ...(oneShot ? { sessions } : {}), freedom, guidance: "" }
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
        if (typing) return setError("Diga quantas sessões ou escolha “Não sei”.")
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
                    <div className="space-y-2">
                        <PacingFields value={pacing} recent={chapters.recent} planned={chapters.planned} sessions={oneShot ? { value: sessions, onChange: setSessions, onPending: setTyping } : undefined} onChange={setPacing} />
                        {oneShot && <PlayTimeSummary sessions={sessions} minutes={pacing.minutes} />}
                    </div>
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
                                <SourceRow
                                    key={id}
                                    texts={SOURCE_TEXTS}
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
