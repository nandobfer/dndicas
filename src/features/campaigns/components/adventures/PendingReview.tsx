"use client"

import { useState } from "react"
import { ArrowRight, Loader2, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import type { TextUse } from "../../adventures/constants"
import { decisionsOf, printsOf } from "../../adventures/labels"
import type { CopyDto } from "../../adventures/types"
import { useCopyTexts, type CopyActions } from "../../hooks/useAdventures"
import { ReviewList } from "./ReviewList"

/** A cópia parou porque há textos do primeiro grupo sem a decisão do mestre (DND-179): ele decide aqui, e ela segue no mesmo destino. */
export function PendingReview({ copy, actions }: { copy: CopyDto; actions: CopyActions }) {
    const { data, isError, isFetching, error, refetch } = useCopyTexts(copy)
    const [uses, setUses] = useState<ReadonlyMap<string, TextUse>>(new Map())
    const [reviewed, setReviewed] = useState<string | null>(null)
    if (isError)
        return (
            <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="min-w-0 flex-1 basis-56 text-amber-100">
                    {apiErrorMessage(error, "Não foi possível abrir os textos.")}
                </p>
                <Button type="button" size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
                    <RotateCcw className={isFetching ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden /> Abrir de novo
                </Button>
            </div>
        )
    if (!data)
        return (
            <p role="status" className="flex items-center gap-2 text-xs text-white/60">
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Abrindo os textos
            </p>
        )
    const { texts, moreTexts } = data
    const prints = printsOf(texts)
    return (
        <div className="space-y-3">
            {texts.length > 0 && (
                <ReviewList
                    texts={texts}
                    more={moreTexts}
                    uses={uses}
                    onUse={(keys, use) => setUses(new Map([...uses, ...keys.map((key) => [key, use] as const)]))}
                    reviewed={reviewed === prints}
                    onReviewed={(on) => setReviewed(on ? prints : null)}
                />
            )}
            <div className="flex justify-end">
                <Button type="button" size="sm" disabled={actions.busy || isFetching || (texts.length > 0 && reviewed !== prints)} onClick={() => void actions.retry(copy.id, { review: decisionsOf(texts, uses) })}>
                    Continuar a cópia <ArrowRight aria-hidden />
                </Button>
            </div>
        </div>
    )
}
