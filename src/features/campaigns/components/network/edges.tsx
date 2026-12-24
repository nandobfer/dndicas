"use client"

import { memo, useContext } from "react"
import { BaseEdge, EdgeLabelRenderer, type EdgeProps, type EdgeTypes } from "@xyflow/react"
import { cn } from "@/lib/utils"
import { natureOf } from "../../network/graph"
import { useNetwork } from "./network-context"
import { linkSentence, linkText, NATURE_VISUALS, NatureIcon } from "./network-ui"
import { MapInteractionContext, NODE } from "./nodes"

const ARROW = 9
/** Ponta da seta na borda do retrato, apontada para ele. */
function arrow(x: number, y: number, ux: number, uy: number) {
    const [bx, by] = [x - ux * ARROW, y - uy * ARROW]
    const half = ARROW / 2
    return `M${x},${y} L${bx - uy * half},${by + ux * half} L${bx + uy * half},${by - ux * half} Z`
}

/** Uma linha por par: a cor, o ícone e o texto são os da ligação principal; as setas, de todas. */
const PairEdge = memo(function PairEdge({ id, source, target, sourceX, sourceY, targetX, targetY }: EdgeProps) {
    const { graph, spot, go, path, pathLines } = useNetwork()
    const { active, near } = useContext(MapInteractionContext)
    const pair = graph.pairs.get(id)
    const main = pair?.links[0]
    if (!pair || !main) return null
    const [dx, dy] = [targetX - sourceX, targetY - sourceY]
    const length = Math.hypot(dx, dy) || 1
    const [ux, uy] = [dx / length, dy / length]
    const from = { x: sourceX + ux * NODE.rim, y: sourceY + uy * NODE.rim }
    const to = { x: targetX - ux * NODE.rim, y: targetY - uy * NODE.rim }
    const reaches = (end: string) => pair.links.some((link) => link.mutual || link.to === end)
    const selected = spot.pair === id
    const touched = active !== null && (source === active || target === active)
    const onPath = pathLines.has(id)
    const strong = selected || touched || onPath
    const opacity = active ? (touched ? 1 : 0.12) : path && !onPath ? 0.15 : main.ended ? 0.4 : strong ? 1 : 0.75
    // O rótulo é opaco: transparente, a linha riscaria o texto. Só some junto com a linha quando outra coisa está em destaque.
    const faded = active ? !touched : Boolean(path) && !onPath
    const { color } = NATURE_VISUALS[natureOf(main)]
    const nameOf = (entry: string) => graph.nodes.get(entry)?.title ?? ""
    const text = pair.links.map((link) => linkSentence(link, nameOf)).join("; ")
    return (
        <>
            <g style={{ opacity }} className="transition-opacity duration-200 motion-reduce:transition-none">
                <BaseEdge id={id} path={`M${from.x},${from.y} L${to.x},${to.y}`} interactionWidth={20} style={{ stroke: color, strokeWidth: strong ? 3 : 1.75, strokeDasharray: main.doubtful ? "7 6" : undefined }} />
                {reaches(target) && <path d={arrow(to.x, to.y, ux, uy)} fill={color} />}
                {reaches(source) && <path d={arrow(from.x, from.y, -ux, -uy)} fill={color} />}
            </g>
            <EdgeLabelRenderer>
                <button
                    type="button"
                    data-testid={`network-line-${id}`}
                    aria-label={text}
                    aria-pressed={selected}
                    title={text}
                    onClick={() => go({ pair: selected ? null : id })}
                    className={cn(
                        "nodrag nopan pointer-events-auto absolute flex max-w-44 items-center gap-1 rounded-full border bg-zinc-900 px-1.5 py-0.5 text-[10px] leading-4 text-white/85 outline-none transition-opacity duration-200 hover:bg-zinc-800 focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none pointer-coarse:min-h-8",
                        main.doubtful && "border-dashed",
                        main.ended && !strong && "text-white/50",
                        selected && "ring-2 ring-white",
                    )}
                    style={{ transform: `translate(-50%, -50%) translate(${(from.x + to.x) / 2}px, ${(from.y + to.y) / 2}px)`, borderColor: color, opacity: faded ? opacity : 1 }}
                >
                    <NatureIcon link={main} className="size-3" />
                    {(near || strong) && <span className="truncate">{linkText(main)}</span>}
                    {pair.links.length > 1 && <span className="shrink-0 font-semibold">+{pair.links.length - 1}</span>}
                </button>
            </EdgeLabelRenderer>
        </>
    )
})

export const NETWORK_EDGES: EdgeTypes = { pair: PairEdge }
