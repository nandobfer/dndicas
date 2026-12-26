"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, Loader2, Pencil, Sparkles, Trash2 } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { IMPROVISATION_LABELS, IMPROVISATION_STATUS_LABELS } from "../../improvisation/constants"
import { keptDraft } from "../../improvisation/edit"
import { PLAY_TEXT } from "../../improvisation/incorporation"
import type { ImprovisationDto, ImprovisationResult } from "../../improvisation/types"
import { TIME_ACTION_LABELS } from "../../improvisation/time"
import { lostAccess } from "../../hooks/useCampaignWorld"
import { useImprovisation, useImprovisationAction } from "../../hooks/useImprovisations"
import { JournalMentionBadge } from "../journal/entity/JournalMentionBadge"
import { ImprovisationEditor } from "./ImprovisationEditor"
import { ImprovisationSkeleton } from "./ImprovisationSkeleton"
import { ImprovisationView } from "./ImprovisationView"
import { StaleNotice } from "./StaleNotice"
import { TimeFitChip } from "./TimePlanView"
import { IncorporateForm } from "./IncorporateForm"

/** Improviso no chat do Agente Opex: lido de novo pela rota do mestre, nunca do texto que a ferramenta devolveu. */
export default function ImprovisationCard({ campaignId, id }: { campaignId: string; id: string }) {
    const query = useImprovisation(campaignId, id)
    if (query.isError && lostAccess(query.error)) return <Frame className="text-sm text-white/70">Este improviso não está mais disponível para você.</Frame>
    if (query.data) return <ImprovisationPanel dto={query.data} />
    if (query.isError) return <ErrorState title="Não foi possível abrir o improviso" description="Ele continua guardado." onRetry={() => void query.refetch()} />
    return <ImprovisationSkeleton />
}

const Frame = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cn("min-w-0 rounded-2xl border border-white/10 bg-white/5 p-3 backdrop-blur-md", className)}>{children}</div>

/** `folded`: na cena, só o título até o mestre abrir. `opened`: dobrável, mas já aberto. */
export function ImprovisationPanel({ dto, folded = false, opened = false }: { dto: ImprovisationDto; folded?: boolean; opened?: boolean }) {
    const heading = (
        <span className="min-w-0 flex-1">
            <span className="block text-[11px] text-white/60">
                {dto.time ? (folded ? `Opção ${dto.time.option + 1}` : TIME_ACTION_LABELS[dto.time.action]) : IMPROVISATION_LABELS[dto.kind]} · {IMPROVISATION_STATUS_LABELS[dto.status]}
            </span>
            <span className="block break-words text-sm font-semibold text-white">{dto.content.title}</span>
            {dto.time && (
                <span className="flex flex-wrap items-center gap-1.5 pt-1">
                    <TimeFitChip {...dto.time} />
                    {dto.time.stale.length > 0 && <span className="rounded-full border border-amber-400/30 px-2 py-0.5 text-[11px] font-semibold text-amber-100">A partida mudou</span>}
                </span>
            )}
            {!folded && dto.place && (
                <span className="block break-words text-xs text-white/60">
                    {dto.place.sceneTitle ? `Cena “${dto.place.sceneTitle}” · ` : ""}
                    {dto.place.sessionTitle}
                </span>
            )}
        </span>
    )
    const icon = <Sparkles className="mt-1 size-4 shrink-0 text-primary" aria-hidden />
    if (folded)
        return (
            <Frame>
                <details open={opened || undefined}>
                    <summary className="flex min-h-9 cursor-pointer list-none items-start gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
                        {icon}
                        {heading}
                    </summary>
                    <div className="pt-3">
                        <PanelBody dto={dto} />
                    </div>
                </details>
            </Frame>
        )
    return (
        <Frame className="space-y-3">
            <article aria-label={dto.content.title} className="space-y-3">
                <header className="flex items-start gap-2">
                    {icon}
                    {heading}
                </header>
                <PanelBody dto={dto} />
            </article>
        </Frame>
    )
}

type Mode = "read" | "edit" | "incorporate" | "discard"

function PanelBody({ dto }: { dto: ImprovisationDto }) {
    const [mode, setMode] = useState<Mode>(() => (dto.canEdit && keptDraft(dto.id) ? "edit" : "read"))
    const actions = useRef<HTMLDivElement>(null)
    const back = useRef(false)
    const close = () => {
        back.current = true
        setMode("read")
    }
    // O teclado volta para as ações do cartão quando um formulário fecha.
    useEffect(() => {
        if (mode !== "read" || !back.current) return
        back.current = false
        actions.current?.focus()
    }, [mode])
    // Mesmo incorporado ou descartado em outra janela: o que o mestre escreveu continua à vista até ele fechar.
    if (mode === "edit") return <ImprovisationEditor dto={dto} onClose={close} />
    if (dto.status === "discarded")
        return (
            <p ref={actions} tabIndex={-1} className="text-sm text-white/70 outline-none">
                Descartado. Nada dele entrou na campanha.
            </p>
        )
    // Vencido, o servidor recusa: a decisão vem antes de incorporar.
    const stale = Boolean(dto.time?.stale.length)
    return (
        <div className="space-y-3">
            <ImprovisationView dto={dto} />
            {dto.result && <Result dto={dto} result={dto.result} />}
            <StaleNotice dto={dto} onChecked={() => actions.current?.focus()} />
            <div ref={actions} tabIndex={-1} className="outline-none">
                {dto.canEdit && (mode === "read" || (mode === "incorporate" && stale)) && (
                    <div className="flex flex-wrap gap-1.5">
                        {!stale && (
                            <Button size="sm" className="pointer-coarse:min-h-11" onClick={() => setMode("incorporate")}>
                                <Check aria-hidden /> Incorporar
                            </Button>
                        )}
                        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={() => setMode("edit")}>
                            <Pencil aria-hidden /> Editar
                        </Button>
                        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => setMode("discard")}>
                            <Trash2 aria-hidden /> Descartar
                        </Button>
                    </div>
                )}
                {dto.canEdit && mode === "incorporate" && !stale && <IncorporateForm dto={dto} onClose={close} />}
                {dto.canEdit && mode === "discard" && <Discard dto={dto} onClose={close} />}
            </div>
        </div>
    )
}

function Discard({ dto, onClose }: { dto: ImprovisationDto; onClose: () => void }) {
    const action = useImprovisationAction(dto.campaignId, dto.id)
    return (
        <div role="group" aria-label="Descartar o improviso" className="space-y-2">
            <p className="text-sm text-white/85">Descartar este rascunho? Ele sai da cena e nada muda na campanha.</p>
            {action.isError && (
                <p role="alert" className="text-sm text-amber-100">
                    {apiErrorMessage(action.error, "Não foi possível descartar. Tente de novo.")}
                </p>
            )}
            <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="destructive" className="pointer-coarse:min-h-11" disabled={action.isPending} onClick={() => action.mutate({ type: "discard", revision: dto.revision }, { onSuccess: onClose })}>
                    {action.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Trash2 aria-hidden />} Descartar rascunho
                </Button>
                <Button autoFocus size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={action.isPending} onClick={onClose}>
                    Voltar
                </Button>
            </div>
        </div>
    )
}

function Result({ dto, result }: { dto: ImprovisationDto; result: ImprovisationResult }) {
    const play = PLAY_TEXT[result.play]
    const entries = result.entries.flatMap(({ entryId, created }) => {
        const entry = dto.entries.find((row) => row.id === entryId)
        return entry ? [{ entry, created }] : []
    })
    return (
        <div role="status" className="space-y-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-3 text-sm text-emerald-50">
            <p>Incorporado à campanha. Os jogadores não veem nada até você revelar.</p>
            {play && <p>{play}</p>}
            {entries.length > 0 && (
                <ul aria-label="Abrir no diário" className="flex flex-wrap gap-1.5">
                    {entries.map(({ entry, created }) => (
                        <li key={entry.id} className="inline-flex max-w-full flex-wrap items-center gap-1 text-xs">
                            <JournalMentionBadge campaignId={dto.campaignId} id={entry.id} kind={entry.kind} label={entry.title} />
                            {!created && <span className="text-emerald-100/70">já existia</span>}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    )
}
