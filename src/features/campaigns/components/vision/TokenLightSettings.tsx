import { useState, useLayoutEffect } from "react"
import type { Control } from "../maps/MapViewport"
import type { Graph } from "../../barriers/schema"
import { resolveBlockingSegments } from "../../barriers/geometry"
import { spatialIndex } from "../../barriers/collision"
import { field } from "../../vision/geometry"
export type PreviewOptions = { control: Control | null; graph?: Graph; scale: number }
import { Checkbox } from "@/core/ui/checkbox"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { presets } from "../../vision/presets"
import { normal, light, sight, type Light, type Sight } from "../../vision/schema"
import type { View } from "../../tokens/schema"
export function Toggle({ value, set, label }: { value: boolean; set: (v: boolean) => void; label: string }) {
    return (
        <label className="flex items-center gap-2">
            <Checkbox checked={value} onCheckedChange={(v) => set(v === true)} />
            {label}
        </label>
    )
}
function NumberField({ value, label, set }: { value: number; label: string; set: (v: number) => void }) {
    return (
        <label>
            {label}
            <Input type="number" step="any" value={value} onChange={(e) => set(+e.target.value)} />
        </label>
    )
}
export function TokenLightSettings({
    item,
    unit,
    save,
    responsible,
    preview,
}: {
    item: View
    unit: "m" | "ft"
    save: (patch: { light: Light; sight?: Sight }) => void
    responsible?: string
    preview?: PreviewOptions
}) {
    const options = presets(unit),
        [l, set] = useState(item.light ?? { ...options.Tocha, enabled: false }),
        creature = ["npc", "character"].includes(item.kind),
        npc = item.kind === "npc"
    const [s, see] = useState(item.sight ?? { ...normal, shared: !npc, enabled: !npc })
    const [expanded, expand] = useState(false)
    const { control, graph, scale } = preview ?? {}
    useLayoutEffect(() => {
        if (!control || !graph || !scale || !expanded || !light.safeParse(l).success || !sight.safeParse(s).success) return
        const tree = spatialIndex(resolveBlockingSegments(graph))
        const outlines: { path: Path2D; color: string }[] = []
        function outline(radius: number, beam: Light | Sight, color: string) {
            if (!radius || !beam.enabled) return
            const path = new Path2D()
            for (const p of field(item.position, radius * scale!, item.rotation + beam.direction, beam.angle, tree).polygon())
                path.lineTo(p.x, p.y)
            path.closePath()
            outlines.push({ path, color })
        }
        outline(l.bright, l, l.color)
        if (l.dim) outline(l.bright + l.dim, l, l.color)
        if (creature && !s.suspended) {
            outline(s.range, s, "#67e8f9")
            outline(Math.min(s.range, s.dark), s, "#d8b4fe")
        }
        return control.register("selection", (ctx, f) => {
            ctx.lineWidth = 2 / f.camera.zoom
            ctx.setLineDash([6 / f.camera.zoom, 4 / f.camera.zoom])
            for (const { path, color } of outlines) {
                ctx.strokeStyle = color
                ctx.stroke(path)
            }
        })
    }, [control, graph, scale, expanded, l, s, creature, item])
    return (
        <div className="rounded-xl border border-white/15 p-3">
            <Button variant="ghost" aria-expanded={expanded} onClick={() => expand(!expanded)}>
                {creature ? "Luz e visão" : "Luz"}
            </Button>
            {expanded && (
                <div className="mt-3 space-y-3">
                    <Toggle value={l.enabled} label="Emitir luz" set={(enabled) => set({ ...l, enabled })} />
                    <div className="flex flex-wrap gap-1">
                        {Object.entries(options).map(([name, v]) => (
                            <Button size="sm" variant="secondary" key={name} onClick={() => set(v)}>
                                {name}
                            </Button>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <NumberField value={l.bright} label={`Luz plena (${unit})`} set={(bright) => set({ ...l, bright })} />
                        <NumberField value={l.dim} label={`Penumbra (+${unit})`} set={(dim) => set({ ...l, dim })} />
                        <NumberField value={l.direction} label="Direção °" set={(direction) => set({ ...l, direction })} />
                        <NumberField value={l.angle} label="Abertura °" set={(angle) => set({ ...l, angle })} />
                        <label>
                            Cor
                            <Input type="color" value={l.color} onChange={(e) => set({ ...l, color: e.target.value })} />
                        </label>
                        <label>
                            Intensidade
                            <Input
                                type="range"
                                min={0}
                                max={1}
                                step={0.01}
                                value={l.intensity}
                                onChange={(e) => set({ ...l, intensity: +e.target.value })}
                            />
                        </label>
                    </div>
                    {creature && (
                        <>
                            <h4>Visão</h4>
                            <Toggle label="Visão habilitada" value={s.enabled} set={(enabled) => see({ ...s, enabled })} />
                            {npc &&
                                (responsible ? (
                                    <Toggle
                                        label={`Autorizar visão de ${responsible}`}
                                        value={!!item.responsible && s.member === item.responsible}
                                        set={(yes) => see({ ...s, member: yes ? item.responsible : undefined })}
                                    />
                                ) : (
                                    <p>Delegue o NPC a um jogador para autorizar a visão.</p>
                                ))}
                            <Toggle label="Compartilhar com o grupo" value={s.shared} set={(shared) => see({ ...s, shared })} />
                            <Toggle label="Suspender visão" value={s.suspended} set={(suspended) => see({ ...s, suspended })} />
                            <div className="grid grid-cols-2 gap-2">
                                <NumberField label={`Alcance (${unit})`} value={s.range} set={(range) => see({ ...s, range })} />
                                <NumberField label={`No escuro (${unit})`} value={s.dark} set={(dark) => see({ ...s, dark })} />
                                <NumberField value={s.direction} label="Olhar °" set={(direction) => see({ ...s, direction })} />
                                <NumberField value={s.angle} label="Campo °" set={(angle) => see({ ...s, angle })} />
                            </div>
                        </>
                    )}
                    <Button
                        disabled={!light.safeParse(l).success || !sight.safeParse(s).success}
                        onClick={() => save({ light: l, ...(creature ? { sight: s } : {}) })}
                    >
                        Aplicar {creature ? "luz e visão" : "luz"}
                    </Button>
                    <Button
                        variant="ghost"
                        onClick={() => {
                            set(item.light ?? { ...options.Tocha, enabled: false })
                            see(item.sight ?? { ...normal, shared: !npc, enabled: !npc })
                            expand(false)
                        }}
                    >
                        Cancelar
                    </Button>
                </div>
            )}
        </div>
    )
}
