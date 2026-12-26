"use client"

import Link from "next/link"
import { useId, useState } from "react"
import { ArrowRight, CircleCheck, Loader2, Mic } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { RadioGroup, RadioGroupItem } from "@/components/ui/opex/radio-group"
import { Skeleton } from "@/core/ui/skeleton"
import { apiErrorMessage } from "@/lib/api"
import { cn } from "@/lib/utils"
import { STORY_CHOICE_HINTS, STORY_CHOICE_LABELS, STORY_CHOICES, type StoryChoice } from "../../conclusion/constants"
import type { StoryDto } from "../../conclusion/types"
import { useConclusionActions, useStory } from "../../hooks/useConclusion"
import { campaignRoutes } from "../../routes"
import { PreparationLoading } from "../preparation/PreparationSkeletons"

const DONE: Record<StoryChoice, string> = {
    continue: "A história continua. Nada foi apagado nem publicado.",
    conclude: "A história foi concluída. Os textos do final são opcionais, e ninguém vê nada até você publicar.",
    campaign: "Agora é uma campanha, e a história continua com tudo o que já existia.",
}

/** Virar campanha só existe na one-shot. */
const choicesOf = (story: StoryDto) => STORY_CHOICES.filter((choice) => choice !== "campaign" || story.format === "one_shot")
const labelOf = (choice: StoryChoice, story: StoryDto) => (choice === "continue" && story.status === "concluded" ? "Continuar a história" : STORY_CHOICE_LABELS[choice])

interface Props {
    campaignId: string
    story: StoryDto
    /** Na mesa, a página do final abre em outra aba do navegador. */
    newTab?: boolean
    /** Abre a edição da campanha, onde fica o previsto para o jogo. */
    onEdit?: () => void
    /** A decisão valeu e não há mais nada a mostrar aqui. */
    onDone?: () => void
}

/** Os três caminhos, sempre com o que cada um faz. Escolher não aplica nada: só o botão. */
export function StoryChoiceForm({ campaignId, story, newTab, onEdit, onDone }: Props) {
    const id = useId()
    const actions = useConclusionActions(campaignId)
    const [picked, pick] = useState<StoryChoice | null>(null)
    const [done, setDone] = useState<StoryChoice | null>(null)
    const choices = choicesOf(story)
    // A escolha pode deixar de existir enquanto a janela está aberta: outra aba já virou campanha.
    const choice = picked && choices.includes(picked) ? picked : null
    if (done)
        return (
            <div className="space-y-3">
                <p role="status" className="flex items-start gap-2 text-sm text-white/80">
                    <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden />
                    <span>{DONE[done]}</span>
                </p>
                {done === "conclude" && (
                    <Button asChild size="sm">
                        <Link href={campaignRoutes.conclusion(campaignId)} {...(newTab ? { target: "_blank", rel: "noreferrer" } : {})}>
                            Abrir o final da história <ArrowRight aria-hidden />
                        </Link>
                    </Button>
                )}
                {done === "campaign" &&
                    (onEdit ? (
                        <Button size="sm" variant="outline" onClick={onEdit}>
                            Rever sessões, duração e nível previstos
                        </Button>
                    ) : (
                        <p className="text-sm text-white/60">As sessões, a duração e o nível previstos ficaram como estavam. Para mudar, use Editar na página da campanha.</p>
                    ))}
            </div>
        )
    return (
        <form
            className="space-y-3"
            onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (!choice) return
                actions.mutate(
                    { type: "choose", choice, revision: story.revision },
                    {
                        onSuccess: () => {
                            setDone(choice)
                            onDone?.()
                        },
                    },
                )
            }}
        >
            <RadioGroup aria-label="O que acontece com a história" value={choice ?? ""} disabled={actions.isPending || !story.canEdit} onValueChange={(value) => pick(value as StoryChoice)}>
                {choices.map((value) => (
                    <label key={value} htmlFor={`${id}-${value}`} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors motion-reduce:transition-none", choice === value ? "border-primary bg-primary/10" : "border-white/10 bg-white/[0.03] hover:border-white/25")}>
                        <RadioGroupItem id={`${id}-${value}`} value={value} aria-describedby={`${id}-${value}-hint`} className="mt-0.5 shrink-0" />
                        <span className="min-w-0">
                            <span className="block font-semibold text-white">{labelOf(value, story)}</span>
                            <span id={`${id}-${value}-hint`} className="block text-white/65">
                                {STORY_CHOICE_HINTS[value]}
                            </span>
                        </span>
                    </label>
                ))}
            </RadioGroup>
            {story.recording && (
                <p className="flex items-start gap-2 text-sm text-amber-200">
                    <Mic className="mt-0.5 size-4 shrink-0" aria-hidden /> A gravação está aberta e continua até você encerrá-la no controle dela, qualquer que seja a escolha.
                </p>
            )}
            {actions.isError && (
                <p role="alert" className="text-sm text-red-200">
                    {apiErrorMessage(actions.error, "Não foi possível guardar a escolha. Tente de novo.")}
                </p>
            )}
            <Button type="submit" size="sm" disabled={!choice || actions.isPending || !story.canEdit}>
                {actions.isPending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Confirmar
            </Button>
        </form>
    )
}

function LoadedChoice({ campaignId, ...rest }: Omit<Props, "story">) {
    const { data, isError, error, refetch } = useStory(campaignId)
    if (data) return <StoryChoiceForm campaignId={campaignId} story={data} {...rest} />
    if (isError) return <ErrorState title="Não foi possível abrir a decisão sobre a história" description={apiErrorMessage(error, "Tente de novo.")} onRetry={() => void refetch()} />
    return (
        <PreparationLoading label="Carregando a decisão sobre a história" className="space-y-2">
            <Skeleton className="h-16 bg-white/[0.07]" />
            <Skeleton className="h-16 bg-white/[0.07]" />
        </PreparationLoading>
    )
}

/** Depois de encerrar ou registrar uma sessão (DND-173). A partida já está guardada: decidir sobre a história é outra coisa, e pode ficar para depois. */
export function StoryAfterPlay({ campaignId, newTab }: { campaignId: string; newTab?: boolean }) {
    return (
        <section aria-label="E a história?" className="space-y-3 border-t border-white/10 pt-4">
            <div>
                <h3 className="font-semibold text-white">E a história?</h3>
                <p className="text-sm text-white/65">Encerrar a partida não conclui a história. Decida agora ou depois, na página da campanha.</p>
            </div>
            <LoadedChoice campaignId={campaignId} newTab={newTab} />
        </section>
    )
}

export function StoryDialog({ campaignId, onEdit, onClose }: { campaignId: string; onEdit?: () => void; onClose: () => void }) {
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="lg">
                <GlassModalHeader>
                    <GlassModalTitle>E a história?</GlassModalTitle>
                    <GlassModalDescription>Só você vê esta decisão, e dá para mudar de ideia depois.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4">
                    <LoadedChoice
                        campaignId={campaignId}
                        onEdit={
                            onEdit &&
                            (() => {
                                onClose()
                                onEdit()
                            })
                        }
                    />
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}
