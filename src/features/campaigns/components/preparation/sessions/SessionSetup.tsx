"use client"

import { useEffect, useId, useState } from "react"
import { AlertTriangle, Loader2, Sparkles } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Label } from "@/components/ui/opex/label"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import type { ScopeInput } from "../../../chapters/schema"
import type { PlanPacing } from "../../../chapters/types"
import { useSessionPrepEstimate, type SessionPrepActions } from "../../../hooks/useCampaignSessionPrep"
import { PREP_LIMITS as L } from "../../../session-prep/constants"
import type { SessionPrepsDto } from "../../../session-prep/dto"
import { prepStartSchema, type PrepStartInput } from "../../../session-prep/schema"
import { STRUCTURE_FREEDOM_LABELS, STRUCTURE_FREEDOMS, STRUCTURE_LIMITS, type StructureFreedom } from "../../../structure/constants"
import { FREEDOM_HINTS, SourceRow } from "../chapters/SourceRow"
import { PacingFields } from "../chapters/PacingFields"
import { costText, plural } from "../materials/materials-ui"

const SOURCE_TEXTS = { none: "Nem a sessão nem o capítulo citam um material: a IA parte do seu plano e da orientação.", reset: "Usar o que a sessão cita" }
/** Espera o mestre parar de mexer antes de recalcular. */
const SETTLE_MS = 400

interface Props {
    campaignId: string
    ids: readonly string[]
    data: SessionPrepsDto
    actions: SessionPrepActions
    /** O que valeu na última vez, ao preparar de novo. */
    before?: PlanPacing & { freedom: StructureFreedom; guidance: string }
    onStarted: (ids: readonly string[]) => void
    onClose: () => void
}

/** O que preparar e como (DND-130). Uma sessão ou várias: cada uma tem o seu roteiro e as suas fontes. */
export function SessionSetup({ campaignId, ids, data, actions, before, onStarted, onClose }: Props) {
    const scope = useId()
    const byId = new Map(data.sessions.map((session) => [session.id, session]))
    const [chosen, setChosen] = useState(ids)
    const [pacing, setPacing] = useState<PlanPacing>(before ? { minutes: before.minutes, pace: before.pace } : (data.pacing ?? { minutes: null, pace: "normal" }))
    const [freedom, setFreedom] = useState<StructureFreedom>(before?.freedom ?? "balanced")
    const [guidance, setGuidance] = useState(before?.guidance ?? "")
    const [houseRules, setHouseRules] = useState(data.houseRules)
    /** Trechos escolhidos, por sessão: os da última preparação, até ele mudar. Sem entrada, valem os que ela cita. */
    const [scopes, setScopes] = useState<ReadonlyMap<string, readonly ScopeInput[]>>(() => new Map(data.sessions.flatMap(({ id, scopes: last }) => (last ? [[id, last] as const] : []))))
    const [error, setError] = useState<string | null>(null)
    const alive = chosen.filter((id) => byId.has(id))
    const input: PrepStartInput = { sessions: alive.map((id) => ({ id, revision: byId.get(id)?.run?.revision ?? 0, scopes: scopes.has(id) ? [...scopes.get(id)!] : null })), ...pacing, freedom, guidance: "", houseRules: "" }
    const isLost = (id: string) => (row: ScopeInput) => byId.get(id)!.lost.some((gone) => gone.materialId === row.materialId && gone.version === row.version)
    const missing = alive.some((id) => scopes.get(id)?.some(isLost(id)))
    const asked = JSON.stringify(input)
    const [settled, settle] = useState(asked)
    useEffect(() => {
        if (asked === settled) return
        const timer = setTimeout(() => settle(asked), SETTLE_MS)
        return () => clearTimeout(timer)
    }, [asked, settled])
    const parsedInput = prepStartSchema.safeParse(JSON.parse(settled))
    const estimate = useSessionPrepEstimate(campaignId, parsedInput.success && !missing ? (JSON.parse(settled) as PrepStartInput) : null)
    const calculating = asked !== settled || estimate.isFetching
    const start = async () => {
        const parsed = prepStartSchema.safeParse({ ...input, guidance, houseRules })
        if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Confira os dados.")
        setError(null)
        if ((await actions.start(parsed.data)) === "saved") onStarted(alive)
    }
    const correct = (id: string, rows: readonly ScopeInput[] | null) =>
        setScopes((now) => {
            const map = new Map(now)
            if (rows) map.set(id, rows)
            else map.delete(id)
            return map
        })
    const one = alive.length === 1 ? byId.get(alive[0]!)!.title : null
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="xl" data-testid="session-setup">
                <GlassModalHeader>
                    <GlassModalTitle>{one ? `Preparar “${one}”` : `Preparar ${plural(alive.length, ["sessão", "sessões"])}`}</GlassModalTitle>
                    <GlassModalDescription>A IA escreve o roteiro completo, com começo, cenas e fim. Só você vê, e pode mudar tudo depois.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 space-y-5">
                    {data.ai.reason && (
                        <p className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /> {data.ai.reason}
                        </p>
                    )}
                    <PacingFields value={pacing} recent={data.recent} planned={data.planned} onChange={setPacing} />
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
                                    campaignId={campaignId}
                                    title={byId.get(id)!.title}
                                    texts={SOURCE_TEXTS}
                                    estimate={estimate.data?.sessions.find((row) => row.id === id)}
                                    scopes={scopes.get(id) ?? null}
                                    lost={isLost(id)}
                                    onScopes={(rows) => correct(id, rows)}
                                    onRemove={alive.length > 1 ? () => setChosen(alive.filter((other) => other !== id)) : undefined}
                                />
                            ))}
                        </ul>
                        {alive.length > 1 && <p className="text-xs text-white/60">Elas são preparadas na ordem do plano, cada uma sabendo o que a anterior traz.</p>}
                    </section>
                    <div className="space-y-1.5">
                        <Label htmlFor={`${scope}-guidance`}>
                            Orientação <span className="font-normal text-white/50">(opcional)</span>
                        </Label>
                        <Textarea id={`${scope}-guidance`} rows={3} maxLength={L.guidance} value={guidance} placeholder="Ex.: a sessão precisa terminar na chegada ao castelo." onChange={(event) => setGuidance(event.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor={`${scope}-rules`}>
                            Regras da casa <span className="font-normal text-white/50">(opcional)</span>
                        </Label>
                        <Textarea id={`${scope}-rules`} rows={2} maxLength={STRUCTURE_LIMITS.houseRules} value={houseRules} placeholder="Ex.: poção como ação bônus." onChange={(event) => setHouseRules(event.target.value)} />
                        <p className="text-xs text-white/60">Valem para a campanha inteira, também na estruturação e nos capítulos.</p>
                    </div>
                    <p role="status" className="rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white/80">
                        {missing ? (
                            "Uma das fontes da última preparação não está mais na campanha. Escolha o trecho de novo para continuar."
                        ) : calculating ? (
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
                    {alive.some((id) => byId.get(id)!.blocks > 0) && <p className="text-xs text-white/60">O que você editou fica como está, com a versão nova ao lado como sugestão. O que você bloqueou não muda, e o que tirou não volta.</p>}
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
                    <Button onClick={() => void start()} disabled={!data.ai.available || actions.busy || !alive.length || missing}>
                        {actions.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Sparkles aria-hidden />} Preparar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
