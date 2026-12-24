"use client"

import { useEffect, useMemo, useRef } from "react"
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { DistributionSceneDto, OccurrenceDto } from "../../../../cast/distribution/dto"
import { movableTokens } from "../../../../cast/distribution/view"
import type { DistributionActions } from "../../../../hooks/useCastDistribution"
import { PlacementStage, type StageMarker } from "../../PlacementStage"

const COLORS = { own: "#7f1d1dcc", encounter: "#4c1d95cc", other: "#3f3f46cc" }
const MOVES = [
    { label: "para a esquerda", Icon: ArrowLeft, step: { x: -1, y: 0 } },
    { label: "para cima", Icon: ArrowUp, step: { x: 0, y: -1 } },
    { label: "para baixo", Icon: ArrowDown, step: { x: 0, y: 1 } },
    { label: "para a direita", Icon: ArrowRight, step: { x: 1, y: 0 } },
] as const

/** O rascunho da cena. Monte com `key` da cena e da imagem. */
export function SceneMap({ scene, rows, editable, actions, picked, onPick, reach = 0 }: { scene: DistributionSceneDto; rows: readonly OccurrenceDto[]; editable: boolean; actions: DistributionActions; picked: string | null; onPick: (id: string | null) => void; /** Sobe a cada escolha feita pela lista: o foco vai para os botões de mover. */ reach?: number }) {
    const moves = useRef<HTMLDivElement>(null)
    useEffect(() => {
        if (reach) moves.current?.querySelector("button")?.focus()
    }, [reach])
    const markers = useMemo(() => {
        const ground = scene.others.map(({ id, name, position, side }): StageMarker => ({ key: id, name, position, size: side, color: COLORS.other, hidden: false, ground: true }))
        const movable = movableTokens(rows, scene)
        // Duas cenas do roteiro no mesmo mapa apontam para o mesmo token.
        const own = new Map(rows.flatMap((row): [string, StageMarker][] => (row.token ? [[row.token.id, { key: row.token.id, name: row.name, position: row.token.position, size: row.token.side, color: row.encounter ? COLORS.encounter : COLORS.own, hidden: row.token.hidden, fixed: !movable.has(row.token.id) }]] : [])))
        return [...ground, ...own.values()]
    }, [scene, rows])
    const move = async (id: string, position: { x: number; y: number } | null) => {
        const row = rows.find((item) => item.token?.id === id)
        if (row && position && movableTokens(rows, scene).has(id)) await actions.edit({ type: "move", key: row.key, position })
    }
    return (
        <PlacementStage label={`Mapa de ${scene.name}`} scene={scene} markers={markers} editable={editable} picked={picked} onPick={onPick} onPlace={async (items) => { for (const { key, position } of items) await move(key, position) }}>
            {({ rows: now, nudge }) => {
                const chosen = now.find((row) => row.key === picked)
                return (
                    <>
                        {chosen && (
                            <div ref={moves} className="flex flex-wrap items-center gap-1 text-sm">
                                <span className="mr-auto">Escolhido: {chosen.name}.{chosen.fixed ? " Não muda por aqui." : editable && " Arraste ou use as setas para mover; com Shift, fora da grade."}</span>
                                {editable && !chosen.fixed && MOVES.map(({ label, Icon, step }) => (
                                    <Button key={label} size="icon" variant="ghost" aria-label={`Mover ${chosen.name} ${label}`} onClick={() => nudge(chosen.key, step)}>
                                        <Icon aria-hidden />
                                    </Button>
                                ))}
                            </div>
                        )}
                        {!scene.planned && <p className="text-xs text-white/60">Este mapa não tem planta salva: só as paredes, as portas e as áreas marcadas são conhecidas. Confira se ninguém ficou sobre um móvel ou fora do lugar.</p>}
                    </>
                )
            }}
        </PlacementStage>
    )
}
