"use client"

import { createContext, memo, useContext } from "react"
import { Handle, Position, type NodeProps, type NodeTypes } from "@xyflow/react"
import { Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS } from "../../journal/constants"
import { useNetwork } from "./network-context"
import { NodePortrait } from "./network-ui"
import { NodeTrigger } from "./NodeTrigger"

/** O retrato fica no ponto do layout; o nome, abaixo dele. */
export const NODE = { width: 160, height: 128, center: { x: 80, y: 34 }, rim: 38 } as const

/** O que muda ao passar o cursor vai por contexto: os objetos que o React Flow recebe continuam os mesmos, sem piscar. */
export interface MapInteraction {
    active: string | null
    /** O nó sob o cursor e os vizinhos dele; `null` = nada em destaque. */
    lit: ReadonlySet<string> | null
    /** De longe, as linhas mostram só o ícone. */
    near: boolean
    onActive: (id: string | null) => void
    onReveal: (id: string) => void
}
export const MapInteractionContext = createContext<MapInteraction>({ active: null, lit: null, near: true, onActive: () => undefined, onReveal: () => undefined })

const HANDLE = { left: NODE.center.x, top: NODE.center.y, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0, opacity: 0, transform: "none" } as const

const EntityNode = memo(function EntityNode({ id }: NodeProps) {
    const { graph, focus, path, onPath, more, expand } = useNetwork()
    const { lit, onActive, onReveal } = useContext(MapInteractionContext)
    const node = graph.nodes.get(id)
    if (!node) return null
    const central = id === focus
    const left = more(id)
    const dimmed = lit ? !lit.has(id) : path !== null && !onPath.has(id)
    const status = node.status ? JOURNAL_STATUS_LABELS[node.status] : null
    return (
        <div
            data-testid={`network-node-${id}`}
            data-dimmed={dimmed || undefined}
            className={cn("pointer-events-auto relative flex w-40 flex-col items-center transition-opacity duration-200 animate-in fade-in-0 motion-reduce:animate-none motion-reduce:transition-none", dimmed && "opacity-30")}
            onMouseEnter={() => onActive(id)}
            onMouseLeave={() => onActive(null)}
            onFocus={(event) => {
                if (!event.target.matches(":focus-visible")) return
                onActive(id)
                onReveal(id)
            }}
            onBlur={() => onActive(null)}
        >
            <Handle type="target" position={Position.Top} isConnectable={false} style={HANDLE} />
            <Handle type="source" position={Position.Top} isConnectable={false} style={HANDLE} />
            <NodeTrigger node={node}>
                <button type="button" aria-current={central || undefined} className="group flex flex-col items-center gap-1 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary">
                    <NodePortrait node={node} className={cn("size-[68px] bg-zinc-950 transition-shadow motion-reduce:transition-none group-hover:ring-2 group-hover:ring-white/60", central && "ring-4 ring-primary", onPath.has(id) && !central && "ring-2 ring-amber-300", node.master?.visibility.mode === "master" && "border-dashed")} />
                    <span className="max-w-40 rounded-lg bg-zinc-950/85 px-1.5 text-center">
                        <span className="line-clamp-2 break-words text-xs font-semibold leading-tight text-white">{node.title}</span>
                        <span className="block truncate text-[10px] leading-4 text-white/60">
                            {JOURNAL_ENTRY_KIND_LABELS[node.kind]}
                            {status && ` · ${status}`}
                        </span>
                    </span>
                </button>
            </NodeTrigger>
            {left > 0 && (
                <button
                    type="button"
                    aria-label={`Mostrar mais ligações de ${node.title}: faltam ${left}`}
                    title="Mostrar mais ligações"
                    onClick={() => expand(id)}
                    className="absolute left-[104px] top-[-4px] flex h-6 min-w-6 items-center justify-center gap-0.5 rounded-full border border-white/25 bg-zinc-900 px-1.5 text-[11px] font-semibold text-white outline-none hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:h-9 pointer-coarse:min-w-9"
                >
                    <Plus className="size-3" aria-hidden />
                    {left}
                </button>
            )}
        </div>
    )
})

export const NETWORK_NODES: NodeTypes = { entity: EntityNode }
