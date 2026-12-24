"use client"

import { useState } from "react"
import { ArrowRight, Lightbulb, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { COHERENCE_KIND_LABELS, COHERENCE_LIMITS as L } from "../../../coherence/constants"
import type { CoherenceDto, FindingDto } from "../../../coherence/dto"
import type { CoherenceActions } from "../../../hooks/useCoherence"
import { JournalMentionBadge } from "../../journal/entity/JournalMentionBadge"
import { FormDialog, useForm } from "../arcs/arc-dialog"
import { TextField } from "../arcs/arcs-fields"
import { usePreparationNavigation } from "../preparation-navigation"
import { FindingBadges, PILL, PlaceButton, when } from "./coherence-ui"
import { adjustable } from "./ForwardDialog"

export function FindingCard({ finding, data, actions, editable, onForward }: { finding: FindingDto; data: CoherenceDto; actions: CoherenceActions; editable: boolean; onForward: (finding: FindingDto) => void }) {
    const navigation = usePreparationNavigation()
    const [ignoring, ignore] = useState(false)
    const { key, revision, ignored, checkedAt } = finding
    const entries = data.entries.filter((entry) => finding.entryIds.includes(entry.id))
    const fixable = finding.byHand ? [] : adjustable(finding.targets, data.targets)
    const byHand = finding.byHand ? finding.targets.find((id) => data.targets[id] && !data.targets[id].hold) : undefined
    return (
        <article aria-label={finding.title} data-testid="coherence-finding" className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white">
            <header className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                    <FindingBadges severity={finding.severity} nature={finding.nature} />
                    <span className="text-xs text-white/60">{COHERENCE_KIND_LABELS[finding.kind]}</span>
                    {finding.fresh && <span className={cn(PILL, "border-primary/50 text-white")}>Novo</span>}
                    {finding.by === "ai" && (
                        <span className={cn(PILL, "border-white/15 text-white/80")}>
                            <Sparkles className="size-3" aria-hidden /> {finding.certainty === "likely" ? "IA: provável" : "IA: possível"}
                        </span>
                    )}
                </div>
                <h5 className="break-words font-semibold">{finding.title}</h5>
                <p className="break-words text-white/80">{finding.text}</p>
            </header>
            {finding.reopened && <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-amber-100">Mudou depois da sua decisão. Você tinha ignorado porque: “{finding.reopened}”</p>}
            {finding.evidence.length > 0 && (
                <ul aria-label="O que sustenta" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-2">
                    {finding.evidence.map((row, i) => (
                        <li key={`${row.kind}:${row.id}:${i}`} className="min-w-0 space-y-1 rounded-lg border-l-2 border-primary/60 bg-white/[0.03] px-3 py-2">
                            <p className="break-words text-xs font-semibold text-white/60">{row.label}</p>
                            {row.text && <p className="whitespace-pre-line break-words text-white/85">{row.text}</p>}
                            <PlaceButton place={row} places={data.places} label="Abrir trecho" name={`Abrir trecho: ${row.label}`} />
                        </li>
                    ))}
                </ul>
            )}
            {entries.length > 0 && (
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                    Envolvidos:
                    {entries.map((entry) => (
                        <JournalMentionBadge key={entry.id} campaignId={data.campaignId} id={entry.id} kind={entry.kind} label={entry.title} />
                    ))}
                </p>
            )}
            {finding.suggestion && (
                <p className="flex items-start gap-2 text-white/80">
                    <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> <span className="min-w-0 break-words">{finding.suggestion}</span>
                </p>
            )}
            {byHand && !ignored && (
                <p className="flex flex-wrap items-center gap-x-2 text-white/60">
                    Os ajustes não têm como criar o que falta: corrija no lugar. <PlaceButton place={{ kind: "target", id: byHand }} places={data.places} label="Abrir para corrigir" name={`Abrir para corrigir: ${finding.title}`} />
                </p>
            )}
            {ignored && <p className="break-words text-white/60">Ignorado: “{ignored.reason}”</p>}
            {(editable || finding.forwarded) && (
                <footer className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
                    {finding.forwarded ? (
                        <Button size="sm" variant="outline" onClick={() => navigation?.go({ area: "linha-do-tempo", prep: null, adjust: fixable[0] ?? "sim" })}>
                            Ver nos ajustes <ArrowRight aria-hidden />
                        </Button>
                    ) : (
                        !ignored &&
                        fixable.length > 0 && (
                            <Button size="sm" disabled={actions.pending} onClick={() => onForward(finding)}>
                                Encaminhar para ajustes
                            </Button>
                        )
                    )}
                    {editable && ignored && (
                        <Button size="sm" variant="outline" disabled={actions.pending} onClick={() => void actions.run({ method: "post", path: "decide", body: { ignore: false, key, revision } })}>
                            Reabrir
                        </Button>
                    )}
                    {editable && !ignored && (
                        <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => ignore(true)}>
                            Ignorar
                        </Button>
                    )}
                    {editable && (
                        <Button size="sm" variant="ghost" disabled={actions.pending} aria-label={`Verificar de novo: ${finding.title}`} onClick={() => void actions.run({ method: "post", path: "check", body: { key } })}>
                            Verificar de novo
                        </Button>
                    )}
                    {checkedAt !== null && <span className="ml-auto text-xs text-white/50">Conferido em {when(checkedAt)}</span>}
                </footer>
            )}
            {ignoring && <IgnoreDialog finding={finding} actions={actions} onClose={() => ignore(false)} />}
        </article>
    )
}

function IgnoreDialog({ finding: { key, stamp, revision, title, reopened }, actions, onClose }: { finding: FindingDto; actions: CoherenceActions; onClose: () => void }) {
    const { form, set, dirty } = useForm(() => ({ reason: reopened ?? "" }))
    const reason = form.reason.trim()
    return (
        <FormDialog title="Ignorar este ponto" description={title} dirty={dirty} pending={actions.pending} problem={reason.length < 3 ? "Conte por que isto não é um problema." : null} submit="Ignorar" onSubmit={() => actions.run({ method: "post", path: "decide", body: { ignore: true, key, stamp, revision, reason } })} onClose={onClose}>
            <TextField label="Por que não é um problema" value={form.reason} rows={3} max={L.reason} placeholder="Ex.: ele aparece como fantasma." hint="Se o que sustenta este ponto mudar, ele volta com o seu motivo." onChange={(text) => set({ reason: text })} />
        </FormDialog>
    )
}
