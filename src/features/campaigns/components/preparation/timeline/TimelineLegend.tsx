"use client"

import { Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { PLAN_KIND_LABELS, PLAN_KINDS } from "../../../plan/constants"
import { LINE_STROKES } from "./line/line-strokes"
import { useTimeline } from "./timeline-context"
import { NowBadge, PLAN_ICONS, STAGE_BORDERS } from "./timeline-ui"

const STAGES = [
    { stage: "lived", text: "Aconteceu: está no diário publicado" },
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
    const { layout, content } = useTimeline()
    return (
        <ul aria-label="Legenda" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-white/60">
            {line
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
