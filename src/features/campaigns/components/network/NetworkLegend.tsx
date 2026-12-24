"use client"

import { useMemo } from "react"
import { natureOf } from "../../network/graph"
import { useNetwork } from "./network-context"
import { NATURE_LABELS, NATURE_VISUALS, NATURES } from "./network-ui"

/** Só o que está à mostra. O traço e o ícone dizem o mesmo que a cor. */
export function NetworkLegend() {
    const { graph, shown, data } = useNetwork()
    const links = useMemo(() => {
        const visible = new Set(shown.map(({ id }) => id))
        return [...graph.pairs.values()].flatMap((pair) => (visible.has(pair.a) && visible.has(pair.b) ? pair.links : []))
    }, [graph, shown])
    const present = new Set(links.map(natureOf))
    const master = data.nodes.some((node) => node.master)
    if (!links.length) return null
    return (
        <ul aria-label="Legenda" className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-xs text-white/60">
            {NATURES.filter((nature) => present.has(nature)).map((nature) => {
                const { icon: Icon, color } = NATURE_VISUALS[nature]
                return (
                    <li key={nature} className="flex items-center gap-1.5">
                        <Icon className="size-3.5" style={{ color }} aria-hidden /> {NATURE_LABELS[nature]}
                    </li>
                )
            })}
            {links.some((link) => link.doubtful) && (
                <li className="flex items-center gap-1.5">
                    <span aria-hidden className="w-5 border-t-2 border-dashed border-white/70" /> Não confirmada
                </li>
            )}
            {links.some((link) => link.ended) && (
                <li className="flex items-center gap-1.5">
                    <span aria-hidden className="w-5 border-t-2 border-white/30" /> Encerrada
                </li>
            )}
            {master && shown.some(({ id }) => graph.nodes.get(id)?.master?.visibility.mode === "master") && (
                <li className="flex items-center gap-1.5">
                    <span aria-hidden className="size-3.5 rounded-full border border-dashed border-white/60" /> Registro só do mestre
                </li>
            )}
        </ul>
    )
}
