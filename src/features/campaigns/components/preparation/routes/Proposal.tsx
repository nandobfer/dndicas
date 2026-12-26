"use client"

import { useState } from "react"
import { Loader2, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { useRouteEstimate } from "../../../hooks/useSessionRoutes"
import { ROUTE_LABELS, type EditableRoute } from "../../../session-routes/constants"
import { costText } from "../materials/materials-ui"
import { MinutesField, Note } from "./routes-ui"
import { useRoutes } from "./routes-context"

/** Quanto o caminho deve durar e a proposta da IA para ele, com o custo antes de pedir (DND-175). */
export function Proposal({ route: key }: { route: EditableRoute }) {
    const { dto, route, actions, editable, texts } = useRoutes()
    const [typed, type] = useState<number | null | undefined>(undefined)
    const run = route.run!
    const minutes = typed === undefined ? route.target : typed
    const running = run.running === "route"
    const estimate = useRouteEstimate(dto.campaignId, dto.session.id, key, dto.canEdit && dto.ai.available && !running && route.scenes.length > 0 ? route.target : null)
    if (!dto.canEdit) return null
    const commit = async () => {
        if (typed === undefined || typed === route.target) return type(undefined)
        if ((await actions.edit({ type: "target", route: key, minutes: typed })) === "saved") type(undefined)
    }
    // Uma cena travada fica como o mestre deixou; o resto a IA propõe de novo.
    const locked = route.scenes.filter((scene) => scene.locked).length
    const unsaved = [...texts.drafts.values()].some((draft) => draft.sessionId === dto.session.id && draft.route === key)
    return (
        <section aria-label={`Proposta do ${ROUTE_LABELS[key]}`} className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex flex-wrap items-end gap-3">
                <MinutesField label="Quanto deve durar, em minutos" value={minutes} disabled={!editable} onChange={type} onCommit={() => void commit()} />
                {running ? (
                    <>
                        <p role="status" className="flex min-h-9 items-center gap-2 text-sm text-white">
                            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> A IA está montando o {ROUTE_LABELS[key]}…
                        </p>
                        {run.operation && (
                            <Button size="sm" variant="ghost" onClick={() => void actions.stop(run.operation!)}>
                                <Square aria-hidden /> Parar
                            </Button>
                        )}
                    </>
                ) : (
                    dto.ai.available && (
                        <Button variant={route.started ? "outline" : "default"} disabled={!editable || actions.busy || run.running !== null || unsaved || minutes === null || minutes !== route.target || !route.scenes.length} onClick={() => void actions.propose(key, minutes!)}>
                            <Sparkles aria-hidden /> {route.started ? "Propor de novo" : "Propor com IA"}
                        </Button>
                    )
                )}
            </div>
            {!running && dto.ai.available && (
                <Note>
                    {minutes === null ? "Diga quanto o caminho deve durar para pedir uma proposta." : estimate.data ? `Uma chamada, ${estimate.data.usd === null ? costText(null) : `cerca de ${costText(estimate.data.usd)}`}.` : estimate.isError ? "Não foi possível estimar o custo." : "Calculando o custo…"}
                    {route.started && ` Propor de novo troca o que não está travado${locked ? ` (${locked} ${locked === 1 ? "cena travada" : "cenas travadas"})` : ""}.`} O roteiro não muda.
                </Note>
            )}
            {!running && unsaved && <Note tone="text-amber-200">Salve ou descarte os textos deste caminho antes de pedir outra proposta.</Note>}
            {!dto.ai.available && <Note tone="text-amber-100">{dto.ai.reason}</Note>}
            {!running && run.shortened && <Note tone="text-amber-100">O roteiro era grande demais: a IA leu parte dele resumida.</Note>}
            {run.failure && run.failure.clueId === null && (
                <p role="alert" className="text-sm text-amber-200">
                    {run.failure.text}
                </p>
            )}
        </section>
    )
}
