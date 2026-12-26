"use client"

import dynamic from "next/dynamic"
import { improvisationIn, preparesImprovisation } from "@/features/campaigns/improvisation/chat"
import { ImprovisationSkeleton } from "@/features/campaigns/components/improvisation/ImprovisationSkeleton"
import type { OpexPart } from "../../types"
import { useOpexScope } from "../OpexScopeProvider"

// O cartão traz o editor do diário: só carrega em quem improvisa.
const ImprovisationCard = dynamic(() => import("@/features/campaigns/components/improvisation/ImprovisationCard"), { ssr: false, loading: () => <ImprovisationSkeleton /> })
const ImprovisationOptions = dynamic(() => import("@/features/campaigns/components/improvisation/ImprovisationOptions"), { ssr: false, loading: () => <ImprovisationSkeleton label="Carregando as opções" /> })

type ToolPart = Extract<OpexPart, { type: "tool" }>

/** Cartão do improviso que uma ferramenta preparou. Refeito na mesma resposta, só o último pedido o mostra. */
export function OpexImprovisation({ part, parts }: { part: ToolPart; parts: readonly OpexPart[] }) {
    const { campaignId } = useOpexScope()
    if (preparesImprovisation(part)) return <ImprovisationSkeleton label="Preparando o improviso" />
    const ref = improvisationIn(part)
    if (!ref) return null
    const later = parts.slice(parts.indexOf(part) + 1).some((other) => {
        const next = other.type === "tool" ? improvisationIn(other) : null
        return next && (ref.requestId ? next.requestId === ref.requestId : next.id === ref.id)
    })
    if (later) return null
    if (ref.campaignId !== campaignId) return <p className="rounded-xl border border-dashed border-white/15 p-3 text-xs text-muted-foreground">Improviso de outra campanha. Abra a campanha em que ele foi criado para ver e usar.</p>
    if (ref.requestId) return <ImprovisationOptions campaignId={ref.campaignId} requestId={ref.requestId} />
    return <ImprovisationCard campaignId={ref.campaignId} id={ref.id} />
}
