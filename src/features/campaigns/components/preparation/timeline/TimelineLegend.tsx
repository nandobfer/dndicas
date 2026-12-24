"use client"

import { CornerDownLeft, GitCompareArrows, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { PLAN_KIND_LABELS, PLAN_KINDS } from "../../../plan/constants"
import { COMPARE_LAYER_LABELS, COMPARE_LAYERS } from "../../../divergence/compare"
import { LayerStroke } from "./compare/CompareBar"
import { GhostBadge } from "./compare/CompareMarks"
import { LINE_STROKES } from "./line/line-strokes"
import { useTimeline } from "./timeline-context"
import { NowBadge, PLAN_ICONS, STAGE_BORDERS } from "./timeline-ui"

const STAGES = [
    { stage: "lived", text: "Aconteceu: marcado no diário" },
    { stage: "prepared", text: "Preparado" },
    { stage: "suggested", text: "Sugerido" },
] as const

const TRACKS = [
    { stage: "lived", text: "Caminho percorrido" },
    { stage: "prepared", text: "Preparado" },
    { stage: "suggested", text: "Sugerido" },
] as const

/** O traço diz o quanto algo é certo; a cor nunca é a única pista. Na Linha, contínuo é o que a mesa viveu. */
export function TimelineLegend({ line = false }: { line?: boolean }) {
    const { layout, content, compare } = useTimeline()
    const ghosts = new Set(compare?.ghosts.values())
    return (
        <ul aria-label="Legenda" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-white/60">
            {compare?.on
                ? COMPARE_LAYERS.map((layer) => (
                      <li key={layer} className="flex items-center gap-1.5">
                          <LayerStroke layer={layer} /> {COMPARE_LAYER_LABELS[layer]}
                      </li>
                  ))
                : line
                  ? TRACKS.map(({ stage, text }) => (
                        <li key={stage} className="flex items-center gap-1.5">
                            <svg aria-hidden width="34" height="8" strokeLinecap="round">
                                <path d="M3 4H31" {...LINE_STROKES[stage]} />
                            </svg>
                            {text}
                        </li>
                    ))
                  : STAGES.map(({ stage, text }) => (
                        <li key={stage} className="flex items-center gap-1.5">
                            <span aria-hidden className={cn("h-3 w-5 rounded border-2", STAGE_BORDERS[stage])} /> {text}
                        </li>
                    ))}
            <li className="flex items-center gap-1.5">
                <NowBadge /> onde o grupo está
            </li>
            {ghosts.has("improvised") && (
                <li className="flex items-center gap-1.5">
                    <GhostBadge kind="improvised" /> aconteceu sem estar no plano
                </li>
            )}
            {ghosts.has("removed") && (
                <li className="flex items-center gap-1.5">
                    <GhostBadge kind="removed" /> era previsto, aconteceu e já não está no plano
                </li>
            )}
            {ghosts.has("original") && (
                <li className="flex items-center gap-1.5">
                    <GhostBadge kind="original" /> como estava no plano original
                </li>
            )}
            {compare?.on && compare.returns.size > 0 && (
                <li className="flex items-center gap-1.5">
                    <CornerDownLeft className="size-3.5 text-emerald-200" aria-hidden /> A história voltou ao previsto
                </li>
            )}
            {compare?.on && compare.marks.size > 0 && (
                <li className="flex items-center gap-1.5">
                    <GitCompareArrows className="size-3.5 text-sky-200" aria-hidden /> Divergências (em âmbar, com preparação a revisar)
                </li>
            )}
            {content.nodes.some((node) => node.brief.length > 0) && (
                <li className="flex items-center gap-1.5">
                    <Sparkles className="size-3.5 text-violet-300" aria-hidden /> Aprofundado: capítulo com situações e elenco prontos
                </li>
            )}
            {layout.lines.some((line) => line.back) && (
                <li className="flex items-center gap-1.5">
                    <span aria-hidden className="w-5 border-t-2 border-dashed border-amber-400/75" /> Volta a um ponto anterior
                </li>
            )}
            {PLAN_KINDS.map((kind) => {
                const Icon = PLAN_ICONS[kind]
                return (
                    <li key={kind} className="flex items-center gap-1">
                        <Icon className="size-3.5 text-primary" aria-hidden /> {PLAN_KIND_LABELS[kind]}
                    </li>
                )
            })}
        </ul>
    )
}
