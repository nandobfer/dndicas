"use client"

import { useState } from "react"
import { Loader2, Map as MapIcon, MapPin, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { isAnalysing, REASONS } from "../../../../cast/distribution/constants"
import type { AnalysisDto, DistributionSceneDto, OccurrenceDto } from "../../../../cast/distribution/dto"
import { canAnalyse, movableTokens, shownOnPublish, type SceneGroup } from "../../../../cast/distribution/view"
import type { DistributionActions } from "../../../../hooks/useCastDistribution"
import { costText, plural } from "../../materials/materials-ui"
import { OccurrenceRow } from "./OccurrenceRow"
import { SceneMap } from "./SceneMap"

function analysisText({ state, failure, reused, stale, missing, usd }: AnalysisDto): string {
    if (state === "queued") return "Na fila da IA."
    if (state === "sent") return "A IA está analisando esta cena…"
    if (state === "failed") return failure ?? "A análise falhou."
    const cost = reused ? "A resposta já paga foi reaproveitada." : usd === null ? "O custo não ficou registrado." : `Custo: ${costText(usd)}.`
    if (missing) return `A IA deixou ${plural(missing, ["participante", "participantes"])} sem resposta. Calcular de novo pede só o que falta. ${cost}`
    return `Posicionada pela IA. ${cost}${stale ? " A cena mudou depois da análise." : ""}`
}

interface Props {
    group: SceneGroup
    /** Os que passam no filtro; o mapa mostra todos. */
    rows: readonly OccurrenceDto[]
    editable: boolean
    running: boolean
    ai: boolean
    actions: DistributionActions
    /** Mapa aberto na tela: o desta cena ou o anterior de alguém dela. */
    openMap: string | null
    onMap: (id: string | null) => void
    /** Mapas anteriores em que ficaram tokens de participantes desta cena. */
    behind: readonly DistributionSceneDto[]
    onAnalyse: () => void
    onLink: () => void
}

export function SceneCard({ group, rows, editable, running, ai, actions, openMap, onMap, behind, onAnalyse, onLink }: Props) {
    const { scene, title, places } = group
    const mapOpen = scene !== null && openMap === scene.id
    const [picked, pick] = useState<string | null>(null)
    const [reach, setReach] = useState(0)
    const maps = new Map(behind.map((row) => [row.id, row]))
    const movable = movableTokens(group.rows, scene)
    const pickFromList = (id: string) => {
        pick(id)
        setReach((now) => now + 1)
        if (scene && !mapOpen) onMap(scene.id)
    }
    const visible = shownOnPublish(group.rows)
    const analysis = scene?.analysis
    const working = isAnalysing(analysis?.state)
    const locked = scene?.blocked === "playing" || scene?.blocked === "played"
    const list = (
        <ul aria-label={`Participantes em ${title}`} className="space-y-2">
            {rows.map((row) => (
                <OccurrenceRow key={row.key} row={row} scene={scene} place={places.length > 1 ? (row.placeId && group.titles[row.placeId]) || null : null} disabled={!editable || actions.busy} editable={editable} actions={actions} maps={maps} movable={!!row.token && movable.has(row.token.id)} picked={mapOpen && picked === row.token?.id} onPick={pickFromList} />
            ))}
        </ul>
    )
    return (
        <section aria-label={title} data-testid="distribution-scene" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex flex-wrap items-center gap-2">
                <div className="mr-auto min-w-0">
                    <h4 className="break-words font-semibold text-white">{title}</h4>
                    {places.length > 0 && <p className="text-xs text-white/60">No roteiro: {places.join(", ")}</p>}
                </div>
                {!scene && editable && group.rows.some((row) => row.reason === "map") && (
                    <Button size="sm" variant="outline" onClick={onLink}>
                        <MapPin aria-hidden /> Ligar mapa no roteiro
                    </Button>
                )}
                {scene && (
                    <Button size="sm" variant="ghost" aria-expanded={mapOpen} onClick={() => onMap(mapOpen ? null : scene.id)}>
                        <MapIcon aria-hidden /> {mapOpen ? "Fechar mapa" : "Abrir mapa"}
                    </Button>
                )}
                {scene && editable && !locked && (
                    <Button size="sm" variant="outline" disabled={actions.busy || running} aria-label={`Distribuir aqui: ${title}`} onClick={() => void actions.distribute(scene.id)}>
                        Distribuir aqui
                    </Button>
                )}
            </div>
            {scene?.blocked && <p className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-sm text-amber-100">{REASONS[scene.blocked]}</p>}
            {analysis && (
                <div className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 text-sm ${analysis.state === "failed" ? "border-red-400/25 bg-red-500/10 text-red-100" : "border-white/10 text-white/75"}`}>
                    <p role="status" className="mr-auto min-w-0">
                        {working && <Loader2 className="mr-1 inline size-4 animate-spin motion-reduce:animate-none" aria-hidden />}
                        {analysisText(analysis)}
                    </p>
                    {editable && ai && canAnalyse(scene) && (analysis.stale || analysis.missing > 0 || analysis.state === "failed") && (
                        <Button size="sm" variant="ghost" disabled={actions.busy} onClick={onAnalyse}>
                            <Sparkles aria-hidden /> Calcular de novo…
                        </Button>
                    )}
                </div>
            )}
            {scene && mapOpen ? (
                <div className="grid gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                    <SceneMap key={`${scene.id}:${scene.image}`} scene={scene} rows={group.rows} editable={editable} actions={actions} picked={picked} onPick={pick} reach={reach} />
                    {list}
                </div>
            ) : (
                list
            )}
            {behind.map((row) => (
                <div key={row.id} className="space-y-2 rounded-lg border border-amber-400/25 p-2">
                    <Button size="sm" variant="ghost" aria-expanded={openMap === row.id} onClick={() => onMap(openMap === row.id ? null : row.id)}>
                        <MapIcon aria-hidden /> {openMap === row.id ? "Fechar" : "Abrir"} mapa anterior: {row.name}
                    </Button>
                    {openMap === row.id && <SceneMap key={`${row.id}:${row.image}`} scene={row} rows={[]} editable={false} actions={actions} picked={null} onPick={() => undefined} />}
                </div>
            ))}
            {visible.length > 0 && <p className="text-xs text-amber-200">Ao publicar, os jogadores verão: {visible.join(", ")}.</p>}
        </section>
    )
}
