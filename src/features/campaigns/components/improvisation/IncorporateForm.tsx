"use client"

import { useState, type ReactNode } from "react"
import { Check, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { Skeleton } from "@/core/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import { choicesFrom, destinationFrom, PLAY_TEXT, startingPlace, type PlaceChoice } from "../../improvisation/incorporation"
import { lostInWorld } from "../../improvisation/rules"
import type { ImprovisationDto, ImprovisationPreviewDto } from "../../improvisation/types"
import { useImprovisationAction, useImprovisationPreview } from "../../hooks/useImprovisations"
import { PLAN_LIMITS } from "../../plan/constants"

/** Onde o improviso entra e a quem ele se liga. É a confirmação do mestre: nada muda antes do botão, e nada é revelado depois dele. */
export function IncorporateForm({ dto, onClose }: { dto: ImprovisationDto; onClose: () => void }) {
    const preview = useImprovisationPreview(dto.campaignId, dto.id)
    if (preview.data) return <Choices dto={dto} preview={preview.data} onClose={onClose} />
    if (preview.isError)
        return (
            <div className="space-y-2">
                <ErrorState title="Não foi possível conferir a campanha" description={apiErrorMessage(preview.error, "O improviso continua em rascunho.")} onRetry={() => void preview.refetch()} />
                <Button size="sm" variant="ghost" onClick={onClose}>
                    Voltar
                </Button>
            </div>
        )
    return (
        <div role="status" aria-label="Conferindo a campanha" className="space-y-2 motion-reduce:[&_*]:animate-none">
            <Skeleton className="h-9 bg-white/[0.07]" />
            <Skeleton className="h-10 bg-white/[0.07]" />
            <Skeleton className="ml-auto h-8 w-32 bg-white/[0.07]" />
        </div>
    )
}

const Labelled = ({ label, children }: { label: string; children: ReactNode }) => (
    <div className="space-y-1">
        <span className="text-xs text-white/60" aria-hidden>
            {label}
        </span>
        {children}
    </div>
)

function Choices({ dto, preview, onClose }: { dto: ImprovisationDto; preview: ImprovisationPreviewDto; onClose: () => void }) {
    const { records, blocks, difficulty, time } = dto.content
    const [place, setPlace] = useState<PlaceChoice>(() => startingPlace(dto, preview))
    const [picked, pick] = useState<Record<string, string>>({})
    const action = useImprovisationAction(dto.campaignId, dto.id)
    const written = records.length > 0 || blocks.length > 0 || Boolean(time)
    const session = preview.sessions.find((row) => row.id === place.sessionId)
    const destination = destinationFrom(place, preview, written)
    const { choices, pending } = choicesFrom(preview.matches, picked)
    const lost = destination?.type === "world" ? lostInWorld(records, (id) => Boolean(choices[id]) && choices[id] !== "new") : null
    const similar = preview.matches.filter((match) => match.options.length > 0)
    const types = [
        ...(preview.sessions.some((row) => row.scenes.length) ? [{ value: "scene" as const, label: "Numa cena" }] : []),
        ...(preview.sessions.length ? [{ value: "new-scene" as const, label: "Cena nova" }] : []),
        ...(records.length && !time ? [{ value: "world" as const, label: "Só no mundo" }] : []),
    ]
    return (
        <form
            aria-label="Incorporar o improviso"
            className="space-y-3"
            onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (destination === undefined || pending.length || lost) return
                action.mutate({ type: "incorporate", revision: dto.revision, input: { ...(destination ? { destination } : {}), choices } }, {
                    onSuccess: ({ result }) => {
                        const play = result && PLAY_TEXT[result.play]
                        toast.success("Improviso incorporado à campanha.", play ? { description: play } : undefined)
                        onClose()
                    },
                })
            }}
        >
            {written &&
                (types.length ? (
                    <div className="space-y-2">
                        <span className="text-xs font-semibold text-white/80">Onde entra</span>
                        <OptionTabs aria-label="Onde entra" className="flex-wrap" size="sm" value={place.type} options={types} onChange={(type) => setPlace({ ...place, type })} />
                        {place.type !== "world" && (preview.sessions.length > 1 || !session) && (
                            <Labelled label="Sessão">
                                <Select value={place.sessionId ?? ""} onValueChange={(sessionId) => setPlace({ ...place, sessionId, sceneId: null })}>
                                    <SelectTrigger aria-label="Sessão">
                                        <SelectValue placeholder="Escolha a sessão" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {preview.sessions.map((row) => (
                                            <SelectItem key={row.id} value={row.id}>
                                                {row.title}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </Labelled>
                        )}
                        {place.type === "scene" && session && (
                            <Labelled label="Cena">
                                <Select value={place.sceneId ?? ""} onValueChange={(sceneId) => setPlace({ ...place, sceneId })}>
                                    <SelectTrigger aria-label="Cena">
                                        <SelectValue placeholder="Escolha a cena" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {session.scenes.map((row) => (
                                            <SelectItem key={row.id} value={row.id}>
                                                {row.title}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </Labelled>
                        )}
                        {place.type === "new-scene" && (
                            <Field id={`improvisation-scene-${dto.id}`} label="Nome da cena">
                                <Input id={`improvisation-scene-${dto.id}`} required maxLength={PLAN_LIMITS.title} value={place.title} onChange={(event) => setPlace({ ...place, title: event.target.value })} />
                            </Field>
                        )}
                        {place.type === "world" && blocks.length > 0 && <p className="text-xs text-amber-100">Os trechos de roteiro deste improviso não serão levados.</p>}
                    </div>
                ) : (
                    <p className="text-sm text-amber-100">Não há sessão em aberto no plano para receber este improviso.</p>
                ))}
            {similar.map((match) => {
                const record = records.find((row) => row.id === match.recordId)
                if (!record) return null
                return (
                    <div key={match.recordId} className="space-y-1.5">
                        <span className="text-xs font-semibold text-white/80">“{record.title}” parece com algo que já existe</span>
                        <Select value={picked[match.recordId] ?? match.suggested ?? ""} onValueChange={(value) => pick({ ...picked, [match.recordId]: value })}>
                            <SelectTrigger aria-label={`Registro de ${record.title}`}>
                                <SelectValue placeholder="Escolha qual usar" />
                            </SelectTrigger>
                            <SelectContent>
                                {match.options.map((option) => (
                                    <SelectItem key={option.entryId} value={option.entryId}>
                                        {`Usar “${option.title}” (${JOURNAL_ENTRY_KIND_LABELS[option.kind]})`}
                                    </SelectItem>
                                ))}
                                <SelectItem value="new">Criar um registro novo</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                )
            })}
            {lost && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                    {lost}
                </p>
            )}
            <p className="text-xs text-white/60">
                {records.length > 0 && "Os registros nascem só para o mestre. "}
                {time && `O plano vira uma nota sua na cena${time.scenes.length ? ", e a duração prevista das cenas muda" : ""}. Nenhuma cena é concluída ou pulada. `}
                {dto.time && dto.time.siblings > 0 && `${dto.time.siblings === 1 ? "A outra opção deste pedido sai" : "As outras opções deste pedido saem"}. `}
                {difficulty && `“${difficulty.title}” passa para ${difficulty.after}. `}
                Não usa IA e nada é revelado aos jogadores. Fichas e retratos ficam no Elenco.
            </p>
            {action.isError && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-sm text-amber-100">
                    {apiErrorMessage(action.error, "Não foi possível incorporar. Nada mudou: tente de novo.")}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={action.isPending} onClick={onClose}>
                    Voltar
                </Button>
                <Button type="submit" size="sm" className="pointer-coarse:min-h-11" disabled={action.isPending || destination === undefined || pending.length > 0 || Boolean(lost)}>
                    {action.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check aria-hidden />} Incorporar
                </Button>
            </div>
        </form>
    )
}
