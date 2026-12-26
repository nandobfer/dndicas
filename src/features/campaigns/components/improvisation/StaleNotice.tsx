"use client"

import { Check, History, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { NOTICE_TEXT, redone, STALE_TEXT, TOLD } from "../../improvisation/time"
import type { ImprovisationDto } from "../../improvisation/types"
import { useImprovisationAction } from "../../hooks/useImprovisations"
import { askTime } from "../../improvisation/ask"

/** A partida mudou depois do rascunho. O que impede usar pede a decisão do mestre; o resto só avisa. */
export function StaleNotice({ dto, onChecked }: { dto: ImprovisationDto; /** O foco volta para as ações do cartão. */ onChecked: () => void }) {
    const action = useImprovisationAction(dto.campaignId, dto.id)
    const { time, content, place } = dto
    if (!time || !dto.canEdit) return null
    const { stale, notices } = time
    if (!stale.length)
        return notices.length ? (
            <p className="flex items-start gap-1.5 text-xs text-white/70">
                <History className="mt-0.5 size-3 shrink-0" aria-hidden /> <span className="min-w-0">{notices.map((notice) => NOTICE_TEXT[notice]).join(" ")} Confira se ainda serve.</span>
            </p>
        ) : null
    const redo = () => {
        const told = content.time?.facts.find((fact) => fact.key === TOLD)?.text ?? ""
        askTime(dto.campaignId, {
            request: redone(time, told, randomId()),
            sceneId: place?.sceneId ?? null,
            focus: place ? [{ kind: "session", id: place.sessionId, label: place.sessionTitle }, ...(place.sceneId ? [{ kind: "scene" as const, id: place.sceneId, label: place.sceneTitle ?? "" }] : [])] : [],
            chat: null,
        })
    }
    return (
        <div role="group" aria-label="A partida mudou" className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
            <p className="font-semibold">{time.canRevalidate ? "Confira antes de usar" : "Só para consulta"}</p>
            <ul className="list-disc space-y-0.5 pl-4 text-xs">
                {stale.map((reason) => (
                    <li key={reason}>{STALE_TEXT[reason]}</li>
                ))}
            </ul>
            {action.isError && (
                <p role="alert" className="text-xs">
                    {apiErrorMessage(action.error, "Não foi possível conferir. Tente de novo.")}
                </p>
            )}
            {time.canRevalidate && (
                <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" disabled={action.isPending} onClick={() => action.mutate({ type: "revalidate", revision: dto.revision }, { onSuccess: onChecked })}>
                        {action.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check aria-hidden />} Conferi, ainda vale
                    </Button>
                    <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={action.isPending} onClick={redo}>
                        <RefreshCw aria-hidden /> Refazer com o que mudou
                    </Button>
                </div>
            )}
        </div>
    )
}
